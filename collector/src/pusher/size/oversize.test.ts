import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HUB_CAPS } from '@appydave/shared';
import { startChannels, type ChannelOptions } from '@collector/pusher/channelTable.js';
import type { ChannelDeps } from '@collector/pusher/channel.js';

/**
 * Audit #9: a payload the size guard refused was still marked sent with the rest of its batch, on
 * every side channel but daemon data. A refused payload never left this machine, so it must never be
 * recorded as sent; and a rig's later file chunks must not go out when chunk 0 (the one that
 * replaces the hub's files) was refused, or they merge onto the hub's old files.
 */

const MAX = 1_000;
const EVERY = 100;
const big = (tag: string) => ({ tag, pad: 'x'.repeat(MAX) });
const small = (tag: string) => ({ tag });

interface Run {
  sent: object[];
  skipped: object[];
  marks: number;
}

let deps: ChannelDeps;
let run: Run;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  run = { sent: [], skipped: [], marks: 0 };
  deps = {
    isStopped: () => false,
    connected: () => true,
    hubCaps: () => new Set(Object.values(HUB_CAPS)),
    waitForCaps: async () => {},
    maxPayloadBytes: MAX,
    note: () => {},
    warnSometimes: () => {},
    sendAcked: async (_event, payload) => {
      run.sent.push(payload);

      return { ok: true, receivedAt: new Date(0).toISOString() };
    },
    timers: new Set(),
  };
});

afterEach(() => {
  deps.timers.forEach((t) => clearTimeout(t));
  vi.useRealTimers();
});

/** One read, then nothing: what the channel did with that one batch. */
function once<T>(make: () => T): () => Promise<T | null> {
  let taken = false;

  return async () => {
    if (taken) {
      return null;
    }

    taken = true;

    return make();
  };
}

const marks = (withSkip = true) => ({
  markSent: () => {
    run.marks++;
  },
  ...(withSkip ? { markSkipped: (p: object) => run.skipped.push(p) } : {}),
});

async function tick(opts: ChannelOptions): Promise<void> {
  startChannels(opts, deps);
  await vi.advanceTimersByTimeAsync(EVERY + 1);
}

describe('audit #9: a refused payload is never recorded as sent', () => {
  it('a read that cannot be told which payload was refused is not marked sent at all', async () => {
    const pushes = [big('a'), small('b')] as never[];

    await tick({ rigFilesIntervalMs: EVERY, rigFiles: once(() => ({ pushes, ...marks(false) })) });

    expect(run.sent).toEqual([small('b')]);
    expect(run.marks).toBe(0); // before the fix: 1, and the refused payload counted as sent
  });

  it('every side channel hands the refused payload to its reader, then marks the rest sent', async () => {
    const one = (tag: string) => ({ push: big(tag) as never, ...marks() });
    const many = (tag: string) => ({ pushes: [big(tag), small(tag)] as never[], ...marks() });

    await tick({
      rigFilesIntervalMs: EVERY,
      rigFiles: once(() => many('rigfiles')),
      loadoutIntervalMs: EVERY,
      loadouts: once(() => ({ loadouts: [big('loadout') as never], ...marks() })),
      dbRowsIntervalMs: EVERY,
      dbRows: once(() => many('dbrows')),
      missionFilesIntervalMs: EVERY,
      missionFiles: once(() => many('missionfiles')),
      rigSpecsIntervalMs: EVERY,
      rigSpecs: once(() => one('rigspecs')),
      rigCommandsIntervalMs: EVERY,
      rigCommands: once(() => one('rigcommands')),
      schemaIntervalMs: EVERY,
      schema: once(() => one('schema')),
    });

    const tags = (xs: object[]) => xs.map((x) => (x as { tag: string }).tag).sort();

    expect(tags(run.skipped)).toEqual(
      ['dbrows', 'loadout', 'missionfiles', 'rigcommands', 'rigfiles', 'rigspecs', 'schema'].sort()
    );
    expect(run.marks).toBe(7);
  });
});

describe("audit #9: a rig's file chunks go all or none", () => {
  const chunk = (rig: string, i: number, pad = '') => ({
    machineId: 'm2',
    collectedAt: '2026-12-07T00:00:00.000Z',
    rig,
    replace: i === 0,
    files: [],
    pad,
  });

  it('chunk 0 refused: the later chunks of that rig stay home too; another rig still goes', async () => {
    const pushes = [
      chunk('a', 0, 'x'.repeat(MAX)),
      chunk('a', 1),
      chunk('a', 2),
      chunk('b', 0),
      chunk('b', 1),
    ];

    await tick({
      rigFilesIntervalMs: EVERY,
      rigFiles: once(() => ({ pushes, ...marks() })),
    });

    // before the fix: chunks a/1 and a/2 went out and merged onto the hub's old files of rig a
    expect(run.sent).toEqual([chunk('b', 0), chunk('b', 1)]);
    expect(run.skipped).toEqual(pushes.slice(0, 3));
    expect(run.marks).toBe(1);
  });
});
