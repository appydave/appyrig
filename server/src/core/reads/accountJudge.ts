import {
  ACCOUNT_LOOKBACK_MS,
  type AccountCheckOutput,
  type AccountReading,
} from '@appydave/shared';

/**
 * A port of architect-lead's passed Python check (`weekly`, `fresh`, `judge`): same rules, same
 * order, same constants. It names no account: "right" means the same account as the M4.
 * First match wins:
 * - no M2 reading in the window, or nothing on the M4 to compare with, or the M4 disagrees: can't tell
 * - an M2 seat shows another weekly reset, in a new answer or with no earlier reading: wrong
 * - only idle seats show another reset, no new answer, or a new answer off the M4's percentage: can't tell
 * - otherwise right
 */

/** Points: a reading taken a moment earlier can be slightly behind. */
const SLACK = 2;

export type Judged = Omit<AccountCheckOutput, 'checkedAt'>;

const at = (r: AccountReading) => Date.parse(r.sampledAt);
const oldestFirst = (rows: AccountReading[]) => [...rows].sort((a, b) => at(a) - at(b));
const newestOf = (rows: Iterable<AccountReading>) => oldestFirst([...rows]).at(-1)!;
const cantTell = (why: string): Judged => ({ verdict: 'cant-tell', why });

/** Readings sampled from `lo - lookback` to `hi` whose weekly reset is still ahead at `hi`. */
export function weekly(rows: AccountReading[], from: number, hi: number): AccountReading[] {
  return rows.filter((r) => at(r) >= from && at(r) <= hi && Date.parse(r.resetsAt) > hi);
}

export const lookbackFrom = (lo: number) => lo - ACCOUNT_LOOKBACK_MS;

/**
 * Readings that prove a new answer arrived: the seat's percentage or reset changed since its previous
 * reading. An idle window repaints old numbers with a new time, so a recent time alone proves nothing.
 */
function fresh(rows: AccountReading[], lo: number): AccountReading[] {
  const previous = new Map<string, AccountReading>();

  return oldestFirst(rows).filter((r) => {
    const p = previous.get(r.seat);

    previous.set(r.seat, r);

    return p !== undefined && (p.percent !== r.percent || p.resetsAt !== r.resetsAt) && at(r) >= lo;
  });
}

/** The M4's readings to compare with, or why there are none. */
function reference(ref: AccountReading[], lo: number): AccountReading[] | string {
  // An idle M4 window can be days out of date. With earlier readings and no new answer, there is
  // nothing to compare with.
  const answered = fresh(ref, lo);

  if (answered.length === 0 && ref.some((r) => at(r) < lo)) {
    return 'no agent on the M4 has had a new answer, so there is nothing to compare with';
  }

  const usable = answered.length > 0 ? answered : ref.filter((r) => at(r) >= lo);

  if (usable.length === 0) {
    return 'no agent on the M4 to compare with';
  }

  return new Set(usable.map((r) => r.resetsAt)).size > 1
    ? "the M4's own agents disagree about the reset time"
    : usable;
}

const bySeat = (rows: AccountReading[]) => new Map(rows.map((r) => [r.seat, r]));

/** The M2's seats in the window, sorted into what the rules ask about. */
function sortSeats(ref: AccountReading[], got: AccountReading[], lo: number) {
  const now = oldestFirst(got.filter((r) => at(r) >= lo));
  const last = bySeat(now);
  const first = bySeat([...now].reverse());
  const answers = bySeat(fresh(got, lo));
  const reset = ref[0]!.resetsAt;
  const other = [...last.values()]
    .filter((r) => r.resetsAt !== reset)
    .map((r) => r.seat)
    .sort();
  // An idle window repaints its old account's reset for hours after a login is fixed. A different
  // reset counts as wrong only from a new answer, or from a seat with no reading before this window.
  const before = new Set(got.filter((r) => at(r) < lo).map((r) => r.seat));
  const answeredElsewhere = (s: string) => answers.has(s) && answers.get(s)!.resetsAt !== reset;
  const sure = other.filter((s) => answeredElsewhere(s) || !before.has(s));
  // level: the same percentage as some new M4 answer, within SLACK
  const level = [...answers.values()].filter(
    (r) => r.resetsAt === reset && ref.some((m) => Math.abs(r.percent - m.percent) <= SLACK)
  );
  /** When the other account was last seen answering: after a login fix this stays before the fix. */
  const otherAt = sure.map((s) => at((answeredElsewhere(s) ? answers : first).get(s)!));

  return { last, answers, other, sure, level, otherAt };
}

type Seats = ReturnType<typeof sortSeats>;
type Counts = Omit<Judged, 'verdict' | 'why'>;

function counts(ref: AccountReading[], s: Seats): Counts {
  const newest = s.answers.size > 0 ? newestOf(s.answers.values()) : null;

  return {
    agents: s.last.size,
    newAnswers: s.answers.size,
    samePercent: s.level.length,
    different: s.other,
    m4Percent: newestOf(ref).percent,
    newest: newest ? new Date(at(newest)).toISOString() : null,
    ...(newest ? { m2Percent: newest.percent } : {}),
  };
}

/** The last three rules, once no seat is surely on another account. */
function unlessWrong(s: Seats): Pick<Judged, 'verdict' | 'why'> {
  if (s.other.length > 0) {
    return cantTell(
      `of the agents with a reading, ${s.other.length} idle still show another reset time, with no new answer`
    );
  }

  if (s.answers.size === 0) {
    return cantTell('reset time matches, but no M2 agent has had a new answer');
  }

  if (s.level.length < s.answers.size) {
    return cantTell(
      `reset time matches, but ${s.answers.size - s.level.length} of ${s.answers.size} new answers show another percentage`
    );
  }

  return {
    verdict: 'right',
    why: `the same account as the M4: all ${s.last.size} of the agents with a reading show its weekly reset time; ${s.answers.size} had a new answer, ${s.level.length} at its percentage`,
  };
}

/** The verdict from the M4's readings and the M2's, both reaching back the lookback before `lo`. */
export function judge(ref: AccountReading[], got: AccountReading[], lo: number): Judged {
  if (!got.some((r) => at(r) >= lo)) {
    return cantTell('no agent on the M2 has reported in this window');
  }

  const usable = reference(ref, lo);

  if (typeof usable === 'string') {
    return cantTell(usable);
  }

  const seats = sortSeats(usable, got, lo);

  // Only the reset time can say "wrong": after a free reset, idle windows keep the old, higher percentage.
  if (seats.sure.length === 0) {
    return { ...counts(usable, seats), ...unlessWrong(seats) };
  }

  const otherLastAnswered = new Date(Math.max(...seats.otherAt)).toISOString();

  return {
    ...counts(usable, seats),
    verdict: 'wrong',
    why: `${seats.sure.length} of ${seats.last.size} of the agents with a reading have a different weekly reset time from the M4`,
    otherLastAnswered,
  };
}
