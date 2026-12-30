import { QUEUE_MAX_ITEMS, type FleetMachine, type QueueItem } from '@appydave/shared';
import { rigQueue } from '@client/domain/fleet/views/core/queue.js';

/**
 * This machine's older rows are not all here. Its collector says so (`queueInfo`); an older one says
 * nothing, and then a list that reached the cap is taken as cut.
 */
export const queueCapped = (fm: FleetMachine): boolean => {
  const info = fm.snapshot.queueInfo;

  return info ? info.closedSince !== null : fm.snapshot.queue.length >= QUEUE_MAX_ITEMS;
};

/** Open rows may be missing, so "nothing waiting" can only mean "nothing in view". */
export const openRowsCut = (fm: FleetMachine): boolean => {
  const info = fm.snapshot.queueInfo;

  return info && info.openLeftOut !== null ? info.openLeftOut > 0 : queueCapped(fm);
};

const READ_CUT = 'history cut at OpenRig’s page limit: closed handoffs are missing';

/** What this machine's queue list is missing for a reason worth raising on every screen. */
export function queueProblems(fm: FleetMachine): string[] {
  const info = fm.snapshot.queueInfo ?? { openLeftOut: 0, badRows: 0, readCut: false };
  const { openLeftOut, badRows } = info;

  return [
    ...[READ_CUT].filter(() => info.readCut),
    ...(openLeftOut
      ? [`${openLeftOut} open handoff${openLeftOut === 1 ? '' : 's'} left out: too big to send`]
      : []),
    ...(badRows ? [`${badRows} queue row${badRows === 1 ? '' : 's'} unreadable, dropped`] : []),
  ];
}

/**
 * The cap keeps the most recently updated rows, so the history is complete only from its oldest
 * update on: a row created after that was updated after it too. Null when nothing was cut.
 */
function queueCompleteSince(fm: FleetMachine): number | null {
  if (!queueCapped(fm)) {
    return null;
  }

  const since = fm.snapshot.queueInfo?.closedSince;

  return since
    ? Date.parse(since)
    : Math.min(...fm.snapshot.queue.map((q) => Date.parse(q.updatedAt)));
}

/**
 * The rig's rows to tell a story in time from. A row created before the complete part is a
 * straggler kept for a late update: with the rows around it gone, a gap beside it means nothing.
 */
export function rigStoryQueue(fm: FleetMachine, rig: string): QueueItem[] {
  const since = queueCompleteSince(fm);
  const rows = rigQueue(fm, rig);

  return since === null ? rows : rows.filter((q) => Date.parse(q.createdAt) >= since);
}

/** What a screen must say when its list was cut; null when nothing was. */
export function queueCapNote(fm: FleetMachine): string | null {
  const since = queueCompleteSince(fm);

  if (since === null) {
    return null;
  }

  const from = new Date(since).toLocaleString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

  const info = fm.snapshot.queueInfo;

  if (info?.openLeftOut === 0) {
    return `Only the newest closed handoffs on this machine are kept, so this shows work from ${from} on. Every open handoff is here.`;
  }

  return `Only the newest ${QUEUE_MAX_ITEMS} handoffs on this machine are kept, so this shows work from ${from} on. Older handoffs are not here, and some may still be open.`;
}
