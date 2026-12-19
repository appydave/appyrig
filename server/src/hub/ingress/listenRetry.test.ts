import { describe, it, expect, vi, afterEach } from 'vitest';
import { createServer, get } from 'node:http';
import { Server as NetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHub } from '@server/hub/createHub.js';
import { TOKEN } from '@server/test/hubHarness.js';
import { HUB_BOOT_BIND_RETRY, listenOnHosts } from './listen.js';

/**
 * eow-hub-boot item 1: at login the hub starts in the same second as Tailscale, so the
 * Tailscale address is not on the machine yet (EADDRNOTAVAIL). With `retry` the hub waits for
 * it instead of crashing; every other bind error still fails at once. Nothing here really
 * waits: `sleep` is injected, except the shutdown test, which aborts the real sleep at once.
 */

const fetchStatus = (host: string, port: number) =>
  new Promise<number>((resolve, reject) => {
    get({ host, port, path: '/' }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    }).on('error', reject);
  });

const errno = (code: string) => Object.assign(new Error(code), { code });
const noSleep = (_ms: number) => Promise.resolve();

/** Makes the next `times` listen() calls on `host` fail with EADDRNOTAVAIL, as at login. */
function addressArrivesAfter(host: string, times: number) {
  const realListen = NetServer.prototype.listen;
  let left = times;

  vi.spyOn(NetServer.prototype, 'listen').mockImplementation(function (
    this: NetServer,
    ...args: unknown[]
  ) {
    if (args[1] === host && left > 0) {
      left -= 1;
      process.nextTick(() => this.emit('error', errno('EADDRNOTAVAIL')));

      return this;
    }

    return realListen.apply(this, args as Parameters<NetServer['listen']>);
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

/** Every retry's delay, while 192.0.2.1 (TEST-NET-1, never on a local interface) never binds. */
async function delaysUntilGivingUp(totalMs: number) {
  const http = createServer();
  const sleep = vi.fn(noSleep);
  const onRetry = vi.fn();

  await expect(
    listenOnHosts(http, { port: 0, hosts: ['127.0.0.1', '192.0.2.1'] }, { totalMs, sleep, onRetry })
  ).rejects.toMatchObject({ code: 'EADDRNOTAVAIL' });
  expect(http.listening).toBe(false); // nothing left listening
  expect(sleep.mock.calls.map(([ms]) => ms)).toEqual(onRetry.mock.calls.map(([i]) => i.delayMs));

  return onRetry.mock.calls.map(([i]) => i);
}

describe('listenOnHosts with retry — backoff and budget', () => {
  it('doubles from 500 ms, caps at 5 s and spends exactly the budget, logging each try once', async () => {
    const retries = await delaysUntilGivingUp(17_500);

    expect(retries).toEqual([
      { host: '192.0.2.1', attempt: 1, delayMs: 500, elapsedMs: 0 },
      { host: '192.0.2.1', attempt: 2, delayMs: 1000, elapsedMs: 500 },
      { host: '192.0.2.1', attempt: 3, delayMs: 2000, elapsedMs: 1500 },
      { host: '192.0.2.1', attempt: 4, delayMs: 4000, elapsedMs: 3500 },
      { host: '192.0.2.1', attempt: 5, delayMs: 5000, elapsedMs: 7500 },
      { host: '192.0.2.1', attempt: 6, delayMs: 5000, elapsedMs: 12500 },
    ]);
  });

  it('the hub boot policy waits 1 s doubling to 30 s for 5 minutes, then gives up', async () => {
    const http = createServer();
    const onRetry = vi.fn();

    await expect(
      listenOnHosts(
        http,
        { port: 0, hosts: ['127.0.0.1', '192.0.2.1'] },
        { ...HUB_BOOT_BIND_RETRY, sleep: noSleep, onRetry }
      )
    ).rejects.toMatchObject({ code: 'EADDRNOTAVAIL' });

    const delays = onRetry.mock.calls.map(([i]) => i.delayMs);

    expect(delays.slice(0, 7)).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);
    expect(Math.max(...delays)).toBe(30_000);
    expect(delays.reduce((a: number, b: number) => a + b, 0)).toBe(300_000);
  });

  it('a late address that arrives after N failed binds is picked up (injected listen)', async () => {
    addressArrivesAfter('::1', 6);

    const http = createServer();
    const sleep = vi.fn(noSleep);
    const bound = await listenOnHosts(
      http,
      { port: 0, hosts: ['127.0.0.1', '::1'] },
      { ...HUB_BOOT_BIND_RETRY, sleep }
    );

    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1000, 2000, 4000, 8000, 16000, 30000]);
    await bound.close();
    http.close();
  });

  it('cuts the last wait to the budget', async () => {
    expect((await delaysUntilGivingUp(1_200)).map((r) => r.delayMs)).toEqual([500, 700]);

    const live = await delaysUntilGivingUp(120_000);

    expect(live.reduce((sum, r) => sum + r.delayMs, 0)).toBe(120_000);
  });

  it('a zero budget fails on the first EADDRNOTAVAIL, as without retry', async () => {
    expect(await delaysUntilGivingUp(0)).toEqual([]);
  });

  it.each([Infinity, -Infinity, NaN, -1])(
    'refuses a budget of %s instead of building an endless delay list (C103)',
    async (totalMs) => {
      const http = createServer();
      const sleep = vi.fn(noSleep);

      await expect(
        listenOnHosts(http, { port: 0, hosts: ['127.0.0.1'] }, { totalMs, sleep })
      ).rejects.toThrow(/totalMs must be a finite number ≥ 0/); // old code: V8 array overflow after ~30 s
      expect(sleep).not.toHaveBeenCalled();
      expect(http.listening).toBe(false);
    }
  );

  it.each([0, -1, NaN])(
    'refuses a delay cap of %s instead of growing an unbounded array (C109)',
    async (maxDelayMs) => {
      const http = createServer();
      const sleep = vi.fn(noSleep);

      await expect(
        listenOnHosts(
          http,
          { port: 0, hosts: ['127.0.0.1'] },
          { totalMs: 1_000, maxDelayMs, sleep }
        )
      ).rejects.toThrow(/maxDelayMs must be > 0/); // old code: 0-ms delays never spend the budget
      expect(sleep).not.toHaveBeenCalled();
      expect(http.listening).toBe(false);
    }
  );
});

describe('listenOnHosts with retry — failed tries leave no listeners behind (C103)', () => {
  it('12 failed tries on the HTTP server leave its listener counts where they started', async () => {
    const http = createServer();
    const before = {
      listening: http.listenerCount('listening'),
      error: http.listenerCount('error'),
    };
    const during: number[] = [];

    await expect(
      listenOnHosts(
        http,
        { port: 0, hosts: ['192.0.2.1'] }, // first host: every try reuses this one server
        {
          totalMs: 42_500, // 500+1000+2000+4000+5000×7: 11 waits, so 12 tries
          sleep: noSleep,
          onRetry: () => during.push(http.listenerCount('listening')),
        }
      )
    ).rejects.toMatchObject({ code: 'EADDRNOTAVAIL' });

    expect(during).toHaveLength(11);
    expect(new Set(during)).toEqual(new Set([before.listening]));
    expect(http.listenerCount('listening')).toBe(before.listening);
    expect(http.listenerCount('error')).toBe(before.error);
  });
});

describe('listenOnHosts with retry — the address appears late', () => {
  it('waits for a late extra address, then serves on both', async () => {
    addressArrivesAfter('::1', 2);

    const http = createServer((_req, res) => res.end('ok'));
    const onRetry = vi.fn();
    const bound = await listenOnHosts(
      http,
      { port: 0, hosts: ['127.0.0.1', '::1'] },
      {
        totalMs: 120_000,
        sleep: noSleep,
        onRetry,
      }
    );

    try {
      expect(onRetry.mock.calls.map(([i]) => i.attempt)).toEqual([1, 2]);
      expect(await fetchStatus('127.0.0.1', bound.port)).toBe(200);
      expect(await fetchStatus('::1', bound.port)).toBe(200);
    } finally {
      await bound.close();
      await new Promise((r) => http.close(r));
    }
  });

  it('waits for a late first address on the same HTTP server', async () => {
    addressArrivesAfter('::1', 1);

    const http = createServer((_req, res) => res.end('ok'));
    const bound = await listenOnHosts(
      http,
      { port: 0, hosts: ['::1'] },
      { totalMs: 10_000, sleep: noSleep }
    );

    try {
      expect(await fetchStatus('::1', bound.port)).toBe(200);
    } finally {
      await bound.close();
      await new Promise((r) => http.close(r));
    }
  });

  it('does not retry EADDRINUSE', async () => {
    const holder = createServer();

    await new Promise<void>((r) => holder.listen(0, '127.0.0.1', r));

    const { port } = holder.address() as { port: number };
    const sleep = vi.fn(noSleep);
    const onRetry = vi.fn();

    try {
      await expect(
        listenOnHosts(
          createServer(),
          { port, hosts: ['127.0.0.1'] },
          { totalMs: 120_000, sleep, onRetry }
        )
      ).rejects.toMatchObject({ code: 'EADDRINUSE' });
      expect(onRetry).not.toHaveBeenCalled();
      expect(sleep).not.toHaveBeenCalled();
    } finally {
      await new Promise((r) => holder.close(r));
    }
  });
});

describe('hub.close() during the bind wait', () => {
  it('stops waiting, closes what was bound and returns', async () => {
    const hub = createHub({
      hubToken: TOKEN,
      clientUrl: 'http://localhost:1',
      configPath: join(tmpdir(), 'appyrig-no-such-config.json'),
    });
    let waiting!: () => void;
    const firstRetry = new Promise<void>((r) => (waiting = r));
    const listen = hub.listen(0, ['127.0.0.1', '192.0.2.1'], {
      totalMs: 120_000, // real sleep: only the abort can end this test in time
      onRetry: () => waiting(),
    });
    const outcome = listen.catch((err: Error) => err);

    await firstRetry;
    expect(hub.httpServer.listening).toBe(true); // localhost serves during the wait
    await hub.close();

    expect((await outcome) as Error).toMatchObject({ name: 'AbortError' });
    expect(hub.httpServer.listening).toBe(false);
  }, 5000);
});
