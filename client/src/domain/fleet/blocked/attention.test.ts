import { describe, expect, it } from 'vitest';
import type { Seat } from '@appydave/shared';
import { fleetMachine, snapshot } from '@client/test/fleetFixtures.js';
import { attentionOf } from '@client/domain/fleet/blocked/attention.js';
import { contextAge } from '@client/domain/fleet/model.js';

const NOW = Date.parse('2026-10-18T12:00:00.000Z');
const base = fleetMachine(snapshot('m2')).snapshot.seats[0]!;
const seat = (over: Partial<Seat>): Seat => ({
  ...base,
  lifecycleState: 'running',
  attentionReason: undefined,
  contextFresh: undefined,
  contextSampledAt: undefined,
  ...over,
});

describe('attentionOf', () => {
  it('gives OpenRig’s reason, the lifecycle flag from an older collector, or nothing', () => {
    expect(attentionOf(seat({ attentionReason: 'usage limit reached' }))).toBe(
      'usage limit reached'
    );
    expect(attentionOf(seat({ lifecycleState: 'attention_required' }))).toBe('flagged by OpenRig');
    expect(attentionOf(seat({}))).toBeNull();
  });
});

describe('contextAge', () => {
  it('ages a stale reading only', () => {
    const sampled = '2026-10-18T09:00:00.000Z';

    expect(contextAge(seat({ contextFresh: false, contextSampledAt: sampled }), NOW)).toBe(
      '3h old'
    );
    expect(contextAge(seat({ contextFresh: false }), NOW)).toBe('stale');
    expect(contextAge(seat({ contextFresh: true, contextSampledAt: sampled }), NOW)).toBeNull();
    expect(contextAge(seat({}), NOW)).toBeNull();
    expect(contextAge(undefined, NOW)).toBeNull();
  });
});
