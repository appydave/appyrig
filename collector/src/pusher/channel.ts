import { errorMessage } from '@collector/adapters/narrow/errors.js';
import type { AckResult } from '@collector/pusher/emitAcked.js';
import { isOversize, oversizeLine } from '@collector/pusher/size/payloadSize.js';

/** A channel's first tick never waits longer than this, whatever its interval. */
const FIRST_TICK_MAX_MS = 4_000;

/** What a channel's read hands over: payloads to send in order, marked sent once the hub answered each. */
interface Pending {
  payloads: object[];
  markSent(): void;
  /**
   * The size guard refused payloads[index]: the reader must not record it as sent (audit #9).
   * Called before markSent. A read without it gets no markSent at all for a batch with a refusal.
   */
  markSkipped?(index: number): void;
  /** payloads[index]'s group; one group goes all or none (a rig's file chunks: a later one never lands alone). */
  groupOf?(index: number): string | undefined;
}

/** How a batch went: the hub answered every payload sent, some were refused for size, or no ack came. */
type Outcome = 'answered' | 'skipped' | 'no-ack';

/** The pusher's live state and logging, passed in as getters and functions so no copy goes stale. */
export interface ChannelDeps {
  isStopped(): boolean;
  connected(): boolean;
  hubCaps(): ReadonlySet<string>;
  /** The connection's wait for the hub's caps announcement (bounded by capsWaitMs), shared with the snapshot push. */
  waitForCaps(): Promise<void>;
  /** Largest serialized payload sent; anything over it is skipped and logged. */
  maxPayloadBytes: number;
  note(line: string): void;
  warnSometimes(key: string, line: string): void;
  sendAcked(event: string, payload: object): Promise<AckResult>;
  /** Only the timers still armed, for stop() to clear. */
  timers: Set<NodeJS.Timeout>;
}

export interface ChannelSpec {
  key: string;
  event: string;
  every: number;
  /** The hub version that first listens for this event, for the "no ack" warning. */
  since: string;
  /** A HUB_CAPS entry the hub must have advertised before anything is taken or sent. */
  needs?: string;
  take(hubCaps: () => ReadonlySet<string>): Promise<Pending | null>;
}

/** A timer drops out of the list as it fires, so the list holds only what is still armed. */
const later = (fn: () => Promise<void>, ms: number, timers: Set<NodeJS.Timeout>) => {
  const timer = setTimeout(() => {
    timers.delete(timer);
    void fn();
  }, ms);

  timers.add(timer);
};

/** Step 3 of a tick, then the loop: a tick that throws is logged, never fatal. */
export function startChannel(spec: ChannelSpec, deps: ChannelDeps): void {
  const tick = async () => {
    if (deps.isStopped()) {
      return;
    }

    try {
      await takeAndSend(spec, deps);
    } catch (e) {
      deps.note(`${spec.key} tick failed: ${errorMessage(e)}`);
    }

    if (!deps.isStopped()) {
      later(tick, spec.every, deps.timers);
    }
  };

  later(tick, Math.min(spec.every, FIRST_TICK_MAX_MS), deps.timers);
}

/**
 * Step 1: take what is waiting, but only while connected and the hub has the cap this channel needs.
 * Caps are forgotten on every (re)connect and announced again just after it, so a tick in between
 * would read an empty set: a loadout would go out stripped of its seat-spec keys and be marked sent.
 * So, like the snapshot push, it waits for the announcement first. A hub slower than capsWaitMs
 * still gets the stripped shape first; the loadout reader re-sends it full once the caps arrive (C100).
 */
async function takeAndSend(spec: ChannelSpec, deps: ChannelDeps): Promise<void> {
  if (!deps.connected()) {
    return;
  }

  await deps.waitForCaps();

  if (!stillWanted(spec, deps)) {
    return;
  }

  const pending = await spec.take(deps.hubCaps);

  if (!pending) {
    return;
  }

  if (marksSent(await sendEach(pending, spec, deps), pending)) {
    pending.markSent();
  }
}

/**
 * A refused payload is never recorded as sent: markSkipped kept it out of this markSent. A read that
 * cannot say which payload it was is not marked at all, and offers the batch again (audit #9).
 */
const marksSent = (outcome: Outcome, pending: Pending): boolean =>
  outcome === 'answered' || (outcome === 'skipped' && pending.markSkipped !== undefined);

/** After the caps wait: still running, still connected, and the hub has the cap this channel needs. */
function stillWanted(spec: ChannelSpec, deps: ChannelDeps): boolean {
  if (deps.isStopped() || !deps.connected()) {
    return false;
  }

  return !spec.needs || deps.hubCaps().has(spec.needs);
}

/**
 * Step 2: one payload at a time, skipping any over the size guard (and the rest of its group).
 * A skipped payload never left this machine, so it is handed to markSkipped, never marked sent.
 * A refusal by the hub is its answer about this content, so sending it again gets the same one:
 * it is logged and the batch goes on. It goes out again when the content changes or on a reconnect.
 */
async function sendEach(pending: Pending, spec: ChannelSpec, deps: ChannelDeps): Promise<Outcome> {
  const refused = refusedOf(pending, spec, deps);

  for (const [i, p] of pending.payloads.entries()) {
    if (refused.has(i)) {
      pending.markSkipped?.(i);
      continue;
    }

    if (!(await sendOne(p, spec, deps))) {
      return 'no-ack';
    }
  }

  return refused.size > 0 ? 'skipped' : 'answered';
}

/** The indexes of every payload over the size guard (logged), and of every other payload of its group. */
function refusedOf(pending: Pending, spec: ChannelSpec, deps: ChannelDeps): Set<number> {
  const all = pending.payloads.map((_, i) => i);
  const over = all.filter((i) => isOversize(pending.payloads[i] ?? {}, deps.maxPayloadBytes));
  const group = (i: number): string | undefined => pending.groupOf?.(i);
  const groups = new Set<string | undefined>(over.map(group).filter((g) => g !== undefined));

  if (over.length > 0) {
    deps.warnSometimes(`${spec.key}:size`, oversizeLine(spec.key, deps.maxPayloadBytes));
  }

  return new Set(all.filter((i) => over.includes(i) || groups.has(group(i))));
}

/** False when no ack came. */
async function sendOne(p: object, spec: ChannelSpec, deps: ChannelDeps): Promise<boolean> {
  const ack = await deps.sendAcked(spec.event, p);

  if ('timeout' in ack) {
    deps.warnSometimes(spec.key, `no ack for ${spec.key} (is the hub older than ${spec.since}?)`);

    return false;
  }

  if (!ack.ok) {
    deps.note(`${spec.key} refused: ${ack.failureMode}: ${ack.message}`);
  }

  return true;
}
