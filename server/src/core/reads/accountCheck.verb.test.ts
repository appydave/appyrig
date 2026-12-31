import { describe, expect, it } from 'vitest';
import {
  AccountCheckOutputSchema,
  AccountReadingsPushSchema,
  type AccountCheckOutput,
  type AccountReadingsPush,
} from '@appydave/shared';
import { createCore } from '@server/core/core.js';
import { FleetStore } from '@server/hub/stores/fleetStore.js';
import { loadSnapshot, manualClock } from '@server/test/hubHarness.js';

/** account.check over the hub's store: a Mac that cannot be read is "can't tell", with the reason. */

type Status = AccountReadingsPush['status'];

const MIN = 60_000;

interface Given {
  m4?: Status | 'silent';
  m2?: Status | 'silent';
  /** Minutes between the pushes and the check. */
  after?: number;
  /** Minutes the Macs' clocks are ahead of the hub's. */
  skew?: number;
}

function check({ after = 0, skew = 0, ...macs }: Given = {}) {
  const clock = manualClock();
  const store = new FleetStore({ now: clock.now });
  const start = clock.now().getTime();
  const iso = (mins: number) => new Date(start + (mins + skew) * MIN).toISOString();

  for (const id of ['m4', 'm2'] as const) {
    const status = macs[id] ?? 'ok';
    const snapshot = loadSnapshot('m2');

    store.put({ ...snapshot, machine: { ...snapshot.machine, id } });

    if (status !== 'silent') {
      const reading = (percent: number, mins: number) => ({
        seat: `made-up-${id}`,
        resetsAt: new Date(start + 3 * 24 * 60 * MIN).toISOString(),
        percent,
        sampledAt: iso(mins),
      });

      store.accountReadings.put({
        ...AccountReadingsPushSchema.parse({
          machineId: id,
          collectedAt: iso(0),
          readAt: iso(0),
          status,
          rows: status === 'ok' ? [reading(36, -90), reading(37, -5)] : [],
        }),
        receivedAt: new Date(start).toISOString(),
      });
    }
  }

  clock.advance(after * MIN);
  store.sweep();

  const core = createCore({
    store,
    identity: { name: 'a', title: 'A', version: '1' },
    now: clock.now,
  });
  const answer = core.call('agent:test', 'account.check', {});

  if (!answer.ok) {
    throw new Error(`account.check refused: ${answer.error.message}`);
  }

  return AccountCheckOutputSchema.parse(answer.value) as AccountCheckOutput;
}

describe('Feature: the account check', () => {
  it('Scenario: given both Macs answering on one account, then it is right', () => {
    expect(check()).toMatchObject({ verdict: 'right', agents: 1, newAnswers: 1 });
  });

  it.each([
    ['pending', { m2: 'silent' }, 'the M2 has not sent'],
    ['unsupported', { m4: 'unsupported' }, 'the OpenRig on the M4 does not record'],
    ['failed', { m2: 'failed' }, 'reading OpenRig on the M2 failed'],
    ['asleep', { after: 2 }, 'the M4 is asleep'],
  ] as const)('Scenario: given a Mac that is %s, then it can’t tell', (_name, given, why) => {
    const out = check(given);

    expect(out.verdict).toBe('cant-tell');
    expect(out.why).toContain(why);
    expect(out.otherLastAnswered).toBeUndefined();
  });

  it('Scenario: given clocks 15 minutes ahead, then the readings are moved onto the hub’s clock', () => {
    expect(check({ skew: 15 }).verdict).toBe('right');
  });
});
