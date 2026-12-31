import { useEffect, useState } from 'react';
import type { AccountCheckOutput, CallAnswer } from '@appydave/shared';
import { callVerb } from '@client/domain/fleet/coreCall.js';
import type { FleetSocket } from '@client/domain/fleet/useFleet.js';

const REFRESH_MS = 30_000;

/** The hub's `account.check`, re-asked every REFRESH_MS. Null until the first answer or refusal. */
export function useAccountCheck(
  getSocket: () => FleetSocket
): CallAnswer<AccountCheckOutput> | null {
  const [answer, setAnswer] = useState<CallAnswer<AccountCheckOutput> | null>(null);

  useEffect(() => {
    let live = true;
    const read = () =>
      void callVerb<AccountCheckOutput>(getSocket(), 'account.check', {}).then((a) => {
        if (live) {
          setAnswer(a);
        }
      });

    read();

    const id = setInterval(read, REFRESH_MS);

    return () => {
      live = false;
      clearInterval(id);
    };
  }, [getSocket]);

  return answer;
}
