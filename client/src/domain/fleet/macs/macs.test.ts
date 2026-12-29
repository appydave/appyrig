import { describe, expect, it } from 'vitest';
import {
  effectiveOff,
  offFromParam,
  offToParam,
  onHiddenMacs,
  onlyOff,
  toggleOff,
  visibleMachines,
} from './macs.js';

const known = ['m2', 'm4', 'roamy'];

describe('the Mac switch', () => {
  it('turns Macs off and on', () => {
    const off = toggleOff(toggleOff([], known, 'm2'), known, 'roamy');

    expect(off).toEqual(['m2', 'roamy']);
    expect(toggleOff(off, known, 'm2')).toEqual(['roamy']);
  });

  it('never leaves no Mac on', () => {
    expect(toggleOff(['m2', 'roamy'], known, 'm4')).toEqual(['m2', 'roamy']);
    expect(effectiveOff(known, known)).toEqual([]);
  });

  it('shows a Mac it has never seen, and keeps an absent one off', () => {
    expect(effectiveOff(['m2'], [...known, 'jan'])).toEqual(['m2']);
    expect(toggleOff(['jan'], known, 'm2')).toEqual(['jan', 'm2']);
    expect(effectiveOff(['jan', 'm2'], [...known, 'jan'])).toEqual(['m2', 'jan']);
  });

  it('shows only one Mac', () => {
    expect(onlyOff(['jan'], known, 'm4')).toEqual(['jan', 'm2', 'roamy']);
  });

  it('round-trips through the address', () => {
    expect(offFromParam(offToParam(['m2', 'roamy']))).toEqual(['m2', 'roamy']);
    expect(offFromParam(offToParam([]))).toEqual([]);
  });

  it('filters machines, keeping the same list when nothing is off', () => {
    const machines = known.map((id) => ({ machine: { id } }));

    expect(visibleMachines(machines, new Set())).toBe(machines);
    expect(visibleMachines(machines, new Set(['m2'])).map((m) => m.machine.id)).toEqual([
      'm4',
      'roamy',
    ]);
  });

  it('counts what sits on hidden Macs', () => {
    const items = [{ machineId: 'm2' }, { machineId: 'm2' }, { machineId: 'm4' }];

    expect(onHiddenMacs(items, new Set(['m2', 'roamy']))).toEqual({ count: 2, ids: ['m2'] });
  });
});
