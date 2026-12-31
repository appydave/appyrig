import {
  FLEET_EVENTS,
  HUB_CAPS,
  stripFindingReasons,
  stripSpecEntryWarnings,
  PUSH_INTERVAL_MS,
  stripSeatSpec,
} from '@appydave/shared';
import type { PendingAccountReadings } from '@collector/adapters/accountCheck/reader.js';
import type { PendingAttention } from '@collector/adapters/attention/reader.js';
import type { PendingRigFiles } from '@collector/adapters/rig/rigfiles.js';
import type { PendingSchema } from '@collector/adapters/dbschema.js';
import type { PendingLoadouts } from '@collector/adapters/loadout.js';
import type { PendingDbRows } from '@collector/adapters/dbrows.js';
import type { PendingDaemonData } from '@collector/adapters/daemondata/reader.js';
import type { PendingMissionFiles } from '@collector/adapters/missionfiles.js';
import type { PendingRigSpecs } from '@collector/adapters/rig/rigspecs.js';
import type { PendingRigCommands } from '@collector/adapters/rig/rigcommands.js';
import { startChannel, type ChannelDeps, type ChannelSpec } from '@collector/pusher/channel.js';

/** The side channels a pusher can be given, each with the interval it runs at. */
export interface ChannelOptions {
  /** v1.4 · S7: rig files whose content changed since the hub accepted them; null = nothing to send. */
  /** Given the caps the hub advertised, so it can send scope `rig` files only to a hub that takes them. */
  rigFiles?: (caps: ReadonlySet<string>) => Promise<PendingRigFiles | null>;
  rigFilesIntervalMs?: number;
  /** v1.4 · S7: the OpenRig database shape, when it changed; null = nothing to send. */
  schema?: () => Promise<PendingSchema | null>;
  schemaIntervalMs?: number;
  /**
   * v1.5 · L1: seat loadouts that changed since the hub accepted them; null = nothing to send.
   * `full` = the hub advertised seat-spec; a seat last sent in the other shape counts as changed (C100).
   */
  loadouts?: (full: boolean) => Promise<PendingLoadouts | null>;
  loadoutIntervalMs?: number;
  /** Batch 1 · B5: OpenRig database rows (one push per changed table); null = nothing to send. */
  dbRows?: () => Promise<PendingDbRows | null>;
  dbRowsIntervalMs?: number;
  /** v2 data channels: OpenRig daemon reads (seat detail, library, …) that changed; null = nothing to send. */
  daemonData?: () => Promise<PendingDaemonData | null>;
  daemonDataIntervalMs?: number;
  /** Run board lane 1: a rig's list of servable mission files and the files; null = nothing to send. Sent only to a hub that advertised `missionfiles`. */
  missionFiles?: () => Promise<PendingMissionFiles | null>;
  missionFilesIntervalMs?: number;
  /** N10: every rig spec found (launched or not), when it changed; sent only to a hub that advertised `rig-specs`. */
  rigSpecs?: () => Promise<PendingRigSpecs | null>;
  rigSpecsIntervalMs?: number;
  /** N10b: the machine's `rig` command log, when it changed; sent only to a hub that advertised `rig-commands`. */
  rigCommands?: () => Promise<PendingRigCommands | null>;
  rigCommandsIntervalMs?: number;
  /** OpenRig's needs-you list, when it changed; sent only to a hub that advertised `attention`. */
  attention?: () => Promise<PendingAttention | null>;
  attentionIntervalMs?: number;
  /** This Mac's weekly usage readings, once per read; sent only to a hub that advertised `account-readings`. */
  accountReadings?: () => Promise<PendingAccountReadings | null>;
  accountReadingsIntervalMs?: number;
}

const EVERY_10S = 10_000;

const EVERY_15S = 15_000;
const EVERY_30S = 30_000;

/**
 * A reader's markSkipped, told by the channel which payload of its list was refused (by index).
 * Undefined stays undefined: the channel then marks nothing sent for a batch with a refusal.
 */
function skipVia<T>(
  list: readonly T[],
  mark: ((push: T) => void) | undefined
): ((i: number) => void) | undefined {
  return (
    mark &&
    ((i) => {
      const push = list[i];

      if (push !== undefined) {
        mark(push);
      }
    })
  );
}

/** A read that hands over one push, as the list a channel sends. */
function onePush<T extends object>(
  p: { push: T; markSent(): void; markSkipped?(push: T): void } | null
) {
  return (
    p && {
      payloads: [p.push],
      markSent: p.markSent,
      markSkipped: skipVia([p.push], p.markSkipped),
    }
  );
}

/** One row per channel: how to switch it on from the options, and what it is called to the hub. */
interface ChannelRow extends Omit<ChannelSpec, 'every' | 'take'> {
  every(o: ChannelOptions): number;
  /** Its read, or undefined when the options do not switch the channel on. */
  read(o: ChannelOptions): ChannelSpec['take'] | undefined;
}

/** Registered in this order: it is the order of their first ticks. */
const CHANNELS: ChannelRow[] = [
  {
    key: 'rig files',
    event: FLEET_EVENTS.RIGFILES,
    since: 'v1.4',
    every: (o) => o.rigFilesIntervalMs ?? EVERY_15S,
    read: ({ rigFiles }) =>
      rigFiles &&
      (async (caps) => {
        const p = await rigFiles(caps());

        // A rig's chunks go all or none: chunk 0 replaces the hub's files and later ones merge onto
        // it, so a later chunk sent after a refused chunk 0 would land on the old files (audit #9).
        return (
          p && {
            payloads: p.pushes,
            markSent: p.markSent,
            markSkipped: skipVia(p.pushes, p.markSkipped),
            groupOf: (i) => p.pushes[i]?.rig,
          }
        );
      }),
  },
  {
    key: 'loadout',
    event: FLEET_EVENTS.LOADOUT,
    since: 'v1.5',
    every: (o) => o.loadoutIntervalMs ?? EVERY_15S,
    read: ({ loadouts }) =>
      loadouts &&
      (async (caps) => {
        // A hub without seat-spec refuses the member / AgentSpec / topology keys (strict schema).
        // The reader is told the shape so a stripped send is re-sent full once the caps grow (C100).
        const full = caps().has(HUB_CAPS.SEAT_SPEC);
        const p = await loadouts(full);

        return (
          p && {
            payloads: full ? p.loadouts : p.loadouts.map(stripSeatSpec),
            markSent: p.markSent,
            markSkipped: skipVia(p.loadouts, p.markSkipped),
          }
        );
      }),
  },
  {
    key: 'database rows',
    event: FLEET_EVENTS.DBROWS,
    since: 'v1.5',
    every: (o) => o.dbRowsIntervalMs ?? EVERY_30S,
    read: ({ dbRows }) =>
      dbRows &&
      (async () => {
        const p = await dbRows();

        return (
          p && {
            payloads: p.pushes,
            markSent: p.markSent,
            markSkipped: skipVia(p.pushes, p.markSkipped),
          }
        );
      }),
  },
  {
    key: 'daemon data',
    event: FLEET_EVENTS.DAEMONDATA,
    since: 'v2',
    needs: HUB_CAPS.DAEMONDATA,
    every: (o) => o.daemonDataIntervalMs ?? EVERY_10S,
    read: ({ daemonData }) =>
      daemonData &&
      (async (caps) => {
        const p = await daemonData();
        const reasons = caps().has(HUB_CAPS.STATE_REASONS);

        return (
          p && {
            payloads: reasons ? p.pushes : p.pushes.map(stripFindingReasons),
            markSent: p.markSent,
            markSkipped: skipVia(p.pushes, p.markSkipped),
          }
        );
      }),
  },
  {
    key: 'mission files',
    event: FLEET_EVENTS.MISSIONFILES,
    since: 'run board',
    needs: HUB_CAPS.MISSIONFILES,
    every: (o) => o.missionFilesIntervalMs ?? EVERY_30S,
    read: ({ missionFiles }) =>
      missionFiles &&
      (async () => {
        const p = await missionFiles();

        return (
          p && {
            payloads: p.pushes,
            markSent: p.markSent,
            markSkipped: skipVia(p.pushes, p.markSkipped),
          }
        );
      }),
  },
  {
    key: 'rig specs',
    event: FLEET_EVENTS.RIGSPECS,
    since: 'N10',
    needs: HUB_CAPS.RIG_SPECS,
    every: (o) => o.rigSpecsIntervalMs ?? EVERY_15S,
    read: ({ rigSpecs }) =>
      rigSpecs &&
      (async (caps) => {
        const p = await rigSpecs();
        const warns = caps().has(HUB_CAPS.SPEC_WARNINGS);

        return (
          p && {
            payloads: [warns ? p.push : stripSpecEntryWarnings(p.push)],
            markSent: p.markSent,
            markSkipped: skipVia([p.push], p.markSkipped),
          }
        );
      }),
  },
  {
    key: 'rig commands',
    event: FLEET_EVENTS.RIGCOMMANDS,
    since: 'N10',
    needs: HUB_CAPS.RIG_COMMANDS,
    // The snapshot's cadence: a new command shows on the page within a push or two.
    every: (o) => o.rigCommandsIntervalMs ?? PUSH_INTERVAL_MS,
    read: ({ rigCommands }) => rigCommands && (async () => onePush(await rigCommands())),
  },
  {
    key: 'attention list',
    event: FLEET_EVENTS.ATTENTION,
    since: 'the attention channel',
    needs: HUB_CAPS.ATTENTION,
    every: (o) => o.attentionIntervalMs ?? EVERY_10S,
    read: ({ attention }) => attention && (async () => onePush(await attention())),
  },
  {
    key: 'account readings',
    event: FLEET_EVENTS.ACCOUNT_READINGS,
    since: 'the account check',
    needs: HUB_CAPS.ACCOUNT_READINGS,
    // The reader reads OpenRig every 5 minutes; this is how soon a reconnected hub gets it again.
    every: (o) => o.accountReadingsIntervalMs ?? EVERY_10S,
    read: ({ accountReadings }) =>
      accountReadings && (async () => onePush(await accountReadings())),
  },
  {
    key: 'database schema',
    event: FLEET_EVENTS.SCHEMA,
    since: 'v1.4',
    every: (o) => o.schemaIntervalMs ?? EVERY_30S,
    read: ({ schema }) => schema && (async () => onePush(await schema())),
  },
];

/** Starts every channel the options switch on, in table order. */
export function startChannels(opts: ChannelOptions, deps: ChannelDeps): void {
  for (const row of CHANNELS) {
    const take = row.read(opts);

    if (take) {
      startChannel({ ...row, every: row.every(opts), take }, deps);
    }
  }
}
