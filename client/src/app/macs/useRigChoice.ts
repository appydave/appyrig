import { isShown } from '@client/domain/fleet/macs/macs.js';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FleetMachine } from '@appydave/shared';
import { busiestRig } from '@client/domain/fleet/rigs.js';
import { listRigs } from '@client/domain/fleet/views/core/rigList.js';
import type { RigRef } from '@client/domain/fleet/views/core/types.js';
import { unfoldMac } from '@client/kit/macs/fold.js';
import { readUrlState, rigToParam, writeParams } from '@client/shell/urlState.js';

/** The chosen rig's key and whether the viewer picked it (the first default is no pick). */
function useRigKey() {
  const [rigKey, setRigKey] = useState<string | null>(() => readUrlState().rig);
  const [picked, setPicked] = useState(() => !!readUrlState().rig);
  /** Bumped on every rig pick (even a repeat), so a fleet page can re-focus the rig. */
  const [focusNonce, setFocusNonce] = useState(0);
  const chooseRig = useCallback((key: string) => {
    // a rig key is `machine:rig`
    unfoldMac(key.slice(0, key.indexOf(':')));
    setFocusNonce((n) => n + 1);
    writeParams({ rig: rigToParam(key) }, 'replace');
    setRigKey(key);
    setPicked(true);
  }, []);
  /** Back or Forward to an address: restore its rig (or none). */
  const onUrlRig = useCallback((key: string | null) => {
    setFocusNonce((n) => n + 1);
    setPicked(!!key);
    if (key) {
      setRigKey(key);
    }
  }, []);

  return { rigKey, setRigKey, picked, focusNonce, chooseRig, onUrlRig };
}

const isOn = (r: RigRef, off: ReadonlySet<string>) => isShown(off, r.machineId);

/** A default choice (never a pick) moves to a shown Mac; so does no choice at all. */
function useDefaultRig(
  { rigKey, picked, setRigKey }: ReturnType<typeof useRigKey>,
  { chosen, on }: { chosen: RigRef | null; on: RigRef[] }
) {
  const hidden = !picked && chosen !== null && !on.includes(chosen);
  const stale = rigKey === null || hidden;

  useEffect(() => {
    if (stale && on.length) {
      setRigKey(busiestRig(on)!.key);
    }
  }, [stale, on, setRigKey]);
}

function chosenRig(
  rigKey: string | null,
  all: RigRef[],
  { chosen, on }: { chosen: RigRef | null; on: RigRef[] }
): RigRef | null {
  const gone = rigKey !== null && all.length > 0 && !chosen;

  return gone ? null : (chosen ?? busiestRig(on));
}

/**
 * The chosen rig HOLDS: the busiest shown rig is chosen once and kept; it changes only on a pick (or,
 * while it is still only the default, when its Mac is switched off). A chosen rig that stops being
 * reported shows nothing in its place, and comes back if it returns.
 */
export function useRigChoice(machines: FleetMachine[], off: ReadonlySet<string>) {
  const state = useRigKey();
  const { rigKey, picked, focusNonce, chooseRig, onUrlRig } = state;
  const all = useMemo(() => listRigs(machines), [machines]);
  const on = useMemo(() => all.filter((r) => isOn(r, off)), [all, off]);
  const chosen = all.find((r) => r.key === rigKey) ?? null;

  useDefaultRig(state, { chosen, on });

  const activeRig = chosenRig(rigKey, all, { chosen, on });
  const activeKey = activeRig?.key ?? null;
  const shown = useMemo(
    () => all.filter((r) => isOn(r, off) || r.key === activeKey),
    [all, off, activeKey]
  );
  /** The picked rig while its Mac is shown: fleet screens focus or filter to it. */
  const pickedRig = picked && activeRig && isOn(activeRig, off) ? activeRig : null;

  return { all, shown, activeRig, pickedRig, focusNonce, chooseRig, onUrlRig };
}
