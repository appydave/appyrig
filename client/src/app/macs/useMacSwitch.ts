import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FleetMachine } from '@appydave/shared';
import {
  effectiveOff,
  offFromParam,
  offToParam,
  onlyOff,
  toggleOff,
  visibleMachines,
  type MacSwitch,
} from '@client/domain/fleet/macs/macs.js';
import { readStored, readStoredJson, writeStoredJson } from '@client/lib/storage/storage.js';
import { writeParams } from '@client/shell/urlState.js';

const KEY = 'appyrig.v2.macsOff';
const PARAM = 'off';

/** The address wins on load; else what this browser remembers. null = the switch was never touched. */
function initial(): string[] | null {
  const url = new URLSearchParams(window.location.search).get(PARAM);

  if (url !== null) {
    return offFromParam(url);
  }

  if (readStored(KEY) === null) {
    return null;
  }

  const stored = readStoredJson(KEY, []);

  return Array.isArray(stored) ? stored.filter((x): x is string => typeof x === 'string') : [];
}

/**
 * The Mac switch's state. It is a filter, not a place: a change edits the address in place, and Back
 * or Forward moves between screens without undoing it. A link's `off=` is remembered only once the
 * viewer touches the switch.
 */
function useSwitch(machines: FleetMachine[]): MacSwitch {
  const [off, setOff] = useState(initial);
  const ids = machines.map((m) => m.machine.id).join(',');
  const known = useMemo(() => (ids ? ids.split(',') : []), [ids]);
  const latest = useRef(off);

  latest.current = off;

  const write = useCallback(() => {
    if (latest.current) {
      writeParams({ [PARAM]: offToParam(latest.current) }, 'replace');
    }
  }, []);

  useEffect(write, [off, write]);
  useEffect(() => {
    window.addEventListener('popstate', write);

    return () => window.removeEventListener('popstate', write);
  }, [write]);

  const change = useCallback((next: (cur: string[]) => string[]) => {
    const value = next(latest.current ?? []);

    latest.current = value;
    setOff(value);
    writeStoredJson(KEY, value);
  }, []);

  return useMemo(
    () => ({
      off: new Set(effectiveOff(off ?? [], known)),
      toggle: (id) => change((cur) => toggleOff(cur, known, id)),
      only: (id) => change((cur) => onlyOff(cur, known, id)),
      showAll: () => change((cur) => cur.filter((x) => !known.includes(x))),
      show: (show) => change((cur) => cur.filter((x) => !show.includes(x))),
    }),
    [off, known, change]
  );
}

/** The switch, and the machines it shows. */
export function useMacSwitch(all: FleetMachine[]) {
  const macs = useSwitch(all);
  const machines = useMemo(() => visibleMachines(all, macs.off), [all, macs.off]);

  return { macs, machines };
}
