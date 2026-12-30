import { describe, expect, it } from 'vitest';
import { parseNodes, parsePs } from '@collector/adapters/daemon.js';
import { readFixtureJson } from '@collector/adapters/fixtureSources.js';
import { mergeQueue, parseQueue } from './queue.js';

const KERNEL = 'roamy--api-rig-kernel-01M4B5W1CNTZHHD8SY77Y03229-nodes.json';

/** A made-up `rig queue list --full` row, `minute` minutes into the day. */
const queueRow = (id: string, minute: number, state = 'done') => ({
  qitemId: id,
  tsCreated: new Date(Date.UTC(2026, 9, 11, 0, minute)).toISOString(),
  tsUpdated: new Date(Date.UTC(2026, 9, 11, 0, minute)).toISOString(),
  sourceSession: 'a@made-up',
  destinationSession: 'b@made-up',
  state,
  body: `made-up body of ${id}`,
});

describe('the queue: every open row, and the newest of the rest', () => {
  const recent = Array.from({ length: 600 }, (_, i) => queueRow(`done-${i}`, 100 + i));
  // older than every row in the newest window, as a long-parked request is
  const open = [queueRow('old-blocked', 1, 'blocked'), queueRow('old-pending', 2, 'pending')];

  it('keeps an open row older than the newest 500, with its body, newest first', () => {
    const read = mergeQueue(recent, open);
    const ids = read.queue.map((q) => q.id);

    expect(ids).toHaveLength(502);
    expect(ids.slice(-2)).toEqual(['old-pending', 'old-blocked']);
    expect(read.bodies.get('old-blocked')).toBe('made-up body of old-blocked');
    expect(read.bodies.has('done-0')).toBe(false);
    expect(read.info).toEqual({
      // the oldest closed row kept: history is whole from here
      closedSince: queueRow('', 200).tsUpdated,
      openLeftOut: 0,
      badRows: 0,
    });
  });

  it('holds a row both reads saw once, as the later read has it', () => {
    const read = mergeQueue([queueRow('q', 5, 'pending')], [queueRow('q', 6, 'in-progress')]);

    expect(read.queue.map((q) => q.state)).toEqual(['in-progress']);
    expect(read.info.closedSince).toBeNull();
  });

  it('says the open rows were not read by themselves when that read failed', () => {
    expect(mergeQueue(recent, null).info.openLeftOut).toBeNull();
    expect(mergeQueue(recent, null).queue).toHaveLength(500);
  });

  it('drops and counts a bad row, once even when both reads saw it', () => {
    const bad = { ...queueRow('broken', 3, 'pending'), tsUpdated: 7 };
    const read = mergeQueue([queueRow('fine', 4), bad], [bad]);

    expect(read.queue.map((q) => q.id)).toEqual(['fine']);
    expect(read.info.badRows).toBe(1);
    expect(() => mergeQueue([bad], [bad])).toThrow('queue list[0]');
  });

  it('parseQueue drops a bad row alone, and throws when every row is bad', () => {
    const why: string[] = [];
    const rows = parseQueue([queueRow('fine', 4), { qitemId: 'x' }], (w) => why.push(w));

    expect(rows.map((q) => q.id)).toEqual(['fine']);
    expect(why).toEqual([expect.stringContaining('queue list[1]')]);
    expect(() => parseQueue([{ qitemId: 'x' }])).toThrow('queue list[0]');
    expect(parseQueue([])).toEqual([]);
  });

  it('one bad rig row or seat row costs only itself', () => {
    const ps = readFixtureJson('roamy--api-ps.json') as unknown[];
    const nodes = readFixtureJson(KERNEL) as unknown[];
    const why: string[] = [];

    expect(parsePs([...ps, { name: 'made-up' }], (w) => why.push(w))).toHaveLength(ps.length);
    expect(parseNodes([...nodes, {}], (w) => why.push(w))).toHaveLength(nodes.length);
    expect(why).toHaveLength(2);
  });
});
