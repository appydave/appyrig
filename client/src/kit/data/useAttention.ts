import { useEffect, useState } from 'react';
import type { AttentionListOutput } from '@appydave/shared';
import { callVerb } from '@client/domain/fleet/coreCall.js';
import type { FleetSocket } from '@client/domain/fleet/useFleet.js';

const REFRESH_MS = 10_000;

/**
 * OpenRig's needs-you list from the hub (`attention.list`), re-asked every REFRESH_MS while `wanted`.
 * Null until the first answer, and while the hub refuses it (an older hub).
 */
export function useAttention(
  getSocket: () => FleetSocket,
  wanted: boolean
): AttentionListOutput | null {
  const [list, setList] = useState<AttentionListOutput | null>(null);

  useEffect(() => {
    if (!wanted) {
      return;
    }

    let live = true;
    const read = () =>
      void callVerb<AttentionListOutput>(getSocket(), 'attention.list', {}).then((a) => {
        if (live) {
          setList(a.ok ? a.value : null);
        }
      });

    read();

    const id = setInterval(read, REFRESH_MS);

    return () => {
      live = false;
      clearInterval(id);
    };
  }, [getSocket, wanted]);

  return list;
}
