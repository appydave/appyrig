import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_READ_BACK_MS,
  ACCOUNT_READ_MAX_AGE_MS,
  ACCOUNT_WINDOW_MS,
  compactReadings,
  type AccountReading,
} from '@appydave/shared';
import { judge, lookbackFrom, weekly, type Judged } from './accountJudge.js';

/** The verdict on compacted rows is the verdict on every row, for any check time a read is judged at. */

const MIN = 60_000;
const READ_AT = Date.parse('2026-12-31T12:00:00Z');
const SINCE = READ_AT - ACCOUNT_READ_BACK_MS;
/** The last one passes between the read and the judging; the one before it passed before the read. */
const RESETS = [
  '2027-01-04T20:00:00Z',
  '2027-01-06T00:00:00Z',
  '2026-12-31T11:00:00Z',
  '2026-12-31T12:10:00Z',
];
const iso = (ms: number) => new Date(ms).toISOString();

/** Seeded (mulberry32), so a failing case can be run again. */
function random(seed: number) {
  let a = seed;

  return () => {
    a = (a + 0x6d2b79f5) | 0;

    let t = Math.imul(a ^ (a >>> 15), 1 | a);

    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;

    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/**
 * One seat's readings from `SINCE` on: irregular and sometimes sparse gaps, silences of over 6 h,
 * long unchanged runs, and now and then a change.
 */
function seatRows(rnd: () => number, seat: string): AccountReading[] {
  const int = (n: number) => Math.floor(rnd() * n);
  const widest = rnd() < 0.5 ? 12 : 90;
  const changes = rnd() < 0.4 ? 0 : 0.2;
  const gap = () => (rnd() < 0.03 ? 360 + int(150) : 1 + int(widest)) * MIN;
  let value = started(rnd);
  const rows: AccountReading[] = [];

  for (let t = SINCE + int(rnd() < 0.7 ? 30 : 540) * MIN; t <= READ_AT; t += gap()) {
    rows.push({ seat, ...value, sampledAt: iso(t) });

    if (rnd() < changes) {
      value = changed(rnd, value.resetsAt);
    }
  }

  return rows;
}

/** Mostly the first reset. */
function started(rnd: () => number) {
  const int = (n: number) => Math.floor(rnd() * n);

  return { resetsAt: RESETS[rnd() < 0.7 ? 0 : 1 + int(3)]!, percent: 36 + int(4) };
}

/** A new percentage, and now and then another reset. */
function changed(rnd: () => number, resetsAt: string) {
  const int = (n: number) => Math.floor(rnd() * n);
  const percent = 36 + int(6);

  return { percent, resetsAt: rnd() < 0.15 ? RESETS[int(4)]! : resetsAt };
}

const mac = (rnd: () => number, name: string) =>
  Array.from({ length: 1 + Math.floor(rnd() * 3) }, (_, i) => seatRows(rnd, `${name}-${i}`)).flat();

function judgedAt(ref: AccountReading[], got: AccountReading[], hi: number): Judged {
  const lo = hi - ACCOUNT_WINDOW_MS;
  const from = lookbackFrom(lo);

  return judge(weekly(ref, from, hi), weekly(got, from, hi), lo);
}

/** A reading `mins` after the read's start, on the first reset. */
const row = (seat: string, percent: number, mins: number): AccountReading => ({
  seat,
  resetsAt: RESETS[0]!,
  percent,
  sampledAt: iso(SINCE + mins * MIN),
});
const away = (r: AccountReading): AccountReading => ({ ...r, resetsAt: RESETS[1]! });

describe('compacting the usage readings', () => {
  it('judges the same as every row, after every delay from 0 to 20 minutes', () => {
    const seen = new Set<string>();
    const delays = ACCOUNT_READ_MAX_AGE_MS / MIN;

    for (let seed = 1; seed <= 1_500; seed++) {
      const rnd = random(seed);
      const ref = mac(rnd, 'ref');
      const got = mac(rnd, 'seat');
      const small = [compactReadings(ref, SINCE), compactReadings(got, SINCE)] as const;

      for (let delay = 0; delay <= delays; delay++) {
        const full = judgedAt(ref, got, READ_AT + delay * MIN);
        const compact = judgedAt(...small, READ_AT + delay * MIN);

        seen.add(full.verdict);
        // the whole answer, `verdict` and `otherLastAnswered` included
        expect(compact, `seed ${seed}, ${delay} min`).toEqual(full);
      }
    }

    expect([...seen].sort()).toEqual(['cant-tell', 'right', 'wrong']);
  });

  it('keeps the first sparse reading after the oldest 25 minutes', () => {
    const idle = [1, 40, 400, 540].map((mins) => away(row('idle', 69, mins)));
    const fine = [row('x', 36, 480), row('x', 37, 510)];
    const ref = [row('a', 36, 480), row('a', 37, 510)];
    const got = [...idle, ...fine];
    const small = compactReadings(got, SINCE);

    expect(small.map((r) => r.sampledAt)).toContain(idle[1]!.sampledAt);

    const full = judgedAt(ref, got, READ_AT + 10 * MIN);

    expect(full.verdict).toBe('cant-tell');
    expect(judgedAt(ref, small, READ_AT + 10 * MIN)).toEqual(full);
  });

  it('keeps an idle seat older than the window from reading as another account', () => {
    const ref = [row('a', 36, 485), row('a', 37, 515)];
    const idle = Array.from({ length: 54 }, (_, i) => away(row('idle', 69, i * 10)));
    const got = [...idle, row('x', 36, 485), row('x', 37, 515)];
    const hi = READ_AT + 10 * MIN;
    const full = judgedAt(ref, got, hi);

    expect(full.verdict).toBe('cant-tell');
    expect(judgedAt(ref, compactReadings(got, SINCE), hi)).toEqual(full);
  });

  it('keeps a reading in the oldest zone when the next one is hours later', () => {
    const idle = [1, 10, 400, 540].map((mins) => away(row('idle', 69, mins)));
    const fine = [row('x', 36, 480), row('x', 37, 510)];
    const ref = [row('a', 36, 480), row('a', 37, 510)];
    const got = [...idle, ...fine];
    const full = judgedAt(ref, got, READ_AT);

    expect(full.verdict).toBe('cant-tell');
    expect(judgedAt(ref, compactReadings(got, SINCE), READ_AT)).toEqual(full);
  });

  it('drops the repeats', () => {
    const rows = Array.from({ length: 300 }, (_, i) => ({
      seat: 'a',
      resetsAt: RESETS[0]!,
      percent: 1,
      sampledAt: iso(READ_AT - (300 - i) * MIN),
    }));

    expect(compactReadings(rows, SINCE)).toHaveLength(2);
  });
});
