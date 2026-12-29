import { compareTimes } from '@appydave/shared';
import type { QueueItem } from '@appydave/shared';
import type { FleetMachine, Seat } from '@appydave/shared';
import { PIP, pipFor, seatKey, seatName, type PipKey, type TileRef } from './model.js';

/** A tile (machine + seat) by its key `machine/seat`, searched across the given machines. */
export function findTile(machines: FleetMachine[], key: string | null): TileRef | null {
  if (!key) {
    return null;
  }

  const slash = key.indexOf('/');

  if (slash < 0) {
    return null;
  }

  const machineId = key.slice(0, slash);
  const seatId = key.slice(slash + 1);
  const machine = machines.find((m) => m.machine.id === machineId);
  const seat = machine?.snapshot.seats.find((s) => s.id === seatId);

  return machine && seat ? { key, machine, seat } : null;
}

/** Every seat of every machine, as tiles. */
export function allTiles(machines: FleetMachine[]): TileRef[] {
  return machines.flatMap((machine) =>
    machine.snapshot.seats.map((seat) => ({
      key: seatKey(machine.machine.id, seat.id),
      machine,
      seat,
    }))
  );
}

/** The ids a queue row may use for a seat: its session id, its logical id, and logical@rig. */
export function seatAddresses(seat: Seat): Set<string> {
  const ids = new Set([seat.id]);

  if (seat.logicalId) {
    ids.add(seat.logicalId);
    if (seat.rig) {
      ids.add(`${seat.logicalId}@${seat.rig}`);
    }
  }

  return ids;
}

/** The queue rows to or from a seat (`mine` is its addresses), newest update first. */
export function seatQueueRows(queue: QueueItem[], mine: Set<string>): QueueItem[] {
  return queue
    .filter((q) => mine.has(q.destination ?? '') || mine.has(q.source ?? ''))
    .sort((a, b) => compareTimes(b.updatedAt, a.updatedAt));
}

/** One agent as Find agent lists it. */
export interface AgentEntry {
  /** The fleet tile key, `machine/seat`. */
  key: string;
  name: string;
  /** `name@rig` as the machine reports it. */
  address: string;
  rig: string | null;
  /** The rig's friendly name, when it has one. */
  rigTitle: string | null;
  machineId: string;
  machineLabel: string;
  pip: PipKey;
  /** The state as a glyph and a word. */
  state: string;
}

const byText = (a: string, b: string) => a.localeCompare(b);

export function entryOf({ key, machine, seat }: TileRef): AgentEntry {
  const pip = pipFor(seat, machine);
  const rig = machine.snapshot.rigs.find((r) => r.name === seat.rig);

  return {
    key,
    name: seatName(seat),
    address: seat.id,
    rig: seat.rig ?? null,
    rigTitle: rig?.displayName ?? null,
    machineId: machine.machine.id,
    machineLabel: machine.machine.label,
    pip,
    state: `${PIP[pip].glyph} ${PIP[pip].label}`,
  };
}

/** Every agent, in one order that does not depend on their state: Mac, rig, name. */
export function agentEntries(machines: FleetMachine[]): AgentEntry[] {
  return allTiles(machines)
    .map(entryOf)
    .sort(
      (a, b) =>
        byText(a.machineId, b.machineId) ||
        byText(a.rig ?? '~', b.rig ?? '~') ||
        byText(a.address, b.address)
    );
}
