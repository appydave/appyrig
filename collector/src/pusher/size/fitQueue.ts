import {
  OPEN_QUEUE_STATES,
  QUEUE_ROWS_MAX,
  type MachineSnapshot,
  type QueueInfo,
  type QueueItem,
} from '@appydave/shared';
import { CHANNEL_PAYLOAD_MAX } from './payloadSize.js';

/** Room kept for `queueInfo` changing as rows are left out. */
const INFO_SPARE_BYTES = 100;

const bytes = (v: MachineSnapshot | QueueItem): number => Buffer.byteLength(JSON.stringify(v));

const isOpen = (q: QueueItem): boolean => OPEN_QUEUE_STATES.includes(q.state);

/** The rows to leave out, oldest closed first then oldest open, until the rest fits. */
function rowsToDrop(queue: QueueItem[], overBytes: number): Set<QueueItem> {
  // newest first in the list, so the back of each group is its oldest
  const oldestFirst = [...queue].reverse();
  const out = new Set<QueueItem>();
  let over = overBytes;

  for (const row of [...oldestFirst.filter((q) => !isOpen(q)), ...oldestFirst.filter(isOpen)]) {
    if (over <= 0 && queue.length - out.size <= QUEUE_ROWS_MAX) {
      break;
    }

    out.add(row);
    over -= bytes(row) + 1;
  }

  return out;
}

/** `queueInfo` after `out` was left out, leaving `kept`. */
function infoAfter(
  { queueInfo, collectedAt }: MachineSnapshot,
  kept: QueueItem[],
  out: Set<QueueItem>
): QueueInfo {
  const info = queueInfo!;
  const openOut = [...out].filter(isOpen).length;
  const closedOut = out.size > openOut;
  // every closed row gone: the history is whole from no earlier than now
  const since = kept.filter((q) => !isOpen(q)).at(-1)?.updatedAt ?? collectedAt;

  return {
    ...info,
    closedSince: closedOut ? since : info.closedSince,
    openLeftOut: openOut > 0 ? (info.openLeftOut ?? 0) + openOut : info.openLeftOut,
  };
}

/** Leaving rows out helps: there are too many, or too many bytes that are not all elsewhere. */
function canFit(snapshot: MachineSnapshot, maxBytes: number): boolean {
  if (snapshot.queue.length > QUEUE_ROWS_MAX) {
    return true;
  }

  return bytes(snapshot) > maxBytes && bytes({ ...snapshot, queue: [] }) <= maxBytes;
}

/**
 * A snapshot too big to send loses queue rows instead of not being sent: the oldest closed rows
 * first, then the oldest open ones. `queueInfo` says what went, so the screen can. A snapshot that
 * fits, has no `queueInfo`, or is too big even with an empty queue, comes back unchanged.
 */
export function fitQueue(
  snapshot: MachineSnapshot,
  maxBytes = CHANNEL_PAYLOAD_MAX
): MachineSnapshot {
  if (!snapshot.queueInfo || !canFit(snapshot, maxBytes)) {
    return snapshot;
  }

  const out = rowsToDrop(snapshot.queue, bytes(snapshot) - maxBytes + INFO_SPARE_BYTES);
  const queue = snapshot.queue.filter((q) => !out.has(q));

  return { ...snapshot, queue, queueInfo: infoAfter(snapshot, queue, out) };
}

/** The log line for rows left out, or null when the queue went whole. */
export function fitLine(before: MachineSnapshot, after: MachineSnapshot): string | null {
  const gone = before.queue.length - after.queue.length;

  return gone > 0
    ? `snapshot: ${gone} queue rows left out to stay under ${CHANNEL_PAYLOAD_MAX / 1024} KB`
    : null;
}
