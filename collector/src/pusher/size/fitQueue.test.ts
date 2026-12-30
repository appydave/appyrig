import { describe, expect, it } from 'vitest';
import {
  MachineSnapshotSchema,
  QUEUE_ROWS_MAX,
  type MachineSnapshot,
  type QueueItem,
} from '@appydave/shared';
import { SNAPSHOT_CASES } from '@collector/snapshotCases.js';
import { fitLine, fitQueue } from './fitQueue.js';
import { CHANNEL_PAYLOAD_MAX, isOversize } from './payloadSize.js';

/** A made-up row; a lower `n` is newer. */
const row = (n: number, state: string): QueueItem => ({
  id: `q-${n}`,
  source: 'a@made-up',
  destination: 'b@made-up',
  state,
  priority: null,
  tags: [],
  summary: 'made-up words '.repeat(10),
  createdAt: new Date(Date.UTC(2026, 9, 11) - n * 60_000).toISOString(),
  updatedAt: new Date(Date.UTC(2026, 9, 11) - n * 60_000).toISOString(),
});

const base = await SNAPSHOT_CASES[0]![1]();

const snap = (queue: QueueItem[]): MachineSnapshot => ({
  ...base,
  queue,
  queueInfo: { closedSince: null, openLeftOut: 0, badRows: 0 },
});

const rows = (n: number, state: (i: number) => string) =>
  Array.from({ length: n }, (_, i) => row(i, state(i)));

describe('a snapshot too big to send loses queue rows, and says so', () => {
  it('leaves a snapshot that fits alone', () => {
    const small = snap(rows(10, () => 'done'));

    expect(fitQueue(small)).toBe(small);
    expect(fitLine(small, small)).toBeNull();
  });

  it('leaves the oldest closed rows out first and keeps every open one', () => {
    // every other row open, so open rows are as old as the closed ones
    const big = snap(rows(3000, (i) => (i % 10 === 0 ? 'blocked' : 'done')));
    const out = fitQueue(big);

    expect(isOversize(big)).toBe(true);
    expect(isOversize(out)).toBe(false);
    expect(out.queue.filter((q) => q.state === 'blocked')).toHaveLength(300);
    expect(out.queueInfo!.openLeftOut).toBe(0);

    const closed = out.queue.filter((q) => q.state === 'done');

    expect(closed[0]!.id).toBe('q-1');
    expect(out.queueInfo!.closedSince).toBe(closed.at(-1)!.updatedAt);
    expect(MachineSnapshotSchema.safeParse(out).success).toBe(true);
    expect(fitLine(big, out)).toContain(`${3000 - out.queue.length} queue rows left out`);
  });

  it('counts the open rows it has to leave out, oldest first', () => {
    const big = snap(rows(3000, () => 'pending'));
    const out = fitQueue(big);

    expect(Buffer.byteLength(JSON.stringify(out))).toBeLessThanOrEqual(CHANNEL_PAYLOAD_MAX);
    expect(out.queue[0]!.id).toBe('q-0');
    expect(out.queueInfo!.openLeftOut).toBe(3000 - out.queue.length);
  });

  it('keeps within the row count the hub accepts', () => {
    const many = snap(rows(QUEUE_ROWS_MAX + 5, () => 'done'));

    expect(fitQueue(many, 100 * CHANNEL_PAYLOAD_MAX).queue).toHaveLength(QUEUE_ROWS_MAX);
  });

  it('cannot help a snapshot that is too big without any queue, and leaves it alone', () => {
    const big = snap(rows(5, () => 'done'));

    expect(fitQueue(big, 10)).toBe(big);
  });
});
