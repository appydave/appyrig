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

async function listQueue(run: Run, rigBin: string, args: string[]): Promise<unknown> {
  const r = await run(rigBin, ['queue', 'list', '-a', '-A', '--full', '--json', ...args]);

  if (r.code !== 0) {
    throw new Error(`rig queue list exited ${r.code}: ${r.stderr.trim().slice(0, 200)}`);
  }

  return JSON.parse(r.stdout);
}

/**
 * Two reads: the history (cut by OpenRig at 5000, by date created) and the open rows by themselves,
 * so open work never depends on that cut. A failed open read keeps the history and says so.
 */
async function readBoth(run: Run, rigBin: string): Promise<Held> {
  const recent = await listQueue(run, rigBin, ['--limit', '5000']);
  const open = ['--state', OPEN_QUEUE_STATES.join(','), '--limit', '100000'];
  let still: unknown = null;
  let openError: string | null = null;

  try {
    still = await listQueue(run, rigBin, open);
  } catch (e) {
    openError = errorMessage(e);
  }

  return { at: Date.now(), value: mergeQueue(recent, still), openError };
}

export function createQueueReader(run: Run, rigBin: string, ttlMs: number) {
  let held: Held | null = null;
  const read = async (): Promise<Held> => {
    if (!held || Date.now() - held.at >= ttlMs) {
      held = await readBoth(run, rigBin);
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
