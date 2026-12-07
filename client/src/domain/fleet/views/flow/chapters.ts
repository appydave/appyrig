import { compareTimes, type FleetMachine, type QueueItem } from '@appydave/shared';
import { isOpen } from '@client/domain/fleet/views/core/queue.js';
import { rigStoryQueue } from '@client/domain/fleet/views/core/queueCap.js';
import { bare } from '@client/domain/fleet/views/core/addresses.js';
import { MS_PER_MINUTE, STALE_MS, ms } from '@client/domain/fleet/views/core/time.js';
import {
  type Chapter,
  type FlowOptions,
  type FlowView,
} from '@client/domain/fleet/views/flow/types.js';
import { buildFlow, flowMarks, flowRange } from '@client/domain/fleet/views/flow/flow.js';
import { type Sweep, sweepFlow } from '@client/domain/fleet/views/flow/sweep.js';

/** The shortest wait that earns its own line in the replay chapters. */
const CHAPTER_MIN_WAIT_MINUTES = 5;

const hhmm = (t: number) =>
  new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

interface ChapterQuery {
  fm: FleetMachine;
  rig: string;
  now: number;
  opts?: FlowOptions;
}

interface Peak {
  at: number;
  n: number;
  where: string;
  flow: FlowView;
}

/** What scanRun reads at each handoff time: the swept counts, or (for an unreadable time) the flow itself. */
interface Replay {
  sweep: Sweep;
  flowAt: (t: number) => FlowView;
}

/**
 * The moments worth pausing on in a run, found from the queue alone so any rig gets them:
 * the first handoff, the first item sent back, the biggest fresh queue, the longest real wait, the end.
 */
export function flowChapters({ fm, rig, now, opts = {} }: ChapterQuery): Chapter[] {
  const items = [...rigStoryQueue(fm, rig)].sort((a, b) => compareTimes(a.createdAt, b.createdAt));
  const range = flowRange(items);

  if (!range) {
    return [];
  }

  const flowAt = (t: number) => buildFlow({ fm, rig, at: t, now, opts })!;
  const sweep = sweepFlow(
    flowMarks({ fm, rig, now, opts })!,
    items.map((q) => ms(q.createdAt))
  );
  const { firstRework, peak } = scanRun(items, { sweep, flowAt });

  return [
    startChapter(items[0]!),
    firstRework,
    peak && peakChapter(peak),
    longestWaitChapter(items),
    endChapter(range.end, flowAt(range.end)),
  ]
    .filter((c): c is Chapter => c !== null)
    .sort((a, b) => a.at - b.at);
}

function startChapter(first: QueueItem): Chapter {
  return {
    at: ms(first.createdAt),
    kind: 'start',
    title: 'The run starts',
    text: `${hhmm(ms(first.createdAt))} · ${bare(first.source)} hands the first item to ${bare(first.destination)}.`,
  };
}

/**
 * Replays the run handoff by handoff: the first item sent back, and the biggest fresh queue seen.
 * C101: the counts come from one sweep (sweep.ts), not a whole buildFlow per handoff, which was
 * O(n²) (0.6 s at 500 rows, 9.5 s at 2,000); the peak's flow is built once, for its own time.
 */
function scanRun(
  items: QueueItem[],
  { sweep, flowAt }: Replay
): { firstRework: Chapter | null; peak: Peak | null } {
  let firstRework: Chapter | null = null;
  let peak: Omit<Peak, 'flow'> | null = null;

  for (const q of items) {
    const t = ms(q.createdAt);
    const at = Number.isNaN(t)
      ? countsOf(flowAt(t))
      : { rework: sweep.rework(t), waiting: sweep.waiting(t) };

    firstRework ??= at.rework > 0 ? reworkChapter(q, t) : null;
    peak = biggerPeak(peak, sweep.order, { t, waiting: at.waiting });
  }

  return { firstRework, peak: peak && { ...peak, flow: flowAt(peak.at) } };
}

/** The same counts read off a built flow, for a time the sweep cannot place. */
function countsOf(flow: FlowView): { rework: number; waiting: number[] } {
  return { rework: flow.rework, waiting: flow.stages.map((s) => s.waiting) };
}

function reworkChapter(q: QueueItem, t: number): Chapter {
  return {
    at: t,
    kind: 'first-rework',
    title: 'First sent back',
    text: `${hhmm(t)} · ${bare(q.source)} sends an item back to ${bare(q.destination)}: a verdict, an answer or rework.`,
  };
}

/** The box with the most fresh waiting items (the first in box order on a tie), if it beats the peak so far. */
function biggerPeak(
  peak: Omit<Peak, 'flow'> | null,
  order: string[],
  at: { t: number; waiting: number[] }
): Omit<Peak, 'flow'> | null {
  const top = topBox(at.waiting);

  return top !== null && at.waiting[top]! > (peak?.n ?? 1)
    ? { at: at.t, n: at.waiting[top]!, where: order[top]! }
    : peak;
}

function topBox(waiting: number[]): number | null {
  return waiting.reduce<number | null>(
    (best, n, i) => (best === null || n > waiting[best]! ? i : best),
    null
  );
}

function peakChapter(peak: Peak): Chapter {
  const label = peak.flow.stages.find((s) => s.stage === peak.where)?.label ?? peak.where;

  return {
    at: peak.at,
    kind: 'peak',
    title: 'Biggest queue',
    text: `${hhmm(peak.at)} · ${peak.n} items waiting at ${label} at once. This is where the run slowed down.`,
  };
}

/** The longest wait that was real work (closed, and under the stale cut-off), if it is worth a chapter. */
function longestWaitChapter(items: QueueItem[]): Chapter | null {
  const waits = items
    .filter((q) => !isOpen(q))
    .map((q) => ({ q, w: ms(q.updatedAt) - ms(q.createdAt) }))
    .filter((x) => x.w <= STALE_MS)
    .sort((a, b) => b.w - a.w);
  const longest = waits[0];

  if (!longest || longest.w < CHAPTER_MIN_WAIT_MINUTES * MS_PER_MINUTE) {
    return null;
  }

  const mins = Math.round(longest.w / MS_PER_MINUTE);

  return {
    at: ms(longest.q.createdAt),
    kind: 'longest-wait',
    title: 'Longest wait',
    text: `${hhmm(ms(longest.q.createdAt))} · an item for ${bare(longest.q.destination)} waits ${mins} min before it is closed.`,
  };
}

function endChapter(end: number, endFlow: FlowView): Chapter {
  return {
    at: end,
    kind: 'end',
    title: 'Where it ended',
    text: `${hhmm(end)} · ${endFlow.total} handoffs${endFlow.mode === 'roles' ? `, ${endFlow.rework} sent back` : ''}.`,
  };
}
