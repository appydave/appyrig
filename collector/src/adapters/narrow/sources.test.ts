import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSources } from '@collector/adapters/sources.js';
import { createVersionReader } from './versionReader.js';

/**
 * C105: every `rig --version` read the reader starts, so a test can wait for one to FINISH (the reader
 * has stored its result), not merely start. The wrapper passes everything through unchanged.
 */
const versionReads = vi.hoisted(() => ({ last: null as Promise<unknown> | null }));

vi.mock('./versionReader.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('./versionReader.js')>();

  return {
    createVersionReader: (readOutput: () => Promise<string>, ttlMs?: number) =>
      real.createVersionReader(() => {
        const read = readOutput();

        versionReads.last = read;

        return read;
      }, ttlMs),
  };
});

/** Resolves once the last started version read has finished and the reader has stored its result. */
const versionReadSettled = async () => {
  await versionReads.last?.catch(() => undefined);
  // The reader stores the result a few microtasks later; one macrotask turn drains them all.
  await new Promise((resolve) => setImmediate(resolve));
};

const dirs: string[] = [];

afterEach(() => {
  vi.unstubAllGlobals();
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
});

const slowScript = () => {
  const dir = mkdtempSync(join(tmpdir(), 'appyrig-sources-'));
  const file = join(dir, 'slow.sh');

  dirs.push(dir);
  writeFileSync(file, '#!/bin/sh\nsleep 5\n');
  chmodSync(file, 0o755);

  return file;
};

const failingRig = () => {
  const dir = mkdtempSync(join(tmpdir(), 'appyrig-sources-'));
  const file = join(dir, 'rig.sh');

  dirs.push(dir);
  writeFileSync(file, '#!/bin/sh\necho bad >&2\nexit 2\n');
  chmodSync(file, 0o755);

  return file;
};

const PS = [{ rigId: 'r1', name: 'alpha', status: 'running', nodeCount: 0, runningCount: 0 }];

/** A daemon that lists one rig, then fails its nodes and graph reads with `fail` (a throw) or HTTP 500. */
const daemonFailingReads = (fail?: unknown) =>
  vi.stubGlobal('fetch', async (url: URL) => {
    if (url.pathname === '/api/ps') {
      return Response.json(PS);
    }

    if (fail !== undefined) {
      throw fail;
    }

    return new Response('no', { status: 500 });
  });

const closedPort = () =>
  new Promise<number>((resolve) => {
    const server = createServer();

    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;

      server.close(() => resolve(port));
    });
  });

describe('createSources: what a failed read says', () => {
  it('names a missing binary', async () => {
    const sources = createSources({ viewerBin: '/nonexistent/herdr-for-test' });

    await expect(sources.viewerAgents()).rejects.toThrow('/nonexistent/herdr-for-test not found');
  });

  it('names a binary that outlives its timeout', async () => {
    const file = slowScript();
    const sources = createSources({ viewerBin: file, timeoutMs: 200 });

    await expect(sources.viewerAgents()).rejects.toThrow(`${file} timed out after 200ms`);
  });

  it('says plainly that no OpenRig daemon is running when the port refuses', async () => {
    const port = await closedPort();
    const sources = createSources({ daemonUrl: `http://127.0.0.1:${port}` });

    await expect(sources.daemon()).rejects.toThrow('no OpenRig daemon running on this machine');
  });
});

describe('createSources.daemon: what a partly failed read says in warnings', () => {
  it('words the nodes, graph and queue failures exactly', async () => {
    daemonFailingReads();

    const sources = createSources({ daemonUrl: 'http://127.0.0.1:1', rigBin: failingRig() });
    const read = await sources.daemon();

    expect(read.warnings).toEqual([
      'nodes unreadable for alpha: GET /api/rigs/r1/nodes -> HTTP 500',
      'graph unreadable for alpha: GET /api/rigs/r1/graph -> HTTP 500 (no planned lines)',
      'launch records unreadable: GET /api/bootstrap -> HTTP 500 (matching specs by name)',
      'queue unreadable: rig queue list exited 2: bad',
    ]);
  });

  it('shows a thrown string as itself, not as undefined', async () => {
    daemonFailingReads('boom');

    const sources = createSources({ daemonUrl: 'http://127.0.0.1:1', rigBin: failingRig() });
    const read = await sources.daemon();

    expect(read.warnings?.slice(0, 2)).toEqual([
      'nodes unreadable for alpha: boom',
      'graph unreadable for alpha: boom (no planned lines)',
    ]);
  });
});

describe('Feature: the daemon is only ever read on this machine', () => {
  it('Scenario: given a daemon URL on another machine, then createSources refuses it', () => {
    expect(() => createSources({ daemonUrl: 'http://100.89.32.35:7433' })).toThrow(
      /must be loopback/
    );
  });
});

/** A fake `rig` that prints the version held in a file and counts each `--version` call. */
const versionRig = (first: string | null, opts: { hang?: boolean } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'appyrig-version-'));
  const file = join(dir, 'rig.sh');
  const versionFile = join(dir, 'version');
  const countFile = join(dir, 'count');

  dirs.push(dir);
  writeFileSync(countFile, '');
  writeFileSync(
    file,
    `#!/bin/sh\nif [ "$1" = "--version" ]; then\n  echo x >> "${countFile}"\n${opts.hang ? '  sleep 5\n' : ''}  [ -s "${versionFile}" ] || exit 3\n  cat "${versionFile}"\nelse\n  echo '[]'\nfi\n`
  );
  chmodSync(file, 0o755);

  const set = (v: string | null) => writeFileSync(versionFile, v === null ? '' : `${v}\n`);

  set(first);

  return {
    file,
    set,
    calls: () => readFileSync(countFile, 'utf8').split('\n').filter(Boolean).length,
  };
};

describe('C77: createSources.daemon refreshes the OpenRig version', () => {
  const emptyDaemon = () => vi.stubGlobal('fetch', async () => Response.json([]));
  /** C105: the version is read in the background, so wait until a push carries the expected value. */
  const settlesTo = (sources: ReturnType<typeof createSources>, v: string | null) =>
    vi.waitFor(async () => expect((await sources.daemon()).version).toBe(v), { timeout: 5000 });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the new version after an upgrade, once the TTL has passed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    emptyDaemon();

    const rig = versionRig('0.7.7');
    const sources = createSources({ rigBin: rig.file });

    await settlesTo(sources, '0.7.7');

    rig.set('0.7.8');

    expect((await sources.daemon()).version).toBe('0.7.7');
    expect(rig.calls()).toBe(1);

    vi.setSystemTime(Date.now() + 61_000);

    // C105: the stale push still carries the old version at once; the refresh lands on a later push.
    expect((await sources.daemon()).version).toBe('0.7.7');
    await settlesTo(sources, '0.7.8');
    expect(rig.calls()).toBe(2);
  });

  it('retries a failed first read soon, not at the full TTL', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    emptyDaemon();

    const rig = versionRig(null);
    const sources = createSources({ rigBin: rig.file });

    expect((await sources.daemon()).version).toBeNull();
    // The failed read must have finished before the clock moves, or its 10 s hold starts after the jump.
    await versionReadSettled();
    expect(rig.calls()).toBe(1);

    rig.set('0.7.8');

    expect((await sources.daemon()).version).toBeNull();
    expect(rig.calls()).toBe(1);

    vi.setSystemTime(Date.now() + 11_000);

    await settlesTo(sources, '0.7.8');
  });

  it('keeps the last good version when a refresh fails', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    emptyDaemon();

    const rig = versionRig('0.7.7');
    const sources = createSources({ rigBin: rig.file });

    await settlesTo(sources, '0.7.7');

    rig.set(null);
    vi.setSystemTime(Date.now() + 61_000);

    expect((await sources.daemon()).version).toBe('0.7.7');
    await vi.waitFor(() => expect(rig.calls()).toBe(2));
    expect((await sources.daemon()).version).toBe('0.7.7');
  });

  it('C105: a push never waits on `rig --version`, even when it hangs', async () => {
    emptyDaemon();

    const rig = versionRig('0.7.7', { hang: true });
    const sources = createSources({ rigBin: rig.file });
    const started = Date.now();

    expect((await sources.daemon()).version).toBeNull();
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe('C75: createSources.daemon reads which spec file each rig was launched from', () => {
  const RUNS = [
    {
      id: 'b2',
      sourceKind: 'rig_spec',
      sourceRef: '/specs/workshop/rig.yaml',
      status: 'completed',
      rigId: 'r1',
    },
    {
      id: 'b1',
      sourceKind: 'rig_spec',
      sourceRef: '/specs/old/rig.yaml',
      status: 'completed',
      rigId: 'r1',
    },
    { id: 'b0', sourceKind: 'bundle', sourceRef: '/x.bundle', status: 'completed', rigId: 'r1' },
    {
      id: 'bx',
      sourceKind: 'rig_spec',
      sourceRef: '/specs/failed/rig.yaml',
      status: 'failed',
      rigId: null,
    },
  ];
  const daemon = (bootstrap: () => Response, hits: string[]) =>
    vi.stubGlobal('fetch', async (url: URL) => {
      hits.push(url.pathname);

      if (url.pathname === '/api/ps') {
        return Response.json(PS);
      }

      if (url.pathname === '/api/bootstrap') {
        return bootstrap();
      }

      return Response.json([]);
    });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('gives each rig the newest spec_file launch path, keyed by running name', async () => {
    const hits: string[] = [];

    daemon(() => Response.json(RUNS), hits);

    const sources = createSources({ rigBin: failingRig() });
    const read = await sources.daemon();

    expect(sources.launchPaths?.()).toEqual(new Map([['alpha', '/specs/workshop/rig.yaml']]));
    expect(read.rigs[0]).not.toHaveProperty('launchSpecPath');
  });

  it('does not read the records again for a rig it already knows', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });

    const hits: string[] = [];

    daemon(() => Response.json(RUNS), hits);

    const sources = createSources({ rigBin: failingRig() });

    await sources.daemon();
    await sources.daemon();
    vi.setSystemTime(Date.now() + 120_000);
    await sources.daemon();

    expect(hits.filter((h) => h === '/api/bootstrap')).toHaveLength(1);
  });

  it('treats a 404 (older OpenRig) as no records, with no warning', async () => {
    daemon(() => new Response('no', { status: 404 }), []);

    const sources = createSources({ rigBin: failingRig() });
    const read = await sources.daemon();

    expect(sources.launchPaths?.().size).toBe(0);
    expect(read.warnings?.some((w) => w.includes('launch records'))).toBe(false);
  });

  it('reports another failure in warnings and still returns the rig', async () => {
    daemon(() => new Response('no', { status: 500 }), []);

    const read = await createSources({ rigBin: failingRig() }).daemon();

    expect(read.rigs).toHaveLength(1);
    expect(read.warnings?.some((w) => w.includes('launch records unreadable'))).toBe(true);
  });
});

/** A read the test resolves by hand, counting how often it was started. */
const manualRead = () => {
  const pending: ((out: string) => void)[] = [];
  const read = vi.fn(() => new Promise<string>((resolve) => pending.push(resolve)));

  return { read, resolve: (out: string) => pending.shift()!(out) };
};

const flush = () => new Promise((r) => setImmediate(r));

describe('C105: createVersionReader never makes the caller wait', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns null at once while the first read is still running', async () => {
    const m = manualRead();
    const version = createVersionReader(m.read);

    await expect(version()).resolves.toBeNull();
    expect(m.read).toHaveBeenCalledTimes(1);

    m.resolve('0.7.7\n');
    await flush();

    await expect(version()).resolves.toBe('0.7.7');
  });

  it('returns the last value at once when the cache is stale, and refreshes once in the background', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });

    const m = manualRead();
    const version = createVersionReader(m.read, 1000);

    await version();
    m.resolve('0.7.7');
    await flush();

    vi.setSystemTime(Date.now() + 2000);

    // The refresh hangs: every caller still gets the old value, and only one read is started.
    await expect(version()).resolves.toBe('0.7.7');
    await expect(version()).resolves.toBe('0.7.7');
    expect(m.read).toHaveBeenCalledTimes(2);

    m.resolve('0.7.8');
    await flush();

    await expect(version()).resolves.toBe('0.7.8');
  });

  it('keeps the last good value when a refresh fails', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });

    const read = vi.fn().mockResolvedValueOnce('0.7.7').mockRejectedValueOnce(new Error('gone'));
    const version = createVersionReader(read, 1000);

    await version();
    await flush();
    vi.setSystemTime(Date.now() + 2000);
    await version();
    await flush();

    await expect(version()).resolves.toBe('0.7.7');
  });
});
