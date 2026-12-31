import { readFileSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { LoadoutStore } from './loadoutStore.js';
import { DbRowsStore } from './dbRowsStore.js';
import { DaemonDataStore } from './daemonDataStore.js';
import { RigFileStore } from './rigFileStore.js';
import { MissionFileStore } from './missionFileStore.js';
import { readJsonDir } from '@server/helpers/readJsonDir.js';
import { SchemaStore } from './schemaStore.js';
import { LatestByMachine } from './latestByMachine.js';
import {
  ASLEEP_AFTER_MS,
  MachineSnapshotSchema,
  SeatHistorySchema,
  HANDOFF_STORE_MAX,
  OPEN_QUEUE_STATES,
  HANDOFF_BODY_MAX,
  type HandoffBodies,
  type FleetMachine,
  type SeatHistory,
  type Liveness,
  type MachineSnapshot,
  type RigCommandsPush,
  type AttentionPush,
  type AccountReadingsPush,
  type RigSpecsPush,
} from '@appydave/shared';
import { MEMORY_LIMITS, RecentMap } from './bounded/recentMap.js';

/**
 * The hub's last-known state: one FleetMachine per machine, in memory, mirrored to
 * `<dataDir>/snapshots/<machine>.json` so a restarted hub shows the last-known fleet at once (S8).
 *
 * Liveness is derived, never stored: a machine is `asleep` once `now - lastSeen >= asleepAfterMs`
 * (AC 6). A restarted hub therefore shows a machine that pushed long ago as asleep straight away,
 * with its real lastSeen, not as live.
 */

/** What goes on disk. Liveness is recomputed on load. */
const StoredMachineSchema = z.strictObject({
  lastSeen: z.iso.datetime({ offset: true }),
  snapshot: MachineSnapshotSchema,
});

/** What goes on disk for queue bodies (no per-batch limit: it holds up to HANDOFF_STORE_MAX). */
const StoredHandoffsSchema = z.strictObject({
  machineId: z.string().min(1),
  items: z.array(
    z.strictObject({
      id: z.string().min(1),
      body: z.string().max(HANDOFF_BODY_MAX),
      truncated: z.boolean(),
    })
  ),
});

export interface FleetStoreOptions {
  /** Directory that holds `snapshots/`. Undefined = memory only (no disk). */
  dataDir?: string;
  now?: () => Date;
  asleepAfterMs?: number;
  /** Told about files that could not be read or written. Never thrown: the hub keeps serving. */
  onDiskError?: (message: string, err: unknown) => void;
  /** Told when a machine's liveness changes: first push (from null), live → asleep, asleep → live. */
  onLiveness?: (change: LivenessChange) => void;
  /** Laid over a machine on every read and emit (v1.4: rig labels). Never stored or written to disk. */
  decorate?: (machine: FleetMachine, all: FleetMachine[]) => FleetMachine;
  /** Fewest ms between two writes of one machine's snapshot file (audit #12); flush() writes at once. */
  persistEveryMs?: number;
}

/**
 * Audit #12: a machine pushes every 3 s, and each snapshot file is a few hundred KB, so writing on
 * every push rewrote it ~29,000 times a day per Mac. The file exists only so a restarted hub shows
 * the last fleet: at most one write per machine per 20 s, the newest entry, and every pending entry
 * on a graceful shutdown (flush()). A crash loses at most the last 20 s of a machine's state.
 */
const PERSIST_EVERY_MS = 20_000;
/**
 * Added to an open row's age when choosing which queue bodies to drop, so an open row is kept ahead of
 * any closed one however old it is: larger than any date.
 */
const OPEN_FIRST_MS = 1e15;

export interface LivenessChange {
  machine: string;
  /** null = the hub had never heard from this machine (not even on disk). */
  from: Liveness | null;
  to: Liveness;
  lastSeen: string;
}

/** A folder under the data dir, or undefined when the store is memory only. */
const under = (dataDir: string | undefined, sub: string) =>
  dataDir ? join(dataDir, sub) : undefined;

const byId = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);

/** Oldest first; an id with no known age goes before any that has one; same age falls back to id. */
const oldestThenId = (created: Map<string, number>) => (x: string, y: string) =>
  (created.get(x) ?? -Infinity) - (created.get(y) ?? -Infinity) || byId(x, y);

export class FleetStore {
  /** v1.4 · S7: rig files and the OpenRig database shape, as collectors pushed them. */
  readonly rigFiles = new RigFileStore();
  readonly schemas: SchemaStore;
  /** v1.5 · L1: seat loadouts (listed skills, seat documents) for the Debug view. Memory only. */
  readonly loadouts = new LoadoutStore();
  /** Batch 1 · B5: OpenRig table rows (read-only, capped, redacted). Memory only. */
  readonly dbRows = new DbRowsStore();
  /** v2 data channels: seat detail, library, transitions, workflows, health, settings. Memory only. */
  readonly daemonData = new DaemonDataStore();
  /** Run board lane 1: files named by a rig's MISSION.md, plus its qa/ and shots/. Memory only. */
  readonly missionFiles = new MissionFileStore();
  /** N10: every rig spec each machine found, launched or not. Memory only. */
  readonly rigSpecs = new LatestByMachine<RigSpecsPush>();
  /** N10b: each machine's newest `rig` commands (redacted by its collector). Memory only. */
  readonly rigCommands = new LatestByMachine<RigCommandsPush>();
  /** OpenRig's needs-you list per machine; memory only, like the other latest-push channels. */
  readonly attention = new LatestByMachine<AttentionPush>();
  /** Each machine's weekly usage readings, with when the hub got them (its own clock). Memory only. */
  readonly accountReadings = new LatestByMachine<AccountReadingsPush & { receivedAt: string }>();
  private readonly machines = new Map<string, FleetMachine>();
  private readonly now: () => Date;
  private readonly asleepAfterMs: number;
  private readonly dir: string | undefined;
  private readonly onDiskError: (message: string, err: unknown) => void;
  private readonly onLiveness: (change: LivenessChange) => void;
  private readonly decorate: (machine: FleetMachine, all: FleetMachine[]) => FleetMachine;
  /** When (ms) the hub saw each machine's login change from one account to another. Not persisted. */
  private readonly emailChanged = new Map<string, number>();
  /** Per machine: the write in flight, the latest entry waiting (coalesced), its timer, and the last write's start. */
  private readonly writes = new Map<string, Promise<void>>();
  private readonly pending = new Map<string, FleetMachine>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly lastWrite = new Map<string, number>();
  private readonly persistEveryMs: number;
  /** v1.2: seat histories for the replay consoles, by `<machine>/<seat>`. */
  private readonly histories = new RecentMap<string, SeatHistory>(MEMORY_LIMITS.historySeats);
  private readonly historyDir: string | undefined;
  /** v1.4 · S4: queue message bodies by machine, then queue id. Over the cap the oldest items (by queue createdAt) are dropped. */
  private readonly handoffs = new Map<string, Map<string, { body: string; truncated: boolean }>>();
  private readonly handoffDir: string | undefined;

  constructor(opts: FleetStoreOptions = {}) {
    this.now = opts.now ?? (() => new Date());
    this.asleepAfterMs = opts.asleepAfterMs ?? ASLEEP_AFTER_MS;
    this.persistEveryMs = opts.persistEveryMs ?? PERSIST_EVERY_MS;
    this.dir = under(opts.dataDir, 'snapshots');
    this.historyDir = under(opts.dataDir, 'history');
    this.handoffDir = under(opts.dataDir, 'handoffs');
    this.schemas = new SchemaStore(under(opts.dataDir, 'schemas'), opts.onDiskError);
    this.onDiskError = opts.onDiskError ?? (() => {});
    this.onLiveness = opts.onLiveness ?? (() => {});
    this.decorate = opts.decorate ?? ((m) => m);
  }

  /** When (ms since epoch) the hub saw this machine login change accounts, if it has. */
  emailChangedAt(machineId: string): number | undefined {
    return this.emailChanged.get(machineId);
  }

  livenessAt(lastSeen: string): Liveness {
    return this.now().getTime() - Date.parse(lastSeen) >= this.asleepAfterMs ? 'asleep' : 'live';
  }

  list(): FleetMachine[] {
    const raw = [...this.machines.values()].sort((a, b) =>
      a.machine.id.localeCompare(b.machine.id)
    );

    return raw.map((m) => this.decorate(m, raw));
  }

  get(machineId: string): FleetMachine | undefined {
    const m = this.machines.get(machineId);

    return m && this.decorate(m, [...this.machines.values()]);
  }

  /** Record a validated snapshot as received now. Returns the new entry (always `live`). */
  put(snapshot: MachineSnapshot): FleetMachine {
    const entry: FleetMachine = {
      machine: snapshot.machine,
      liveness: 'live',
      lastSeen: this.now().toISOString(),
      snapshot,
    };
    const prior = this.machines.get(entry.machine.id);
    const before = prior?.liveness ?? null;
    const was = prior?.snapshot.account?.email?.toLowerCase();
    const is = snapshot.account?.email?.toLowerCase();

    if (was && is && was !== is) {
      this.emailChanged.set(entry.machine.id, this.now().getTime());
    }

    this.machines.set(entry.machine.id, entry);
    this.daemonData.pruneSeats(
      entry.machine.id,
      new Set(snapshot.seats.map((x) => x.id)),
      this.now().getTime()
    );
    this.persist(entry);
    if (before !== 'live') {
      this.onLiveness({
        machine: entry.machine.id,
        from: before,
        to: 'live',
        lastSeen: entry.lastSeen,
      });
    }

    return this.decorate(entry, [...this.machines.values()]);
  }

  /**
   * Flip every live machine whose last push is too old to `asleep`. Returns only the machines
   * that changed, so the caller can emit them. Asleep machines wake only through put().
   */
  sweep(): FleetMachine[] {
    const changed: FleetMachine[] = [];

    for (const entry of this.machines.values()) {
      if (entry.liveness === 'live' && this.livenessAt(entry.lastSeen) === 'asleep') {
        const asleep: FleetMachine = { ...entry, liveness: 'asleep' };

        this.machines.set(entry.machine.id, asleep);
        changed.push(this.decorate(asleep, [...this.machines.values()]));
        this.onLiveness({
          machine: entry.machine.id,
          from: 'live',
          to: 'asleep',
          lastSeen: entry.lastSeen,
        });
      }
    }

    return changed;
  }

  /** Load every `<machine>.json` from disk. Unreadable or invalid files are reported and skipped. */
  async load(): Promise<FleetMachine[]> {
    if (!this.dir) {
      return [];
    }

    let names: string[];

    try {
      names = (await readdir(this.dir)).filter((n) => n.endsWith('.json'));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return [];
      }

      this.onDiskError(`cannot read ${this.dir}`, err);

      return [];
    }

    for (const name of names) {
      const file = join(this.dir, name);

      try {
        const parsed = StoredMachineSchema.safeParse(JSON.parse(await readFile(file, 'utf8')));

        if (!parsed.success) {
          this.onDiskError(`${file} is not a stored snapshot; skipped`, parsed.error);
          continue;
        }

        const { lastSeen, snapshot } = parsed.data;

        if (`${snapshot.machine.id}.json` !== name) {
          this.onDiskError(`${file} holds machine ${snapshot.machine.id}; skipped`, null);
          continue;
        }

        // A newer push may already have arrived while loading; never overwrite it.
        if (this.machines.has(snapshot.machine.id)) {
          continue;
        }

        this.machines.set(snapshot.machine.id, {
          machine: snapshot.machine,
          liveness: this.livenessAt(lastSeen),
          lastSeen,
          snapshot,
        });
      } catch (err) {
        this.onDiskError(`cannot load ${file}; skipped`, err);
      }
    }

    return this.list();
  }

  /** v1.2: keep the latest history a collector sent for one seat (memory + disk). */
  putHistory(h: SeatHistory): void {
    // Named first: a seat that can't be encoded throws here, before anything is kept.
    const file = this.historyFile(h.machineId, h.seat);

    this.histories.set(`${h.machineId}/${h.seat}`, h);
    if (!file) {
      return;
    }

    const key = `history:${h.machineId}/${h.seat}`;
    const prev = this.writes.get(key) ?? Promise.resolve();
    const run = prev.then(async () => {
      const tmp = `${file}.${process.pid}.tmp`;

      try {
        await mkdir(this.historyDir!, { recursive: true, mode: 0o700 });
        // The newest for this seat; `h` itself if the limit dropped it from memory before this ran.
        await writeFile(tmp, JSON.stringify(this.histories.get(`${h.machineId}/${h.seat}`) ?? h), {
          mode: 0o600,
        });
        await rename(tmp, file);
      } catch (err) {
        this.onDiskError(`cannot write ${file}`, err);
      }
    });

    this.writes.set(key, run);
    void run.then(() => {
      if (this.writes.get(key) === run) {
        this.writes.delete(key);
      }
    });
  }

  getHistory(machineId: string, seat: string): SeatHistory | undefined {
    return this.histories.get(`${machineId}/${seat}`) ?? this.historyFromDisk(machineId, seat);
  }

  private historyFile(machineId: string, seat: string): string | undefined {
    return this.historyDir
      ? join(this.historyDir, `${encodeURIComponent(machineId)}__${encodeURIComponent(seat)}.json`)
      : undefined;
  }

  /** A seat the memory limit dropped. Anything unreadable reads as no history, as it did at load. */
  private historyFromDisk(machineId: string, seat: string): SeatHistory | undefined {
    try {
      const file = this.historyFile(machineId, seat);
      const parsed = file
        ? SeatHistorySchema.parse(JSON.parse(readFileSync(file, 'utf8')))
        : undefined;

      if (parsed) {
        this.histories.set(`${machineId}/${seat}`, parsed);
      }

      return parsed;
    } catch {
      return undefined;
    }
  }

  /** Load stored histories; invalid files are reported and skipped. */
  async loadHistories(): Promise<number> {
    if (!this.historyDir) {
      return 0;
    }

    const found = await readJsonDir(this.historyDir, SeatHistorySchema, {
      label: 'a seat history',
      onDiskError: this.onDiskError,
    });

    for (const h of found) {
      const key = `${h.machineId}/${h.seat}`;

      if (!this.histories.has(key)) {
        this.histories.set(key, h);
      }
    }

    return this.histories.size;
  }

  /** v1.4 · S4: keep queue bodies a collector sent (memory + disk). Oldest dropped past HANDOFF_STORE_MAX. */
  putHandoffs(b: HandoffBodies): void {
    const m = this.handoffs.get(b.machineId) ?? new Map();

    this.handoffs.set(b.machineId, m);
    for (const i of b.items) {
      m.set(i.id, { body: i.body, truncated: i.truncated });
    }

    // Over the cap, drop the OLDEST items, not the earliest arrivals: a collector sends newest first,
    // so arrival order would throw away exactly what a person is looking at. Age comes from the
    // machine's queue rows; a body whose item is not in them (nothing serves it) goes first.
    if (m.size > HANDOFF_STORE_MAX) {
      const created = new Map(
        (this.machines.get(b.machineId)?.snapshot.queue ?? []).map((q) => [
          q.id,
          Date.parse(q.createdAt) + (OPEN_QUEUE_STATES.includes(q.state) ? OPEN_FIRST_MS : 0),
        ])
      );
      const oldestFirst = [...m.keys()].sort(oldestThenId(created));

      for (const id of oldestFirst.slice(0, m.size - HANDOFF_STORE_MAX)) {
        m.delete(id);
      }
    }

    if (!this.handoffDir) {
      return;
    }

    const key = `handoffs:${b.machineId}`;
    const file = join(this.handoffDir, `${encodeURIComponent(b.machineId)}.json`);
    const prev = this.writes.get(key) ?? Promise.resolve();
    const run = prev.then(async () => {
      const tmp = `${file}.${process.pid}.tmp`;

      try {
        await mkdir(this.handoffDir!, { recursive: true, mode: 0o700 });

        const items = [...(this.handoffs.get(b.machineId) ?? new Map()).entries()].map(
          ([id, v]) => ({ id, ...v })
        );

        await writeFile(tmp, JSON.stringify({ machineId: b.machineId, items }), { mode: 0o600 });
        await rename(tmp, file);
      } catch (err) {
        this.onDiskError(`cannot write ${file}`, err);
      }
    });

    this.writes.set(key, run);
    void run.then(() => {
      if (this.writes.get(key) === run) {
        this.writes.delete(key);
      }
    });
  }

  getHandoff(machineId: string, id: string): { body: string; truncated: boolean } | undefined {
    return this.handoffs.get(machineId)?.get(id);
  }

  /** Load stored queue bodies; invalid files are reported and skipped. */
  async loadHandoffs(): Promise<number> {
    if (!this.handoffDir) {
      return 0;
    }

    const found = await readJsonDir(this.handoffDir, StoredHandoffsSchema, {
      label: 'stored queue bodies',
      onDiskError: this.onDiskError,
    });

    for (const stored of found) {
      // Bodies that arrived while loading win; never overwrite them.
      const m = this.handoffs.get(stored.machineId) ?? new Map();

      for (const i of stored.items.slice(-HANDOFF_STORE_MAX)) {
        if (!m.has(i.id)) {
          m.set(i.id, { body: i.body, truncated: i.truncated });
        }
      }

      this.handoffs.set(stored.machineId, m);
    }

    return [...this.handoffs.values()].reduce((n, m) => n + m.size, 0);
  }

  /** Writes every pending entry now, without waiting for its turn, and resolves when all are on disk. */
  async flush(): Promise<void> {
    await this.schemas.flush();
    for (;;) {
      for (const [id, timer] of this.timers) {
        clearTimeout(timer);
        this.timers.delete(id);
        this.startWrite(id);
      }

      if (this.writes.size === 0) {
        return;
      }

      await Promise.all([...this.writes.values()]);
    }
  }

  /**
   * Resolves once no write is in flight (and any write one of them started has finished). Unlike
   * flush(), an entry still waiting for its turn stays waiting: its file is not written early.
   */
  async idle(): Promise<void> {
    while (this.writes.size > 0) {
      await Promise.all([...this.writes.values()]);
    }
  }

  private persist(entry: FleetMachine): void {
    if (!this.dir) {
      return;
    }

    this.pending.set(entry.machine.id, entry);
    this.schedule(entry.machine.id);
  }

  /** Writes now when this machine's turn has come, else once it comes; a write or timer already set picks up the latest. */
  private schedule(id: string): void {
    if (this.writes.has(id) || this.timers.has(id)) {
      return;
    }

    const wait = (this.lastWrite.get(id) ?? -Infinity) + this.persistEveryMs - this.now().getTime();

    if (wait <= 0) {
      this.startWrite(id);

      return;
    }

    const timer = setTimeout(() => {
      this.timers.delete(id);
      this.startWrite(id);
    }, wait);

    timer.unref(); // a pending write never holds the process open; shutdown flushes it
    this.timers.set(id, timer);
  }

  private startWrite(id: string): void {
    const entry = this.pending.get(id);

    if (!entry) {
      return;
    }

    this.pending.delete(id);
    this.lastWrite.set(id, this.now().getTime());
    this.writes.set(
      id,
      this.write(entry).then(() => {
        this.writes.delete(id);
        if (this.pending.has(id)) {
          this.schedule(id); // pushed while writing: its turn comes persistEveryMs after this one
        }
      })
    );
  }

  private async write(entry: FleetMachine): Promise<void> {
    const dir = this.dir!;
    const file = join(dir, `${entry.machine.id}.json`);
    const tmp = `${file}.${process.pid}.tmp`;

    try {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      // 0600: snapshots carry (redacted) terminal text; only this user reads them.
      await writeFile(tmp, JSON.stringify({ lastSeen: entry.lastSeen, snapshot: entry.snapshot }), {
        mode: 0o600,
      });
      await rename(tmp, file); // atomic: a crash mid-write never leaves a half file
    } catch (err) {
      this.onDiskError(`cannot write ${file}`, err);
    }
  }
}
