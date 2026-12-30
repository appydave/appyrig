import {
  HUB_CAPS,
  namesV2Key,
  stripOpenQueue,
  stripSpecFields,
  stripSpecWarnings,
  stripStateReasons,
  stripV2Fields,
  type MachineSnapshot,
  type SeatHistory,
} from '@appydave/shared';
import type { PendingHistory } from '@collector/adapters/history.js';
import type { PendingHandoffs } from '@collector/adapters/handoffs.js';
import { errorMessage } from '@collector/adapters/narrow/errors.js';
import type { AckResult } from '@collector/pusher/emitAcked.js';
import type { HubCaps } from '@collector/pusher/caps/hubCaps.js';
import type { QuietLog } from '@collector/pusher/quietLog.js';
import { fitLine, fitQueue } from '@collector/pusher/size/fitQueue.js';
import { isOversize, oversizeLine } from '@collector/pusher/size/payloadSize.js';

/** What a loop needs from the pusher, as functions so no copy of its state goes stale. */
export interface LoopDeps {
  isStopped(): boolean;
  connected(): boolean;
  note(line: string): void;
}

export interface LoopSpec {
  name: string;
  step: () => Promise<void>;
  everyMs: number;
  deps: LoopDeps;
}

export interface Loop {
  /** Runs one tick at once (the snapshot loop starts this way). */
  now(): void;
  /** Arms the next tick `ms` from now. */
  after(ms: number): void;
  /** Clears the armed timer. */
  stop(): void;
}

/**
 * A pusher loop: while connected, run `step`; a step that throws is logged as `<name> failed`,
 * never fatal; then re-arm unless the pusher stopped. Ticks never overlap: the next is armed only
 * after the step has finished.
 */
export function loop(spec: LoopSpec): Loop {
  const { name, step, everyMs, deps } = spec;
  let timer: NodeJS.Timeout | undefined;
  const tick = async () => {
    if (deps.isStopped()) {
      return;
    }

    try {
      if (deps.connected()) {
        await step();
      }
    } catch (e) {
      deps.note(`${name} failed: ${errorMessage(e)}`);
    }

    if (!deps.isStopped()) {
      timer = setTimeout(tick, everyMs);
    }
  };

  return {
    now: () => void tick(),
    after: (ms) => {
      timer = setTimeout(tick, ms);
    },
    stop: () => {
      if (timer) {
        clearTimeout(timer);
      }
    },
  };
}

export interface SnapshotJob {
  caps: HubCaps;
  build(): Promise<MachineSnapshot>;
  push(snapshot: MachineSnapshot): Promise<AckResult>;
  note(line: string): void;
  log(line: string): void;
  intervalMs: number;
  ackTimeoutMs: number;
}

/** The one line a snapshot ack is noted as. */
function ackLine(ack: AckResult, ackTimeoutMs: number, intervalMs: number): string {
  if ('timeout' in ack) {
    return `no ack from hub within ${ackTimeoutMs}ms`;
  }

  return ack.ok
    ? `pushing every ${intervalMs}ms: acked by hub`
    : `snapshot refused: ${ack.failureMode}: ${ack.message}`;
}

/** An ack carries the hub's caps; a refusal naming a v2 key sends v1.5 until the hub reconnects. */
function learnFromAck(job: SnapshotJob, ack: AckResult, sentNewFields: boolean): void {
  if ('timeout' in ack) {
    return;
  }

  if (ack.ok) {
    job.caps.learn(ack.caps ?? []);
  } else if (sentNewFields && namesV2Key(ack.message)) {
    job.caps.refuseV2();
    job.log('hub refused a v2 snapshot field: sending the v1.5 shape until it reconnects');
  }
}

/** Waits for the hub's caps and builds, or null when the pusher stopped or lost the hub meanwhile (#27). */
async function buildWhileOn(job: SnapshotJob, on: LoopDeps): Promise<MachineSnapshot | null> {
  const stillOn = () => !on.isStopped() && on.connected();

  await job.caps.waitForFirst();
  if (!stillOn()) {
    return null;
  }

  const built = await job.build();

  // A build takes seconds. A snapshot built across a drop would sit in socket.io's buffer and go out
  // stale on the reconnect, before the hub has re-announced its caps.
  return stillOn() ? built : null;
}

/** Each cap and what to take out for a hub without it. The queue's cut goes last. */
const SHAPES = [
  [HUB_CAPS.V2_FIELDS, stripV2Fields],
  [HUB_CAPS.SPEC_FIELDS, stripSpecFields],
  [HUB_CAPS.STATE_REASONS, stripStateReasons],
  [HUB_CAPS.SPEC_WARNINGS, stripSpecWarnings],
  [HUB_CAPS.QUEUE_OPEN, stripOpenQueue],
] as const;

/** The snapshot in the shape this hub takes, and whether that carries anything an older one refuses. */
function shapeFor(caps: HubCaps, built: MachineSnapshot) {
  return {
    whole: SHAPES.reduce((snap, [cap, strip]) => (caps.offers(cap) ? snap : strip(snap)), built),
    sentNewFields: SHAPES.some(([cap]) => caps.offers(cap)),
  };
}

/**
 * One snapshot push: wait for the hub's caps, build, strip what the hub did not advertise, then
 * send, unless it is over the size guard: sending that would only cost the connection, every tick.
 * `on` is checked after the caps wait and after the build, as the side channels do (#27).
 */
export async function pushSnapshot(job: SnapshotJob, on: LoopDeps): Promise<void> {
  const built = await buildWhileOn(job, on);

  if (!built) {
    return;
  }

  const { whole, sentNewFields } = shapeFor(job.caps, built);
  const snapshot = fitQueue(whole);
  const cut = fitLine(whole, snapshot);

  if (cut) {
    job.log(cut);
  }

  if (isOversize(snapshot)) {
    job.note(oversizeLine('snapshot'));

    return;
  }

  const ack = await job.push(snapshot);

  learnFromAck(job, ack, sentNewFields);
  job.note(ackLine(ack, job.ackTimeoutMs, job.intervalMs));
}

export interface HistoryJob {
  histories(): Promise<PendingHistory[]>;
  push(history: SeatHistory): Promise<AckResult>;
  log: QuietLog;
}

/** Marked sent only when the hub accepts it. */
function settleHistory(p: PendingHistory, ack: AckResult, note: (line: string) => void): void {
  if ('timeout' in ack) {
    note(`no ack for history of ${p.history.seat}`);
  } else if (ack.ok) {
    p.markSent();
  } else {
    note(`history refused for ${p.history.seat}: ${ack.failureMode}: ${ack.message}`);
  }
}

/** Seat histories: one emit per changed seat. One over the size guard stays unsent and warned about. */
export async function pushHistories(job: HistoryJob): Promise<void> {
  for (const p of await job.histories()) {
    if (isOversize(p.history)) {
      const what = `history of ${p.history.seat}`;

      job.log.warnSometimes(`${what}:size`, oversizeLine(what));
      continue;
    }

    settleHistory(p, await job.push(p.history), job.log.note);
  }
}

export interface HandoffJob {
  handoffs(): Promise<PendingHandoffs | null>;
  push(bodies: PendingHandoffs['bodies']): Promise<AckResult>;
  log: QuietLog;
}

/** An older hub has no listener for this event, so no ack comes back: a timeout, retried next tick. */
function settleHandoffs(pending: PendingHandoffs, ack: AckResult, log: QuietLog): void {
  if ('timeout' in ack) {
    log.warnSometimes('handoffs', 'no ack for queue bodies (is the hub older than v1.4?)');
  } else if (ack.ok) {
    pending.markSent();
  } else {
    log.note(`queue bodies refused: ${ack.failureMode}: ${ack.message}`);
  }
}

/** Queue bodies: one batch per tick, marked sent only when the hub accepts it. */
export async function pushHandoffs(job: HandoffJob): Promise<void> {
  const pending = await job.handoffs();

  if (!pending) {
    return;
  }

  if (isOversize(pending.bodies)) {
    job.log.warnSometimes('handoffs:size', oversizeLine('queue bodies'));

    return;
  }

  settleHandoffs(pending, await job.push(pending.bodies), job.log);
}
