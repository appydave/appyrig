import { ACCOUNT_READ_EVERY_MS, ACCOUNT_READ_MAX_AGE_MS } from './constants.js';
import type { AccountReading } from './index.js';

/**
 * Drops the repeats from one read that started at `since`, without changing what the hub judges from it.
 *
 * Per seat, a run is readings with the same reset and percentage; its first and last are kept. The
 * first and last alone are not enough, because the hub judges up to ACCOUNT_READ_MAX_AGE_MS after the
 * read, by when the start of the lookback has moved into the read. So also kept:
 * - every reading in the oldest zone the lookback can start in;
 * - the first reading of the seat at or after that zone.
 *
 * A silence of the whole lookback needs no rule of its own: it only changes an answer when the reading
 * before it is older than the lookback, so in that zone, and then the one after it is kept already.
 */
export function compactReadings(rows: AccountReading[], since: number): AccountReading[] {
  const zoneEnd = since + ACCOUNT_READ_EVERY_MS + ACCOUNT_READ_MAX_AGE_MS;
  const bySeat = new Map<string, AccountReading[]>();

  for (const r of rows) {
    const list = bySeat.get(r.seat);

    if (list) {
      list.push(r);
    } else {
      bySeat.set(r.seat, [r]);
    }
  }

  return [...bySeat.values()].flatMap((list) => keptOf(list, zoneEnd));
}

const time = (r: AccountReading) => Date.parse(r.sampledAt);

const sameRun = (a: AccountReading | undefined, b: AccountReading | undefined) =>
  a?.resetsAt === b?.resetsAt && a?.percent === b?.percent;

function keptOf(list: AccountReading[], zoneEnd: number): AccountReading[] {
  const sorted = [...list].sort((a, b) => time(a) - time(b));

  return sorted.filter((r, i) => {
    const previous = sorted[i - 1];

    return (
      !previous ||
      !sameRun(previous, r) ||
      !sameRun(r, sorted[i + 1]) ||
      // every reading in the zone after the seat's first, and the first one at or after its end
      time(previous) < zoneEnd
    );
  });
}
