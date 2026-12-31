import {
  ACCOUNT_READ_MAX_AGE_MS,
  ACCOUNT_WINDOW_MS,
  onHubClock,
  sampleAge,
  type AccountCheckOutput,
  type AccountReading,
  type AccountReadingsPush,
  type Liveness,
} from '@appydave/shared';
import type { FleetStore } from '@server/hub/stores/fleetStore.js';
import { judge, lookbackFrom, weekly } from './accountJudge.js';

/** `account.check`: what each Mac sent, then the verdict. A Mac that cannot be read is "can't tell". */

interface AccountSide {
  /** Undefined = this Mac has never reported to the hub. */
  liveness: Liveness | undefined;
  push: (AccountReadingsPush & { receivedAt: string }) | undefined;
}

const NOT_LIVE = { asleep: 'asleep or not reporting', never: 'not reporting to the hub' };

const NOT_READ = {
  unsupported: (name: string) =>
    `the OpenRig on the ${name} does not record usage readings (unsupported)`,
  failed: (name: string) => `reading OpenRig on the ${name} failed`,
};

/** This Mac's readings on the hub's clock, or why they cannot be used. */
function readingsOf(name: string, side: AccountSide, now: number): AccountReading[] | string {
  const { liveness, push } = side;

  if (liveness !== 'live') {
    return `the ${name} is ${NOT_LIVE[liveness ?? 'never']}`;
  }

  if (!push) {
    return `the ${name} has not sent its usage readings yet (pending: just connected, or an older collector)`;
  }

  if (push.status !== 'ok') {
    return NOT_READ[push.status](name);
  }

  if (sampleAge(push.readAt, push, now).ageMs > ACCOUNT_READ_MAX_AGE_MS) {
    return `the ${name} has not read its OpenRig for over ${ACCOUNT_READ_MAX_AGE_MS / 60_000} minutes`;
  }

  return push.rows.map((r) => ({ ...r, sampledAt: onHubClock(r.sampledAt, push) }));
}

/** The M4 is the reference, the M2 the subject. */
function accountCheck(m4: AccountSide, m2: AccountSide, now: Date): AccountCheckOutput {
  const hi = now.getTime();
  const lo = hi - ACCOUNT_WINDOW_MS;
  const checkedAt = now.toISOString();
  const ref = readingsOf('M4', m4, hi);
  const got = readingsOf('M2', m2, hi);

  if (typeof ref === 'string') {
    return { verdict: 'cant-tell', why: ref, checkedAt };
  }

  if (typeof got === 'string') {
    return { verdict: 'cant-tell', why: got, checkedAt };
  }

  const from = lookbackFrom(lo);

  return { ...judge(weekly(ref, from, hi), weekly(got, from, hi), lo), checkedAt };
}

/** The check over what the hub holds, by the two Macs' machine ids. */
export function accountCheckOn(store: FleetStore, now: Date): AccountCheckOutput {
  const side = (id: string): AccountSide => ({
    liveness: store.get(id)?.liveness,
    push: store.accountReadings.get(id),
  });

  return accountCheck(side('m4'), side('m2'), now);
}
