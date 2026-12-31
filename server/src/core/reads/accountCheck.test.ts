import { describe, expect, it } from 'vitest';
import type { AccountReading } from '@appydave/shared';
import { OCT_M2, OCT_M4 } from '@server/test/octoberReadings.js';
import { judge, weekly } from './accountJudge.js';

/** The 15 cases of the Python check this was ported from, by the same names. */

const T = Date.parse('2026-12-31T00:00:00Z');
const HOUR = 3_600_000;
const LO = T;
const HI = T + 3 * HOUR;
const R = '2027-01-04T20:00:00Z';
const X = '2027-01-06T00:00:00Z';
const at = (mins: number) => new Date(T + mins * 60_000).toISOString();
const r = (seat: string, percent: number, mins: number): AccountReading => ({
  seat,
  resetsAt: R,
  percent,
  sampledAt: at(mins),
});
/** The same, with another weekly reset. */
const other = (seat: string, percent: number, mins: number): AccountReading => ({
  ...r(seat, percent, mins),
  resetsAt: X,
});
const M4 = [r('a', 36, 5), r('a', 37, 60)];
const verdict = (ref: AccountReading[], got: AccountReading[]) => judge(ref, got, LO).verdict;
const level = [r('x', 36, 1), r('x', 37, 50)];

describe('judging the M2 against the M4', () => {
  it('same', () => expect(verdict(M4, level)).toBe('right'));

  it('other reset', () => expect(verdict(M4, [...level, other('y', 12, 9)])).toBe('wrong'));

  it('idle only', () => expect(verdict(M4, [r('x', 37, 1), r('x', 37, 50)])).toBe('cant-tell'));

  it('old high percentage is not wrong', () =>
    expect(verdict(M4, [r('x', 99, 1), r('y', 36, 1), r('y', 37, 9)])).toBe('right'));

  it('same reset, other percentage', () =>
    expect(verdict(M4, [r('x', 80, 1), r('x', 81, 50)])).toBe('cant-tell'));

  it('no M2', () => expect(verdict(M4, [])).toBe('cant-tell'));

  it('no M4', () => expect(verdict([], [r('x', 1, 1)])).toBe('cant-tell'));

  it('M4 disagrees', () =>
    expect(verdict([r('a', 1, 1), other('b', 2, 2)], [r('x', 1, 1)])).toBe('cant-tell'));

  it('change before the window does not count', () =>
    expect(verdict(M4, [r('x', 36, -90), r('x', 37, -60), r('x', 37, 9)])).toBe('cant-tell'));

  it('October: the other account', () => {
    const lo = Date.parse('2026-10-11T07:00:00Z');
    const hi = Date.parse('2026-10-11T14:00:00Z');
    const read = (rows: typeof OCT_M4) =>
      weekly(
        rows.map((o) => ({
          seat: o.seatSession,
          resetsAt: o.resetsAt,
          percent: o.windowUsedPercent,
          sampledAt: o.sampledAt,
        })),
        lo,
        hi
      );
    const out = judge(read(OCT_M4), read(OCT_M2), lo);

    expect(out.verdict).toBe('wrong');
    expect(out.different).toHaveLength(11);
    expect(out.agents).toBe(11);
  });

  it('login fixed with an idle window is not wrong', () =>
    expect(verdict(M4, [...level, other('idle', 69, -200), other('idle', 69, 100)])).not.toBe(
      'wrong'
    ));

  it('week rollover is not wrong', () => {
    const old = '2026-12-31T01:00:00Z';
    const next = '2027-01-07T01:00:00Z';
    const read = (rows: AccountReading[]) => weekly(rows, LO - 6 * HOUR, HI);
    const on = (resetsAt: string, row: AccountReading) => ({ ...row, resetsAt });
    const ref = read([on(old, r('a', 65, 5)), on(next, r('a', 2, 65)), on(next, r('a', 3, 120))]);
    const got = read([on(old, r('x', 90, 30)), on(old, r('x', 91, 50))]);

    expect(verdict(ref, got)).not.toBe('wrong');
  });

  it('one level agent among five is not right', () => {
    const others = [0, 1, 2, 3, 4].flatMap((i) => [r(`w${i}`, 80, 1), r(`w${i}`, 81, 50)]);

    expect(verdict(M4, [r('ok', 36, 1), r('ok', 37, 50), ...others])).not.toBe('right');
  });

  it('a stale M4 is not the reference', () =>
    expect(verdict([other('a', 50, -90), other('a', 50, 90)], level)).toBe('cant-tell'));

  it('wrong says when the other account last answered', () => {
    const out = judge(
      M4,
      [
        other('i', 68, -30),
        other('i', 69, 20),
        other('i', 69, 175),
        r('x', 36, 100),
        r('x', 37, 170),
      ],
      LO
    );

    expect(out.verdict).toBe('wrong');
    expect(out.otherLastAnswered).toBe(at(20));
  });
});
