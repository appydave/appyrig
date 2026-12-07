import { isOpen } from '@client/domain/fleet/views/core/queue.js';
import { STALE_MS, ms } from '@client/domain/fleet/views/core/time.js';
import { type FlowMark } from '@client/domain/fleet/views/flow/types.js';

/**
 * C101: what buildFlow would report at each of many replay times, from one pass over the marks
 * instead of one whole flow per time (O(n log n), not O(n²)). Times must be readable (not NaN);
 * the caller asks buildFlow itself for any that are not. flowChapters still passes NaN in `times`:
 * it arrives first (compareTimes puts unreadable stamps first) and stays at slot 0, so the binary
 * searches still see false-then-true; the not-a-time case in chapters.test.ts pins this.
 */
export interface Sweep {
  /** The flow's boxes, in its order (buildFlow's `stages[i].stage`). */
  order: string[];
  /** Handoffs sent back by time t (buildFlow's `rework`). */
  rework: (t: number) => number;
  /** Fresh items waiting at each box of `order` at time t (buildFlow's stage `waiting`). */
  waiting: (t: number) => number[];
}

export function sweepFlow(sweep: { order: string[]; marks: FlowMark[] }, times: number[]): Sweep {
  const sorted = [...new Set(times)].sort((a, b) => a - b);
  const slot = new Map(sorted.map((t, i) => [t, i]));
  const counts = waitingCounts(sweep, sorted);
  const backAt = sortedBackTimes(sweep.marks);

  return {
    order: sweep.order,
    rework: (t) => firstIndex(backAt, (x) => x > t),
    waiting: (t) => counts.map((perSlot) => perSlot[slot.get(t)!]!),
  };
}

/**
 * Per box, per replay time: an item waits fresh at t when it was handed over by t, is still in
 * flight at t (open, or closed after t), and is no older than STALE_MS. Each item is one run of
 * consecutive replay times, added with a difference array and summed once.
 */
function waitingCounts(
  sweep: { order: string[]; marks: FlowMark[] },
  sorted: number[]
): number[][] {
  const box = new Map(sweep.order.map((id, i) => [id, i]));
  const diff = sweep.order.map(() => new Array<number>(sorted.length + 1).fill(0));

  for (const { q, to } of sweep.marks) {
    const b = box.get(to);
    const [lo, hi] = waitingSlots(q, sorted);

    if (b !== undefined && hi > lo) {
      diff[b]![lo]! += 1;
      diff[b]![hi]! -= 1;
    }
  }

  return diff.map((d) => {
    let run = 0;

    return sorted.map((_, i) => (run += d[i]!));
  });
}

/** The replay slots [lo, hi) at which this item waits fresh, by buildFlow's rules (an unreadable stamp included). */
function waitingSlots(q: FlowMark['q'], sorted: number[]): [number, number] {
  const created = ms(q.createdAt);
  const closedAt = ms(q.updatedAt);
  const handedBy = Number.isNaN(created) ? 0 : firstIndex(sorted, (t) => t >= created);
  const closes = isOpen(q)
    ? sorted.length
    : Number.isNaN(closedAt)
      ? 0
      : firstIndex(sorted, (t) => t >= closedAt);
  const goesStale = Number.isNaN(created)
    ? sorted.length
    : firstIndex(sorted, (t) => t - created > STALE_MS);

  return [handedBy, Math.min(closes, goesStale)];
}

/** When each sent-back handoff counts (an unreadable stamp counts at every time), oldest first. */
function sortedBackTimes(marks: FlowMark[]): number[] {
  return marks
    .filter((m) => m.back)
    .map((m) => ms(m.q.createdAt))
    .map((t) => (Number.isNaN(t) ? -Infinity : t))
    .sort((a, b) => a - b);
}

/** The first index whose value passes a test that, once true, stays true (binary search). */
function firstIndex(sorted: number[], pass: (x: number) => boolean): number {
  let lo = 0;
  let hi = sorted.length;

  while (lo < hi) {
    const mid = (lo + hi) >> 1;

    if (pass(sorted[mid]!)) {
      hi = mid;
    } else {
      lo = mid + 1;
    }
  }

  return lo;
}
