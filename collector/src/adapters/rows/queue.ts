import { z } from 'zod';
import {
  OPEN_QUEUE_STATES,
  QUEUE_MAX_ITEMS,
  QUEUE_NOTE_MAX,
  QUEUE_ROWS_MAX,
  type QueueInfo,
  type QueueItem,
} from '@appydave/shared';
import { optText } from '@collector/adapters/daemon.js';
import { LenientQueueItem } from '@collector/adapters/openrigShapes.js';
import { parseList, splitList, type OnBadRow } from './lists.js';

/** `rig queue list --full --json` into AppyRig's queue rows and bodies. Pure parsing. */

const SUMMARY_MAX = 160;

type QueueRow = z.infer<typeof LenientQueueItem>;

function summaryOf(item: QueueRow): string | null {
  const s = item.summary?.trim();

  if (s) {
    return s.slice(0, SUMMARY_MAX);
  }

  const firstLine = item.body
    ?.split('\n')
    .find((l) => l.trim().length > 0)
    ?.trim();

  return firstLine ? firstLine.slice(0, SUMMARY_MAX) : null;
}

function noteFields(q: QueueRow): Partial<QueueItem> {
  const out: Partial<QueueItem> = {};

  for (const k of ['closureReason', 'closureTarget', 'blockedOn', 'humanIntent', 'tier'] as const) {
    const v = optText(q[k], QUEUE_NOTE_MAX);

    if (v !== undefined) {
      out[k] = v;
    }
  }

  return out;
}

function itemOf(q: QueueRow): QueueItem {
  return {
    id: q.qitemId,
    source: q.sourceSession ?? null,
    destination: q.destinationSession ?? null,
    state: q.state,
    priority: q.priority ?? null,
    tags: q.tags ?? [],
    summary: summaryOf(q),
    createdAt: q.tsCreated,
    updatedAt: q.tsUpdated,
    // v2: each omitted when the daemon sent nothing (or only an empty string / a non-string).
    ...noteFields(q),
  };
}

const newestFirst = (a: QueueItem, b: QueueItem): number => b.updatedAt.localeCompare(a.updatedAt);

/** Body-free rows, newest first, capped at QUEUE_MAX_ITEMS. */
export function parseQueue(raw: unknown, onBad?: OnBadRow): QueueItem[] {
  return parseList(LenientQueueItem, raw, { what: 'queue list', onBad })
    .map(itemOf)
    .sort(newestFirst)
    .slice(0, QUEUE_MAX_ITEMS);
}

/** queue id → message body. Rows with none are left out, so "no body" never becomes an empty one. */
function bodiesOf(rows: QueueRow[]): Map<string, string> {
  return new Map(rows.flatMap((q) => (q.body ? [[q.qitemId, q.body] as const] : [])));
}

/**
 * v1.4 · S4: queue id → message body, from the same `rig queue list --full` read as parseQueue.
 * Bodies are not part of the snapshot (too large); a separate channel sends each one once.
 */
export function parseQueueBodies(raw: unknown): Map<string, string> {
  return bodiesOf(parseList(LenientQueueItem, raw, { what: 'queue list' }));
}

const RowId = z.looseObject({ qitemId: z.string() });

/**
 * Both reads parsed. Bad rows are judged together, so the only open row being bad does not take the
 * history with it, and one seen by both reads counts once.
 */
function splitReads(recentRaw: unknown, openRaw: unknown) {
  const recent = splitList(LenientQueueItem, recentRaw, 'queue list');
  const open = splitList(LenientQueueItem, openRaw ?? [], 'open queue list');
  const dropped = [...recent.bad, ...open.bad];

  if (dropped.length > 0 && recent.good.length + open.good.length === 0) {
    throw new Error(dropped[0]!.why);
  }

  const bad = new Set(dropped.map((b) => RowId.safeParse(b.row).data?.qitemId ?? b.why));

  return { recent: recent.good, open: open.good, badRows: bad.size };
}

/** Closed rows were cut from the window: the history is whole only from its oldest closed row on. */
function closedSinceOf(window: QueueItem[], cut: boolean): string | null {
  const closed = window.filter((q) => !OPEN_QUEUE_STATES.includes(q.state));
  const oldest = (closed.length > 0 ? closed : window).at(-1)?.updatedAt;

  return cut && oldest ? new Date(oldest).toISOString() : null;
}

export interface QueueRead {
  queue: QueueItem[];
  info: QueueInfo;
  /** queue id → message body, for the rows in `queue` that have one. */
  bodies: Map<string, string>;
}

/**
 * The newest QUEUE_MAX_ITEMS of the history read, plus every row of the open read (`null` = that read
 * failed), merged by id: the open read is the later one, so its copy of a row wins. Newest first.
 */
export function mergeQueue(recentRaw: unknown, openRaw: unknown): QueueRead {
  const { recent, open, badRows } = splitReads(recentRaw, openRaw);
  const newest = recent.map(itemOf).sort(newestFirst);
  const window = newest.slice(0, QUEUE_MAX_ITEMS);
  const openItems = open.map(itemOf).sort(newestFirst);
  const room = QUEUE_ROWS_MAX - QUEUE_MAX_ITEMS;
  const byId = new Map([...window, ...openItems.slice(0, room)].map((q) => [q.id, q]));
  const bodies = bodiesOf([...recent, ...open].filter((q) => byId.has(q.qitemId)));

  return {
    queue: [...byId.values()].sort(newestFirst),
    bodies,
    info: {
      closedSince: closedSinceOf(window, newest.length > window.length),
      openLeftOut: openRaw === null ? null : Math.max(0, openItems.length - room),
      badRows,
    },
  };
}
