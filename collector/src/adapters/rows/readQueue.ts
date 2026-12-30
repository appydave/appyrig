import { OPEN_QUEUE_STATES, type QueueInfo, type QueueItem } from '@appydave/shared';
import { errorMessage } from '@collector/adapters/narrow/errors.js';
import { mergeQueue, type QueueRead } from './queue.js';

/** The queue reads of one machine through the `rig` program, reused for a while (the queue is large). */

type Run = (
  bin: string,
  args: string[]
) => Promise<{ stdout: string; stderr: string; code: number }>;

interface Held {
  at: number;
  value: QueueRead;
  openError: string | null;
}

export interface QueuePart {
  queue: QueueItem[];
  queueInfo?: QueueInfo;
  warnings: string[];
}

/** OpenRig says a page was cut on stderr, with exit code 0. */
const CUT = /more rows match/;
const HISTORY_LIMIT = 5000;
/**
 * How far back the history is asked for. The narrow window is used while the wide one is cut: a
 * busy Mac closes more than HISTORY_LIMIT rows in 30 days.
 */
const WIDE_MS = 30 * 86_400_000;
const NARROW_MS = 7 * 86_400_000;
/** A narrow read this small means the wide one is worth trying again. */
const WIDEN_UNDER = 1000;

async function listQueue(run: Run, rigBin: string, args: string[]) {
  const r = await run(rigBin, ['queue', 'list', '-a', '-A', '--full', '--json', ...args]);

  if (r.code !== 0) {
    throw new Error(`rig queue list exited ${r.code}: ${r.stderr.trim().slice(0, 200)}`);
  }

  const rows: unknown = JSON.parse(r.stdout);

  return { rows, cut: CUT.test(r.stderr) };
}

/** Rows of every state updated lately: the open ones stay even when the open read fails. */
async function listHistory(run: Run, rigBin: string, windowMs: number) {
  const since = new Date(Date.now() - windowMs).toISOString();
  const got = await listQueue(run, rigBin, [
    '--updated-since',
    since,
    '--limit',
    String(HISTORY_LIMIT),
  ]);

  return { ...got, since, windowMs };
}

/** The history from the wide window, or the narrow one when the wide read is cut. */
async function readHistory(run: Run, rigBin: string, from: number) {
  const first = await listHistory(run, rigBin, from);

  return first.cut && from > NARROW_MS ? listHistory(run, rigBin, NARROW_MS) : first;
}

/** The window the next refresh starts with. */
function nextWindow({ windowMs, rows }: { windowMs: number; rows: unknown }): number {
  return Array.isArray(rows) && rows.length < WIDEN_UNDER ? WIDE_MS : windowMs;
}

/**
 * Two reads: the rows updated lately (OpenRig cuts a page by date created, so the read is bounded
 * by update time first), and the open rows by themselves, so open work never depends on that cut.
 * A failed open read keeps the history, open rows included, and says so.
 */
async function readBoth(run: Run, rigBin: string, from: number) {
  const history = await readHistory(run, rigBin, from);
  const open = ['--state', OPEN_QUEUE_STATES.join(','), '--limit', '100000'];
  let still: unknown = null;
  let openError: string | null = null;

  try {
    still = (await listQueue(run, rigBin, open)).rows;
  } catch (e) {
    openError = errorMessage(e);
  }

  const value = mergeQueue(history.rows, still, history);

  return { held: { at: Date.now(), value, openError }, window: nextWindow(history) };
}

export function createQueueReader(run: Run, rigBin: string, ttlMs: number) {
  let held: Held | null = null;
  let window = WIDE_MS;
  const read = async (): Promise<Held> => {
    if (!held || Date.now() - held.at >= ttlMs) {
      ({ held, window } = await readBoth(run, rigBin, window));
    }

    return held;
  };

  return {
    async bodies(): Promise<Map<string, string>> {
      return (await read()).value.bodies;
    },

    /** The snapshot's share of the queue; a read that fails is a warning, never a throw. */
    async part(): Promise<QueuePart> {
      try {
        const { value, openError } = await read();
        const warnings = openError ? [`open requests not read by themselves: ${openError}`] : [];

        return { queue: value.queue, queueInfo: value.info, warnings };
      } catch (e) {
        return { queue: [], warnings: [`queue unreadable: ${errorMessage(e)}`] };
      }
    },
  };
}
