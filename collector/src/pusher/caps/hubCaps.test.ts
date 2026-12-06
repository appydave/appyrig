import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { FLEET_EVENTS } from '@appydave/shared';
import { trackHubCaps, type CapsAnnouncer } from './hubCaps.js';

/** Just enough of a socket for trackHubCaps (it only listens for the caps announcement), plus a way to announce. */
function fakeSocket(): CapsAnnouncer & { announce(caps: string[]): void } {
  const emitter = new EventEmitter();

  return {
    on: (event, listener) => emitter.on(event, listener),
    announce: (caps) => void emitter.emit(FLEET_EVENTS.CAPS, caps),
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('trackHubCaps: the first wait of a connection', () => {
  it('one announcement releases every waiter at once, not only the last one to ask', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    const socket = fakeSocket();
    const caps = trackHubCaps(socket, 5_000);
    const released: string[] = [];

    void caps.waitForFirst().then(() => released.push('snapshot'));
    void caps.waitForFirst().then(() => released.push('loadout'));

    socket.announce(['v2-fields']);
    await vi.advanceTimersByTimeAsync(0);

    expect(released.sort()).toEqual(['loadout', 'snapshot']);
    expect(vi.getTimerCount()).toBe(0); // the capsWaitMs timer was cleared, not left to fire
  });

  it('with no announcement every waiter is released after capsWaitMs, and later waits do not wait', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    const caps = trackHubCaps(fakeSocket(), 1_000);
    let released = 0;

    void caps.waitForFirst().then(() => released++);
    void caps.waitForFirst().then(() => released++);
    await vi.advanceTimersByTimeAsync(999);
    expect(released).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(released).toBe(2);

    void caps.waitForFirst().then(() => released++);
    await vi.advanceTimersByTimeAsync(0);
    expect(released).toBe(3);
  });

  it('a reconnect (reset) makes the next wait wait again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    const socket = fakeSocket();
    const caps = trackHubCaps(socket, 1_000);

    socket.announce(['v2-fields']);
    caps.reset();

    let released = false;

    void caps.waitForFirst().then(() => (released = true));
    await vi.advanceTimersByTimeAsync(500);
    expect(released).toBe(false);
    socket.announce(['v2-fields']);
    await vi.advanceTimersByTimeAsync(0);
    expect(released).toBe(true);
  });

  it('C99: a reconnect inside the old wait window does not release the new connection early with no caps', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    const caps = trackHubCaps(fakeSocket(), 1_000);
    let first = false;
    let second = false;

    caps.reset();
    void caps.waitForFirst().then(() => (first = true));
    await vi.advanceTimersByTimeAsync(700);
    caps.reset(); // fast reconnect, 300 ms before the old timer fires
    void caps.waitForFirst().then(() => (second = true));
    await vi.advanceTimersByTimeAsync(300); // the OLD timer's moment
    expect(second).toBe(false);
    expect(first).toBe(false); // pending waiters carry over to the new wait
    await vi.advanceTimersByTimeAsync(700); // a full capsWaitMs after the second reset
    expect(second).toBe(true);
    expect(first).toBe(true);
  });
});
