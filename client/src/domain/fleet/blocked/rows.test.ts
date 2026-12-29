import { describe, expect, it } from 'vitest';
import { fleetMachine, snapshot } from '@client/test/fleetFixtures.js';
import { blockedRows } from './rows.js';

/** The blocked fixture with its first blocked seat saying `reason`. */
function why(reason: string | null): string {
  const fm = fleetMachine(snapshot('roamy--blocked'));
  const seat = fm.snapshot.seats.find((s) => s.status === 'blocked')!;
  const snap = { ...fm.snapshot, seats: [{ ...seat, blockedReason: reason, activity: undefined }] };

  return blockedRows([{ ...fm, snapshot: snap }])[0]!.why;
}

describe('blockedRows', () => {
  it.each([
    ['hook_trust_gate', 'Wants you to review its hooks'],
    ['permission prompt', 'Asking for permission'],
    ['dialog owns input', 'A dialog on its screen is waiting for you'],
    ['usage limit', 'Out of usage until the limit resets'],
    ['some_new_gate', 'Some new gate'],
    [null, 'Needs input (no reason given)'],
  ])('says %j plainly', (raw, plain) => {
    expect(why(raw)).toBe(plain);
  });
});
