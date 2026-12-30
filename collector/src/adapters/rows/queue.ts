import { z } from 'zod';
import {
  OPEN_QUEUE_STATES,
  QUEUE_MAX_ITEMS,
  QUEUE_NOTE_MAX,
  QUEUE_ROWS_MAX,
  type QueueInfo,
  type QueueItem,
} from '@appydave/shared';
import { optText, splitList } from './lists.js';

/** `rig queue list --full --json` into AppyRig's queue rows and bodies. Pure parsing. */

const SUMMARY_MAX = 160;

const str = z.string();
const strN = z.string().nullable();

const LenientQueueItem = z.looseObject({
  qitemId: str,
  tsCreated: str,
  tsUpdated: str,
  sourceSession: strN.optional(),
  destinationSession: strN.optional(),
  state: str,
  priority: strN.optional(),
  tags: z.array(str).nullish(),
  summary: strN.optional(),
  body: str.optional(),
  // v2: lenient on purpose (unknown + typeof in daemon.ts).
  closureReason: z.unknown().optional(),
  closureTarget: z.unknown().optional(),
  blockedOn: z.unknown().optional(),
  humanIntent: z.unknown().optional(),
  tier: z.unknown().optional(),
});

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

/**
 * v1.4 · S4: queue id → message body. Bodies are not part of the snapshot (too large); a separate
 * channel sends each one once. Rows with none are left out, so "no body" never becomes an empty one.
 */
function bodiesOf(rows: QueueRow[]): Map<string, string> {
  return new Map(rows.flatMap((q) => (q.body ? [[q.qitemId, q.body] as const] : [])));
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

/** How the history read was made: closed rows updated since `since`, and whether OpenRig cut it. */
export interface ClosedRead {
  since: string;
  cut: boolean;
}

/** When the oldest row the list kept was last updated: only a bound when the list was trimmed. */
function keptFrom(window: QueueItem[], trimmed: boolean): number[] {
  const closed = window.filter((q) => !OPEN_QUEUE_STATES.includes(q.state));
  const oldest = (closed.length > 0 ? closed : window).at(-1)?.updatedAt;

  return trimmed && oldest ? [Date.parse(oldest)] : [];
}

/** The read's own start, and, when OpenRig cut it (newest created first), how far back it got. */
function readFrom(recent: QueueRow[], read: ClosedRead | undefined): number[] {
  if (!read) {
    return [];
  }

  const created = read.cut ? recent.map((q) => Date.parse(q.tsCreated)) : [];
  const reached = created.length > 0 ? [created.reduce((a, b) => Math.min(a, b))] : [];

  return [Date.parse(read.since), ...reached];
}

/**
 * The time from which the closed history is whole, never earlier than what was read: the latest of
 * the bounds. Null when nothing bounds it.
 */
function closedSinceOf(bounds: number[]): string | null {
  return bounds.length > 0 ? new Date(Math.max(...bounds)).toISOString() : null;
}

export interface QueueRead {
  queue: QueueItem[];
  info: QueueInfo;
  /** queue id → message body, for the rows in `queue` that have one. */
  bodies: Map<string, string>;
}

/**
 * Every open row either read saw, newest first. The open read is the later one, so its copy wins; a
 * row open only in the history read (the open read failed, or it closed in between) is kept.
 */
function openOf(history: QueueItem[], open: QueueRow[]): QueueItem[] {
  const seen = history.filter((q) => OPEN_QUEUE_STATES.includes(q.state));
  const byId = new Map([...seen, ...open.map(itemOf)].map((q) => [q.id, q]));

  return [...byId.values()].sort(newestFirst);
}

/**
 * The newest QUEUE_MAX_ITEMS of the history read, plus every open row (`openRaw` null = that read
 * failed), merged by id. Newest first.
 */
export function mergeQueue(recentRaw: unknown, openRaw: unknown, read?: ClosedRead): QueueRead {
  const { recent, open, badRows } = splitReads(recentRaw, openRaw);
  const newest = recent.map(itemOf).sort(newestFirst);
  const window = newest.slice(0, QUEUE_MAX_ITEMS);
  const openItems = openOf(newest, open);
  const room = QUEUE_ROWS_MAX - QUEUE_MAX_ITEMS;
  const byId = new Map([...window, ...openItems.slice(0, room)].map((q) => [q.id, q]));
  const bodies = bodiesOf([...recent, ...open].filter((q) => byId.has(q.qitemId)));

  return {
    queue: [...byId.values()].sort(newestFirst),
    bodies,
    info: {
      closedSince: closedSinceOf([
        ...keptFrom(window, newest.length > window.length),
        ...readFrom(recent, read),
      ]),
      ...(read?.cut ? { readCut: true } : {}),
      openLeftOut: openRaw === null ? null : Math.max(0, openItems.length - room),
      badRows,
    },
  };
}
