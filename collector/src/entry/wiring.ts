import { AccountReadingsReader } from '@collector/adapters/accountCheck/reader.js';
import { AttentionReader } from '@collector/adapters/attention/reader.js';
import { HistoryReader } from '@collector/adapters/history.js';
import { runningSpecs } from '@collector/adapters/rig/specs.js';
import type { Sources } from '@collector/adapters/types.js';
import {
  HandoffReader,
  DbRowsReader,
  DaemonDataReader,
  LoadoutReader,
  topologyRootOf,
  RigFilesReader,
  MissionFilesReader,
  RigCommandsReader,
  RigSpecsReader,
  SchemaReader,
  seatConfigReader,
  withSeatCards,
  withSkillCounts,
  type LoadoutSeat,
  type SeatTarget,
} from '@collector/adapters/index.js';
import { HUB_CAPS, type MachineSnapshot } from '@appydave/shared';
import type { BuilderConfig, buildSnapshot } from '@collector/builder.js';
import type { CollectorSettings } from '@collector/config.js';
import type { PusherOptions } from '@collector/pusher.js';

/**
 * Every reader the collector runs, wired to the pusher's options. main.ts only starts the result;
 * the wiring lives here so a test calls the real thing (audit #5: deleting the C100 `.shape(full)`
 * or the C75 `runningSpecs` below must fail a test, not pass on a copy of the line).
 */

export interface WiringInput {
  settings: CollectorSettings;
  sources: Sources;
  config: BuilderConfig;
  /** builder.ts's buildSnapshot, passed in so this folder never imports its parent at runtime. */
  buildSnapshot: typeof buildSnapshot;
  /** Timestamped log line (daemon data's warnings). */
  log: (line: string) => void;
  env?: NodeJS.ProcessEnv;
  /** Claude Code's projects folder and the home folder; undefined = this machine's. Tests use temp dirs. */
  projectsDir?: string;
  home?: string;
}

/** What the latest snapshot told the side channels: which seats and queue rows there are. */
interface Seen {
  knownSeats: Set<string>;
  openrigSeats: LoadoutSeat[];
  queueOrder: string[];
  daemonTargets: SeatTarget[];
}

type Readers = ReturnType<typeof makeReaders>;

function makeReaders(input: WiringInput) {
  const { settings, sources } = input;
  const id = settings.machine.id;
  const env = input.env ?? process.env;

  return {
    history: new HistoryReader(id, input.projectsDir),
    handoffs: new HandoffReader(id),
    rigFiles: new RigFilesReader(id),
    missionFiles: new MissionFilesReader(id, () => new Date(), 30_000, settings.missionRoots),
    schema: new SchemaReader(id, sources.exec!, { rigBin: settings.sources.rigBin }),
    dbRows: new DbRowsReader(id),
    rigSpecs: new RigSpecsReader(id),
    rigCommands: new RigCommandsReader(id),
    attention: new AttentionReader(id, sources.daemonGet!),
    accountReadings: new AccountReadingsReader(id, sources.daemonGet!),
    loadouts: new LoadoutReader(id, {
      exec: sources.exec!,
      topologyRoot: topologyRootOf(env),
      projectsDir: input.projectsDir,
      home: input.home,
    }),
    daemonData: new DaemonDataReader(id, sources.daemonGet!, { log: input.log }),
    seatConfig: seatConfigReader(env),
  };
}

/** What the loadout reader reads beside the seats: the running rig specs (C75) and each agent's folder. */
async function loadoutContext(sources: Sources) {
  return [await runningSpecs(sources), sources.agentDirs?.() ?? new Map<string, string>()] as const;
}

/** Records what the side channels need from a snapshot (seats, queue order, daemon targets). */
function noteSnapshot(snap: MachineSnapshot, seen: Seen, r: Readers): void {
  const own = snap.seats.filter((s) => s.rig !== null);
  // v2 data channels: one node-detail read per OpenRig seat (rig name to rig id, from the snapshot).
  const rigIds = new Map(snap.rigs.map((x) => [x.name, x.id]));

  seen.knownSeats = new Set(own.map((s) => s.id));
  seen.openrigSeats = own.map((s) => ({
    id: s.id,
    rig: s.rig,
    runtime: s.runtime,
    cwd: s.cwd,
    logicalId: s.logicalId,
  }));
  seen.queueOrder = snap.queue.map((q) => q.id);
  r.daemonData.forgetSeatsNotIn(seen.knownSeats);
  seen.daemonTargets = own.flatMap((s) => {
    const rigId = s.rig ? rigIds.get(s.rig) : undefined;

    return s.source === 'openrig' && s.logicalId && rigId
      ? [{ seat: s.id, rigId, logicalId: s.logicalId }]
      : [];
  });
}

function buildWith(input: WiringInput, seen: Seen, r: Readers): PusherOptions['build'] {
  const { sources, config } = input;

  return async () => {
    const snap = await input.buildSnapshot(
      { ...sources, agentActivity: () => r.history.agentActivity() },
      config
    );

    noteSnapshot(snap, seen, r);

    // v1.5 · L1: the skill-count pill, from the loadout reader's latest scan.
    // D09 W3: each seat's role (agent_ref) and key skills (allowlist ∩ its own listing).
    const seats = withSeatCards(withSkillCounts(snap.seats, r.loadouts.skillCounts()), {
      agentRefs: sources.agentRefs?.() ?? new Map(),
      names: r.loadouts.skillNames(),
      config: r.seatConfig(),
    });

    return { ...snap, seats };
  };
}

/** A reconnect: the hub may have restarted and holds nothing, so every "sent" record is forgotten. */
function resetAll(r: Readers): void {
  for (const reader of [
    r.handoffs,
    r.rigFiles,
    r.missionFiles,
    r.schema,
    r.loadouts,
    r.dbRows,
    r.daemonData,
    r.rigSpecs,
    r.rigCommands,
    r.attention,
    r.accountReadings,
  ]) {
    reader.reset();
  }
}

type SideChannels = Omit<PusherOptions, 'hubUrl' | 'token' | 'machineId' | 'build' | 'onConnect'>;

function sideChannels(sources: Sources, seen: Seen, r: Readers): SideChannels {
  const specs = sources.specs;

  return {
    daemonData: () => r.daemonData.next(seen.daemonTargets),
    rigFiles: async (caps) =>
      specs ? r.rigFiles.next(await specs(), caps.has(HUB_CAPS.SPEC_FILES)) : null,
    missionFiles: async () => (specs ? r.missionFiles.next(await specs()) : null),
    schema: () => r.schema.next(),
    rigSpecs: async () => (specs ? r.rigSpecs.next(await specs()) : null),
    rigCommands: () => r.rigCommands.next(),
    attention: async () => (sources.daemonGet ? r.attention.next() : null),
    accountReadings: async () => (sources.daemonGet ? r.accountReadings.next() : null),
    dbRows: () => r.dbRows.next(),
    // C100: the shape the hub takes; a change of shape makes the reader hand every seat over again.
    loadouts: async (full) =>
      r.loadouts.shape(full).next(seen.openrigSeats, ...(await loadoutContext(sources))),
    histories: () => r.history.changed(seen.knownSeats),
    handoffs: async () =>
      sources.queueBodies ? r.handoffs.next(seen.queueOrder, await sources.queueBodies()) : null,
  };
}

export function collectorOptions(input: WiringInput): PusherOptions {
  const r = makeReaders(input);
  // Seat histories are read only for seats the daemon reported in the latest snapshot.
  const seen: Seen = { knownSeats: new Set(), openrigSeats: [], queueOrder: [], daemonTargets: [] };

  return {
    hubUrl: input.settings.hubUrl,
    token: input.settings.token,
    machineId: input.settings.machine.id,
    build: buildWith(input, seen, r),
    onConnect: () => resetAll(r),
    ...sideChannels(input.sources, seen, r),
  };
}
