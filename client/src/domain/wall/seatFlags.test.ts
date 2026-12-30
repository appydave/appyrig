import { describe, expect, it } from 'vitest';
import type { FleetMachine, Seat } from '@appydave/shared';
import { fleetMachine, snapshot } from '@client/test/fleetFixtures.js';
import { seatFlags } from './model.js';

/**
 * The three flags of a Wall seat: needs is only a blocked seat, stuck is a seat OpenRig says needs
 * attention, failing is a stopped seat in a running rig or one OpenRig flags.
 */

const NOW = Date.parse('2026-10-18T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const m = fleetMachine(snapshot('roamy--blocked'));
const idle = (over: Partial<Seat>): Seat => ({
  ...m.snapshot.seats[0]!,
  status: 'idle',
  rig: null,
  lifecycleState: 'running',
  attentionReason: undefined,
  work: { pending: 0, inProgress: 0, blocked: 0 },
  agentActivityAt: ago(1000),
  ...over,
});
const stuck = (seat: Seat) => seatFlags(seat, m).stuck;

describe('stuck', () => {
  it.each([
    ['nothing said', idle({}), false],
    ['flagged by OpenRig, no reason worded', idle({ lifecycleState: 'attention_required' }), true],
    ['a reason from OpenRig', idle({ attentionReason: 'usage limit reached' }), true],
    ['working, with a reason', idle({ status: 'working', attentionReason: 'held: x' }), true],
    ['blocked on a person, with a reason', idle({ status: 'blocked', attentionReason: 'x' }), true],
    ['stopped, with a reason', idle({ status: 'stopped', attentionReason: 'x' }), true],
    ['a blocked item alone', idle({ work: { pending: 0, inProgress: 0, blocked: 1 } }), false],
    [
      'waiting work and a quiet agent alone',
      idle({ work: { pending: 1, inProgress: 0, blocked: 0 }, agentActivityAt: ago(3_600_000) }),
      false,
    ],
  ])('%s', (_name, seat, expected) => {
    expect(stuck(seat)).toBe(expected);
  });
});

describe('needs and failing', () => {
  const rig = (status: string): FleetMachine => ({
    ...m,
    snapshot: { ...m.snapshot, rigs: [{ ...m.snapshot.rigs[0]!, name: 'r', status } as never] },
  });
  const flags = (seat: Seat, fm = m) => seatFlags(seat, fm);

  it('needs is exactly a blocked seat', () => {
    expect(flags(idle({ status: 'blocked' })).needs).toBe(true);
    expect(flags(idle({ status: 'idle' })).needs).toBe(false);
    expect(flags(idle({ status: 'stopped' })).needs).toBe(false);
  });

  it('failing: stopped and flagged, or stopped in a running rig; nothing else', () => {
    const down = idle({ status: 'stopped', rig: 'r' });

    expect(flags({ ...down, lifecycleState: 'attention_required' }, rig('stopped')).failing).toBe(
      true
    );
    expect(flags(down, rig('running')).failing).toBe(true);
    expect(flags(down, rig('stopped')).failing).toBe(false);
    expect(flags({ ...down, rig: 'elsewhere' }, rig('running')).failing).toBe(false);
    expect(flags({ ...down, rig: null }, rig('running')).failing).toBe(false);
    expect(
      flags(idle({ rig: 'r', lifecycleState: 'attention_required' }), rig('running')).failing
    ).toBe(false);
  });

  it('an asleep machine flags nothing', () => {
    const asleep = { ...m, liveness: 'asleep' as const };

    expect(
      seatFlags(idle({ status: 'blocked', lifecycleState: 'attention_required' }), asleep)
    ).toEqual({
      needs: false,
      stuck: false,
      failing: false,
    });
  });
});
