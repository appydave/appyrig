import { describe, expect, it } from 'vitest';
import type { AgentEntry } from '@client/domain/fleet/seats.js';
import { findAgents } from './match.js';

const agent = (name: string, rig: string, machineId: string): AgentEntry => ({
  key: `${machineId}/${name}@${rig}`,
  name,
  address: `${name}@${rig}`,
  rig,
  rigTitle: null,
  machineId,
  machineLabel: machineId.toUpperCase(),
  pip: 'idle',
  state: '○ idle',
});

const fleet = [
  agent('old-fli-developer', 'exec', 'm4'),
  agent('fli-developer-helper', 'exec', 'm4'),
  agent('affliction-reviewer', 'qa', 'm2'),
  agent('fli-developer', 'exec', 'm4'),
  agent('writer', 'books', 'm4'),
  agent('writer', 'books', 'm2'),
];
const names = (q: string) => findAgents(fleet, q).map((e) => e.name);

describe('findAgents', () => {
  it.each(['Fli Developer', 'flideveloper', 'fli dev', 'fli-developer', 'fli-developer@exec'])(
    'puts fli-developer@exec first for %j',
    (q) => {
      expect(findAgents(fleet, q)[0]!.key).toBe('m4/fli-developer@exec');
    }
  );

  it('ranks exact, then prefix, then word start, then contains', () => {
    expect(names('fli developer')).toEqual([
      'fli-developer',
      'fli-developer-helper',
      'old-fli-developer',
    ]);
    expect(names('fli')).toEqual([
      'fli-developer',
      'fli-developer-helper',
      'old-fli-developer',
      'affliction-reviewer',
    ]);
  });

  it('matches the rig and the Mac', () => {
    expect(names('books')).toEqual(['writer', 'writer']);
    expect(findAgents(fleet, 'writer m4').map((e) => e.key)).toEqual(['m4/writer@books']);
  });

  it('keeps twins in the same order whatever order they arrive in', () => {
    const keys = (list: AgentEntry[]) => findAgents(list, 'writer').map((e) => e.key);

    expect(keys(fleet)).toEqual(['m2/writer@books', 'm4/writer@books']);
    expect(keys([...fleet].reverse())).toEqual(keys(fleet));
  });

  it('an empty box is everyone, in the order given; nonsense is nobody', () => {
    expect(findAgents(fleet, '  ')).toBe(fleet);
    expect(findAgents(fleet, 'zzz')).toEqual([]);
    expect(findAgents(fleet, '@@')).toEqual([]);
  });

  it('puts stopped agents after running ones in the same rank, never below a worse match', () => {
    const stopped = (a: AgentEntry): AgentEntry => ({ ...a, pip: 'stopped' });
    const list = [
      stopped(agent('orch-a', 'exec', 'm4')),
      agent('orch-b', 'exec', 'm4'),
      agent('old-orch', 'exec', 'm4'),
      stopped(agent('orch', 'exec', 'm4')),
    ];

    expect(findAgents(list, 'orch').map((e) => e.name)).toEqual([
      'orch',
      'orch-b',
      'orch-a',
      'old-orch',
    ]);
  });
});
