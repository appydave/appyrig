/**
 * The Mac switch: which Macs the fleet screens show. What is kept is the Macs switched OFF, so a Mac
 * the browser has never seen shows as on.
 */
export interface MacSwitch {
  /** The reported Macs that are off now. Never all of them. */
  off: ReadonlySet<string>;
  toggle: (id: string) => void;
  /** Only this Mac on. */
  only: (id: string) => void;
  showAll: () => void;
  /** Turn these Macs back on. */
  show: (ids: string[]) => void;
}

/** The address's word for "every Mac on", so a link can say it. */
const NONE = 'none';

export const offToParam = (off: readonly string[]): string => (off.length ? off.join(',') : NONE);

export const offFromParam = (p: string): string[] =>
  p === NONE ? [] : [...new Set(p.split(',').filter(Boolean))];

/** What is off among the Macs reported. If that would be all of them, none is off. */
export function effectiveOff(off: readonly string[], known: readonly string[]): string[] {
  const hit = known.filter((id) => off.includes(id));

  return hit.length === known.length ? [] : hit;
}

/** `id` flipped; unchanged when it is the last Mac still on. */
export function toggleOff(off: readonly string[], known: readonly string[], id: string): string[] {
  const now = effectiveOff(off, known);
  // a remembered Mac that is not reporting keeps its place
  const away = off.filter((x) => !known.includes(x));

  if (now.includes(id)) {
    return [...away, ...now.filter((x) => x !== id)];
  }

  const next = [...now, id];

  return next.length === known.length ? [...off] : [...away, ...next];
}

export function onlyOff(off: readonly string[], known: readonly string[], id: string): string[] {
  return [...off.filter((x) => !known.includes(x)), ...known.filter((x) => x !== id)];
}

export function visibleMachines<T extends { machine: { id: string } }>(
  machines: T[],
  off: ReadonlySet<string>
): T[] {
  return off.size ? machines.filter((m) => !off.has(m.machine.id)) : machines;
}

/** Whether this Mac is switched on. */
export const isShown = (off: ReadonlySet<string>, id: string) => !off.has(id);

/** How many of `items` sit on a switched-off Mac, and which Macs to turn on to see them. */
export function onHiddenMacs(
  items: readonly { machineId: string }[],
  off: ReadonlySet<string>
): { count: number; ids: string[] } {
  const hidden = items.filter((i) => off.has(i.machineId));

  return { count: hidden.length, ids: [...new Set(hidden.map((i) => i.machineId))] };
}

/** The same filter for rows the hub labels by machine id. */
export function onShown<T extends { machine: string }>(rows: T[], off: ReadonlySet<string>): T[] {
  return off.size ? rows.filter((r) => !off.has(r.machine)) : rows;
}
