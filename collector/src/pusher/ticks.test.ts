import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOW, SNAPSHOT_CASES } from '@collector/snapshotCases.js';
import type { AckResult } from './emitAcked.js';
import type { HubCaps } from './caps/hubCaps.js';
import type { MachineSnapshot } from '@appydave/shared';
import { loop, pushSnapshot, type LoopDeps, type SnapshotJob } from './ticks.js';

/** G04 · the pusher's loop: runs a step while connected, logs a throw, and never re-arms once stopped. */

const EVERY = 100;
const notes: string[] = [];
let stopped = false;
let connected = true;
const deps: LoopDeps = {
  isStopped: () => stopped,
  connected: () => connected,
  note: (line) => notes.push(line),
};

beforeEach(() => {
  vi.useFakeTimers();
  notes.length = 0;
  stopped = false;
  connected = true;
});
afterEach(() => vi.useRealTimers());

describe('Feature: a pusher loop', () => {
  it('Scenario: given a stopped pusher, when a tick fires, then the step does not run and nothing is armed', async () => {
    const step = vi.fn(async () => {});

    stopped = true;
    loop({ name: 'tick', step: step, everyMs: EVERY, deps }).now();
    await vi.advanceTimersByTimeAsync(EVERY * 3);

    expect(step).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('Scenario: given a pusher that stops during a step, then the next tick is not armed', async () => {
    const l = loop({ name: 'tick', step: async () => void (stopped = true), everyMs: EVERY, deps });

    l.now();
    await vi.advanceTimersByTimeAsync(0);

    expect(vi.getTimerCount()).toBe(0);
  });

  it('Scenario: given a disconnected pusher, then the step is skipped but the loop keeps ticking', async () => {
    const step = vi.fn(async () => {});

    connected = false;
    loop({ name: 'tick', step: step, everyMs: EVERY, deps }).now();
    await vi.advanceTimersByTimeAsync(EVERY * 2);
    expect(step).not.toHaveBeenCalled();

    connected = true;
    await vi.advanceTimersByTimeAsync(EVERY);
    expect(step).toHaveBeenCalledTimes(1);
  });

  it('Scenario: given a step that throws, then it is noted by name and the loop keeps going', async () => {
    const step = vi.fn(async () => {
      throw new Error('boom');
    });

    loop({ name: 'history tick', step: step, everyMs: EVERY, deps }).now();
    await vi.advanceTimersByTimeAsync(EVERY * 2);

    expect(step).toHaveBeenCalledTimes(3);
    expect(notes).toEqual(Array(3).fill('history tick failed: boom'));
  });

  it('Scenario: given stop(), then the armed timer is cleared', () => {
    const l = loop({ name: 'tick', step: async () => {}, everyMs: EVERY, deps });

    l.after(EVERY);
    expect(vi.getTimerCount()).toBe(1);
    l.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});

/** #27: a build takes seconds; the connection can drop (or the pusher stop) meanwhile, as side channels already check. */
describe('Feature: a snapshot push re-checks the connection after its build', () => {
  const snapshotJob = (dropDuringBuild: boolean) => {
    const push = vi.fn(async (): Promise<AckResult> => ({
      ok: true,
      receivedAt: NOW.toISOString(),
    }));
    const caps: HubCaps = {
      current: () => new Set(),
      offers: () => true,
      learn: () => undefined,
      refuseV2: () => undefined,
      reset: () => undefined,
      waitForFirst: async () => undefined,
    };
    const job: SnapshotJob = {
      caps,
      build: async () => {
        connected = !dropDuringBuild; // the hub may go away while the snapshot is being built

        const [, make] = SNAPSHOT_CASES[0]!;

        return make();
      },
      push,
      note: (line) => notes.push(line),
      log: () => undefined,
      intervalMs: EVERY,
      ackTimeoutMs: EVERY,
    };

    return { job, push };
  };

  it('Scenario: given the hub drops during the build, then the snapshot is not sent', async () => {
    const { job, push } = snapshotJob(true);

    await pushSnapshot(job, deps);
    expect(push).not.toHaveBeenCalled();
  });

  it('Scenario: given the pusher stopped during the caps wait, then nothing is built', async () => {
    stopped = true;

    const { job, push } = snapshotJob(true);

    await pushSnapshot(job, deps);
    expect([push.mock.calls.length, connected]).toEqual([0, true]); // build never ran
  });

  it('Scenario: given the connection holds, then the snapshot is sent', async () => {
    const { job, push } = snapshotJob(false);

    await pushSnapshot(job, deps);
    expect(push).toHaveBeenCalledTimes(1);
  });
});

describe('Feature: a queue longer than 500 goes only to a hub that takes it', () => {
  const pushed = async (caps: string[]) => {
    const base = await SNAPSHOT_CASES[0]![1]();
    const sent: MachineSnapshot[] = [];
    const job: SnapshotJob = {
      caps: {
        current: () => new Set(caps),
        offers: (c) => caps.includes(c),
        learn: () => {},
        refuseV2: () => {},
        reset: () => {},
        waitForFirst: async () => {},
      },
      build: async () => ({
        ...base,
        queue: Array.from({ length: 600 }, (_, i) => ({ ...base.queue[0]!, id: `q-${i}` })),
        seats: [{ ...base.seats[0]!, nodeId: 'node-made-up', attentionReason: 'held: made up' }],
        queueInfo: { closedSince: null, openLeftOut: 0, badRows: 0, readCut: true },
      }),
      push: async (s) => {
        sent.push(s);

        return { ok: true, receivedAt: NOW.toISOString() };
      },
      note: () => {},
      log: () => {},
      intervalMs: 3000,
      ackTimeoutMs: 1000,
    };

    await pushSnapshot(job, { isStopped: () => false, connected: () => true, note: () => {} });

    return sent[0]!;
  };

  it('Scenario: an older hub gets 500 rows and no queueInfo', async () => {
    const got = await pushed([]);

    expect(got.queue).toHaveLength(500);
    expect(got.queueInfo).toBeUndefined();
  });

  it('Scenario: a hub with queue-open gets every row', async () => {
    const got = await pushed(['queue-open']);

    expect(got.queue).toHaveLength(600);
    expect(got.queueInfo).toBeDefined();
  });

  it('Scenario: seat reasons and a cut read go only to a hub with state-reasons', async () => {
    const old = await pushed(['queue-open']);
    const current = await pushed(['queue-open', 'state-reasons']);

    expect(old.seats[0]).not.toHaveProperty('attentionReason');
    expect(old.seats[0]).not.toHaveProperty('nodeId');
    expect(old.queueInfo).not.toHaveProperty('readCut');
    expect(current.seats[0]).toMatchObject({ attentionReason: 'held: made up' });
    expect(current.queueInfo).toMatchObject({ readCut: true });
  });
});
