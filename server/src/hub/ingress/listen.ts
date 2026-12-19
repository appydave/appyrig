import { createServer as createNetServer, type Server as NetServer } from 'node:net';
import type { Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

/**
 * Bind one HTTP server (and so its Socket.IO) to several addresses on one port, e.g. localhost
 * and the Tailscale IP, and nothing else (plan §0.1). Node listens on one address per server,
 * so each extra address is a plain TCP listener that hands its sockets to the HTTP server.
 *
 * Any address that cannot be bound fails the whole call: a hub that silently skipped its
 * Tailscale address would look fine here and be unreachable from every other machine.
 *
 * With `retry`, an address that is not on this machine YET (EADDRNOTAVAIL: at login the hub
 * starts in the same second as Tailscale) is tried again with backoff until the budget is
 * spent. Every other error (EADDRINUSE, EACCES, …) still fails at once. Without `retry` the
 * first error fails the call, as before.
 */

export interface Listening {
  port: number;
  hosts: string[];
  close: () => Promise<void>;
}

interface RetryInfo {
  host: string;
  attempt: number;
  delayMs: number;
  elapsedMs: number;
}

export interface BindRetry {
  /** Most time spent waiting between attempts, per address, before giving up. Finite, ≥ 0. */
  totalMs: number;
  firstDelayMs?: number;
  /** Longest single wait. Must be > 0. */
  maxDelayMs?: number;
  /** Called once per failed attempt that will be retried. */
  onRetry?: (info: RetryInfo) => void;
  /** Injected in tests so nothing really waits. */
  sleep?: (ms: number) => Promise<void>;
  /** Aborted by hub.close(): stop waiting and fail the call, closing what was bound. */
  signal?: AbortSignal;
}

/**
 * What the hub uses at boot: 1 s doubling to 30 s, giving up after 5 minutes per address. The longest
 * wait for Tailscale seen at login was 38 s; this leaves a wide margin before launchd restarts it.
 */
export const HUB_BOOT_BIND_RETRY = { totalMs: 300_000, firstDelayMs: 1_000, maxDelayMs: 30_000 };

const FIRST_DELAY_MS = 500;
const MAX_DELAY_MS = 5_000;

function listenOnce(server: NetServer | HttpServer, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    // A failed try must take its 'listening' callback with it: 12 tries on one server would
    // otherwise pile up callbacks and trip Node's MaxListenersExceededWarning (C103).
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };

    const onError = (err: Error) => {
      server.off('listening', onListening);
      reject(err);
    };

    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

export function parseHosts(value: string): string[] {
  const hosts = value
    .split(',')
    .map((h) => h.trim())
    .filter(Boolean);

  if (hosts.length === 0) {
    throw new Error('HUB_BIND_HOSTS names no address');
  }

  return [...new Set(hosts)];
}

function budgetMs(retry: BindRetry): number {
  if (!Number.isFinite(retry.totalMs) || retry.totalMs < 0) {
    // Infinity would build an endless delay list (C103); NaN or negative is a caller bug.
    throw new RangeError(`bind retry totalMs must be a finite number ≥ 0, got ${retry.totalMs}`);
  }

  return retry.totalMs;
}

function maxDelayMs(retry: BindRetry): number {
  const max = retry.maxDelayMs ?? MAX_DELAY_MS;

  if (!(max > 0)) {
    // A cap of 0 makes every delay 0, so the budget never shrinks and the loop below grows an unbounded array until it crashes
    // (C109). Refused, not clamped: like a bad budget, it is a caller bug, not a value to guess.
    throw new RangeError(`bind retry maxDelayMs must be > 0, got ${retry.maxDelayMs}`);
  }

  return max;
}

/**
 * The delays between attempts: first, doubling, capped at max, and the last one cut so the sum
 * is exactly the budget. The budget counts time slept, not wall clock, so tests need no clock.
 */
function backoffDelays(retry: BindRetry): number[] {
  const max = maxDelayMs(retry);
  const delays: number[] = [];
  let next = retry.firstDelayMs ?? FIRST_DELAY_MS;
  let left = budgetMs(retry);

  while (left > 0 && next > 0) {
    const d = Math.min(next, max, left);

    delays.push(d);
    left -= d;
    next *= 2;
  }

  return delays;
}

const sleeper = (retry?: BindRetry) =>
  retry?.sleep ?? ((ms: number) => delay(ms, undefined, { signal: retry?.signal }));

/**
 * Run `attempt` until it succeeds, retrying only EADDRNOTAVAIL, waiting `backoffDelays` between
 * tries. Budget spent → the last try's error is thrown as is.
 */
async function retryUnavailable<T>(
  attempt: () => Promise<T>,
  host: string,
  retry?: BindRetry
): Promise<T> {
  const delays = retry ? backoffDelays(retry) : [];
  const sleep = sleeper(retry);
  let elapsedMs = 0;

  for (const [i, delayMs] of delays.entries()) {
    try {
      return await attempt();
    } catch (err) {
      if (!(err instanceof Error && 'code' in err && err.code === 'EADDRNOTAVAIL')) {
        throw err;
      }

      retry?.onRetry?.({ host, attempt: i + 1, delayMs, elapsedMs });
      await sleep(delayMs);
      retry?.signal?.throwIfAborted();
      elapsedMs += delayMs;
    }
  }

  return attempt();
}

async function closeAll(http: HttpServer, extras: NetServer[]) {
  await Promise.all(extras.map((s) => new Promise((r) => s.close(r))));

  if (http.listening) {
    await new Promise((r) => http.close(r));
  }
}

/** Where to listen: one port on every host. Port 0 asks the OS for a free one. */
interface BindTarget {
  port: number;
  hosts: string[];
}

export async function listenOnHosts(
  http: HttpServer,
  { port, hosts }: BindTarget,
  retry?: BindRetry
): Promise<Listening> {
  const [first, ...rest] = hosts;

  if (!first) {
    throw new Error('listenOnHosts needs at least one host');
  }

  // Node allows listen() again on a server whose previous listen() failed.
  await retryUnavailable(() => listenOnce(http, port, first), first, retry);

  const actualPort = (http.address() as AddressInfo).port; // port 0 → the one the OS picked
  const extras: NetServer[] = [];

  try {
    for (const host of rest) {
      extras.push(await listenExtra(http, { port: actualPort, host }, retry));
    }
  } catch (err) {
    await closeAll(http, extras);
    throw err;
  }

  return {
    port: actualPort,
    hosts,
    close: async () => {
      await Promise.all(extras.map((s) => new Promise((r) => s.close(r))));
    },
  };
}

/** A fresh TCP listener per attempt, so a failed one is never reused. */
function listenExtra(
  http: HttpServer,
  { port, host }: { port: number; host: string },
  retry?: BindRetry
): Promise<NetServer> {
  const attempt = async () => {
    const extra = createNetServer((socket) => http.emit('connection', socket));

    await listenOnce(extra, port, host);

    return extra;
  };

  return retryUnavailable(attempt, host, retry);
}
