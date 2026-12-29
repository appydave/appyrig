import type { FleetMachine } from '@appydave/shared';
import { useEffect, useMemo, useState } from 'react';
import { rigQueue } from '@client/domain/fleet/views/core/queue.js';
import { isLiveStatus } from '@client/domain/fleet/views/core/rigState.js';
import type { FleetSocket } from '@client/domain/fleet/useFleet.js';
import type { GatesByRig } from '@client/domain/needs-you/model.js';
import { readRigWaiting } from './rigReads.js';

const GATES_REFRESH_MS = 60_000;

interface GatesState {
  byRig: GatesByRig;
  /** Running rigs whose gates could not be read (refused or timed out): "unread", not "none". */
  unread: number;
  /** True once the first read has finished. */
  loaded: boolean;
}

/** The running rigs on live machines, each with its newest queue activity. */
function liveRigs(machines: FleetMachine[]) {
  return machines
    .filter((m) => m.liveness !== 'asleep')
    .flatMap((m) =>
      m.snapshot.rigs
        .filter((r) => isLiveStatus(r.status))
        .map((r) => ({
          machine: m.machine.id,
          rig: r.name,
          at: rigQueue(m, r.name).reduce((a, q) => (q.updatedAt > a ? q.updatedAt : a), ''),
        }))
    );
}

/** A number that goes up every `ms`. */
function useTick(ms: number): number {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), ms);

    return () => clearInterval(id);
  }, [ms]);

  return tick;
}

async function readGates(socket: FleetSocket, targets: ReturnType<typeof liveRigs>) {
  const rows = await Promise.all(
    targets.map((t) =>
      readRigWaiting(socket, { machine: t.machine, rig: t.rig }).then((a) => ({
        key: `${t.machine}:${t.rig}`,
        gates: a.ok ? a.value.gates : null,
      }))
    )
  );

  return {
    byRig: Object.fromEntries(rows.filter((r) => r.gates).map((r) => [r.key, r.gates!])),
    unread: rows.filter((r) => !r.gates).length,
    loaded: true,
  };
}

/**
 * Gates per rig, read through the read-only rig.waiting verb for every live (running or partly running) rig on a live
 * machine. Re-asked every GATES_REFRESH_MS and whenever queue activity on a rig changes (its
 * newest updatedAt is part of the signature), so a gate answered or raised shows up. `machines` says
 * whose rigs are asked.
 */
export function useGates(machines: FleetMachine[], getSocket: () => FleetSocket): GatesState {
  const [state, setState] = useState<GatesState>({ byRig: {}, unread: 0, loaded: false });
  const tick = useTick(GATES_REFRESH_MS);
  const targets = useMemo(() => liveRigs(machines), [machines]);
  const sig = targets.map((t) => `${t.machine}:${t.rig}@${t.at}`).join('|');

  useEffect(() => {
    let live = true;

    void readGates(getSocket(), targets).then((next) => {
      if (live) {
        setState(next);
      }
    });

    return () => {
      live = false;
    };
    // `sig` stands for `targets` (a new snapshot with the same rigs and activity asks nothing).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, tick, getSocket]);

  return state;
}
