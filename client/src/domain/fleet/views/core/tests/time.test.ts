import { describe, expect, it } from 'vitest';
import {
  ago,
  agoBetween,
  agoRounded,
  resetsIn,
  STALE_MS,
} from '@client/domain/fleet/views/core/time.js';

describe('ago (compact, floors)', () => {
  it.each([
    [-500, '0s'],
    [59_000, '59s'],
    [61_000, '1m'],
    [3 * 3600_000, '3h'],
    [47 * 3600_000, '47h'],
    [48 * 3600_000, '2d'],
    [72 * 3600_000, '3d'],
  ])('%i ms → %s', (ms, want) => expect(ago(ms)).toBe(want));
});

describe('agoRounded (rounds, minutes from 90 s, hours from 90 min)', () => {
  it.each([
    [0, '0s'],
    [89_000, '89s'],
    [89_400, '89s'],
    [90_000, '2 min'],
    [46_000, '46s'],
    [5 * 60_000, '5 min'],
    [89 * 60_000, '89 min'],
    [90 * 60_000, '2 h'],
    [5 * 3600_000, '5 h'],
    [60 * 3600_000, '60 h'],
    [-5_000, '-5s'],
  ])('%i ms → %s', (ms, want) => expect(agoRounded(ms)).toBe(want));

  it('can put a space before the seconds unit (the schema "read" line)', () => {
    expect(agoRounded(12_000, ' s')).toBe('12 s');
    expect(agoRounded(12 * 60_000, ' s')).toBe('12 min');
  });
});

describe('agoBetween (minutes, hours up to 48 h, then days; never negative)', () => {
  const now = 1_000_000_000_000;

  it.each([
    [0, '0 min'],
    [-60_000, '0 min'],
    [59 * 60_000, '59 min'],
    [60 * 60_000, '1 h'],
    [4 * 3600_000, '4 h'],
    [47 * 3600_000, '47 h'],
    [48 * 3600_000, '2 d'],
    [5 * 24 * 3600_000, '5 d'],
  ])('%i ms before now → %s', (age, want) => expect(agoBetween(now, now - age)).toBe(want));
});

describe('constants', () => {
  it('STALE_MS is two hours', () => expect(STALE_MS).toBe(2 * 3600_000));
  it('resetsIn still reads in days/hours/minutes', () => {
    const now = Date.parse('2026-01-01T00:00:00Z');

    expect(resetsIn('2026-01-01T02:10:00Z', now)).toBe('in 2h 10m');
    expect(resetsIn('2025-12-31T23:00:00Z', now)).toBe('now');
  });
});
