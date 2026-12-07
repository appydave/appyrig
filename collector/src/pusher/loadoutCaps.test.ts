import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FLEET_EVENTS, HUB_CAPS, SEAT_SPEC_KEYS } from '@appydave/shared';
import { LoadoutReader } from '@collector/adapters/loadout.js';
import { trackHubCaps } from '@collector/pusher/caps/hubCaps.js';
import { startChannels } from '@collector/pusher/channelTable.js';
import type { ChannelDeps } from '@collector/pusher/channel.js';

/**
 * C100 (from the #181 review, finding 2): a hub that announces its caps more than capsWaitMs after
 * the connection got a loadout stripped of its seat-spec keys, and the channel marked it sent, so
 * the hub never got the full loadout until the seat itself changed. The real LoadoutReader and
 * trackHubCaps here, with fake timers; only the socket is replaced.
 */

const CAPS_WAIT_MS = 1_000;
const EVERY_MS = 500;
const SEAT = { id: 's@demo', rig: 'demo', runtime: 'claude-code', cwd: null };

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'appyrig-c100-'));

  dirs.push(d);

  return d;
};

/** Lets the reader's real file reads finish: they settle on the event loop, not on the fake clock. */
async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 5_000 && !cond(); i++) {
    await new Promise((r) => setImmediate(r));
  }

  expect(cond()).toBe(true);
}

/** Gives a take that did start time to reach sendAcked, for checks that nothing more went out. */
async function settle(): Promise<void> {
  for (let i = 0; i < 50; i++) {
    await new Promise((r) => setImmediate(r));
  }
}

const hasSeatSpec = (p: object) => SEAT_SPEC_KEYS.every((k) => k in p);

describe('C100: a stripped loadout is never the last word', () => {
  let announce: (caps: string[]) => void;
  let sent: object[];
  let deps: ChannelDeps;
  let caps: ReturnType<typeof trackHubCaps>;

  beforeEach(() => {
    // Date too: the reader's 30 s cache reads the clock (audit #15).
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    sent = [];
    caps = trackHubCaps(
      {
        on: (_event, listener) => {
          announce = listener;
        },
      },
      CAPS_WAIT_MS
    );
    deps = {
      isStopped: () => false,
      connected: () => true,
      hubCaps: caps.current,
      waitForCaps: caps.waitForFirst,
      maxPayloadBytes: 10_000_000,
      note: () => {},
      warnSometimes: () => {},
      sendAcked: async (event, payload) => {
        if (event === FLEET_EVENTS.LOADOUT) {
          sent.push(payload);
        }

        return { ok: true, receivedAt: new Date(0).toISOString() };
      },
      timers: new Set(),
    };
  });

  afterEach(() => {
    deps.timers.forEach((t) => clearTimeout(t));
    vi.useRealTimers();
    dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
  });

  /** ttlMs = the reader's cache (production: 30 s); every = the channel's interval. */
  function start({ ttlMs = 0, every = EVERY_MS } = {}) {
    const reader = new LoadoutReader('m2', {
      projectsDir: tmp(),
      home: tmp(),
      exec: async () => ({ stdout: '', stderr: '', code: 128 }),
      ttlMs,
    });

    caps.reset(); // the connection
    startChannels(
      {
        loadoutIntervalMs: every,
        loadouts: (full) => reader.shape(full).next([SEAT], new Map(), new Map()),
      },
      deps
    );
  }

  it('caps announced after capsWaitMs: the stripped first send is followed by the full loadout', async () => {
    start();

    // First tick at 500 ms waits for caps; the wait gives up at 1,000 ms: stripped, as before.
    await vi.advanceTimersByTimeAsync(EVERY_MS + CAPS_WAIT_MS);
    await until(() => sent.length === 1);
    expect(hasSeatSpec(sent[0]!)).toBe(false);

    // The slow hub announces at 1.6 s, after the wait gave up.
    announce([HUB_CAPS.V2_FIELDS, HUB_CAPS.SEAT_SPEC]);

    await vi.advanceTimersByTimeAsync(EVERY_MS);
    await until(() => sent.length === 2);
    expect(hasSeatSpec(sent[1]!)).toBe(true);

    // ...and once the full one is marked sent, nothing more goes out for an unchanged seat.
    for (let i = 0; i < 4; i++) {
      await vi.advanceTimersByTimeAsync(EVERY_MS);
      await settle();
    }

    expect(sent).toHaveLength(2);
  });

  it('an old hub that never announces caps gets the stripped loadout once, not on every tick', async () => {
    start();

    await vi.advanceTimersByTimeAsync(EVERY_MS + CAPS_WAIT_MS);
    await until(() => sent.length === 1);

    for (let i = 0; i < 10; i++) {
      await vi.advanceTimersByTimeAsync(EVERY_MS);
      await settle();
    }

    expect(sent).toHaveLength(1);
    expect(hasSeatSpec(sent[0]!)).toBe(false);
  });

  it('audit #15: at the real 30 s cache and 15 s tick, the full loadout follows within one tick', async () => {
    const TICK_MS = 15_000; // the loadout channel's real interval
    const FIRST_TICK_MS = 4_000; // a channel's first tick never waits longer (channel.ts)

    start({ ttlMs: 30_000, every: TICK_MS }); // the reader's real cache (LoadoutReader default)

    // First tick at 4 s; the caps wait gives up at 5 s: stripped, and the reader's 30 s cache starts.
    await vi.advanceTimersByTimeAsync(FIRST_TICK_MS + CAPS_WAIT_MS);
    await until(() => sent.length === 1);
    expect(hasSeatSpec(sent[0]!)).toBe(false);

    await vi.advanceTimersByTimeAsync(600);
    announce([HUB_CAPS.V2_FIELDS, HUB_CAPS.SEAT_SPEC]);

    // One tick later (15 s after the stripped send, well inside the 30 s cache) the full one is out:
    // the change of shape must clear the cache, not only the sent record.
    await vi.advanceTimersByTimeAsync(TICK_MS - 600);
    await until(() => sent.length === 2);
    expect(hasSeatSpec(sent[1]!)).toBe(true);
  });
});
