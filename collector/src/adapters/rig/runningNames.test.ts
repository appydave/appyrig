import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildSnapshot, enrichRigs } from '@collector/builder.js';
import { fixtureSources, recordedDaemon } from '@collector/adapters/fixtureSources.js';
import { ROAMY, NOW } from '@collector/snapshotCases.js';
import { createLaunchReader } from '@collector/adapters/narrow/launchRecords.js';
import { createSources } from '@collector/adapters/sources.js';
import { createLaunchSpecs, withRunningNames, type SpecInfo } from './specs.js';

/** C75: a rig launched with `rig up --name` still finds the spec it was launched from. */

const P = '/specs/workshop/rig.yaml';
const info = (path: string): SpecInfo => ({
  path,
  root: '/specs',
  summary: 'the workshop',
  spec: null,
});
const rig = (name: string) => ({
  id: `id-${name}`,
  name,
  status: 'running',
  lifecycleState: null,
  nodeCount: 0,
  runningCount: 0,
  attentionCount: 0,
});
const scan = () => new Map([['workshop', info(P)]]);

describe('withRunningNames', () => {
  it('lets a rig find its spec by the file it was launched from', () => {
    const specs = withRunningNames(scan(), new Map([['workshop-flistudio', P]]));
    const [out] = enrichRigs([rig('workshop-flistudio')], [], [], specs);

    expect(out).toMatchObject({ specStatus: 'found', specPath: P, summary: 'the workshop' });
  });

  it('on main (no launch path) the renamed rig has no spec', () => {
    const [out] = enrichRigs(
      [rig('workshop-flistudio')],
      [],
      [],
      withRunningNames(scan(), undefined)
    );

    expect(out).toMatchObject({ specStatus: 'not-found', specPath: null });
  });

  it('keeps matching on name when the launch path is not in the scan', () => {
    const specs = withRunningNames(scan(), new Map([['workshop', '/elsewhere/rig.yaml']]));
    const [out] = enrichRigs([rig('workshop')], [], [], specs);

    expect(out).toMatchObject({ specStatus: 'found', specPath: P });
  });

  it('passes "no spec source" (null) through untouched', () => {
    expect(withRunningNames(null, new Map([['x', P]]))).toBeNull();
  });
});

describe('createLaunchReader', () => {
  it('keeps the newest absolute spec-file launch per rig, skipping bundles, failures and odd rows', async () => {
    const row = (over: object) => ({ sourceKind: 'rig_spec', sourceRef: P, rigId: 'r1', ...over });
    const reader = createLaunchReader(async () => [
      row({}),
      row({ sourceRef: '/older/rig.yaml' }),
      row({ sourceKind: 'bundle', rigId: 'r2' }),
      row({ rigId: null }),
      row({ sourceRef: 'relative/rig.yaml', rigId: 'r3' }),
      null,
      'junk',
    ]);

    expect(
      await reader.read(
        [rig('a'), rig('b'), rig('c'), rig('d')].map((r, i) => ({ ...r, id: `r${i + 1}` }))
      )
    ).toEqual([]);
    expect(reader.paths()).toEqual(new Map([['a', P]]));
  });

  it('treats an answer that is not a list as no records', async () => {
    const reader = createLaunchReader(async () => ({ not: 'a list' }));

    await reader.read([rig('a')]);
    expect(reader.paths()).toEqual(new Map());
  });
});

describe('buildSnapshot uses the launch paths (C75 wiring)', () => {
  it('a rig running under another name than its spec still gets the spec', async () => {
    const base = fixtureSources({ machine: 'roamy' });
    const daemon = recordedDaemon('roamy');
    const snap = await buildSnapshot(
      {
        ...base,
        daemon: async () => ({
          ...daemon,
          rigs: [rig('workshop-flistudio')],
          seats: [],
          queue: [],
        }),
        specs: async () => scan(),
        launchPaths: () => new Map([['workshop-flistudio', P]]),
      },
      ROAMY,
      NOW
    );

    expect(snap.rigs[0]).toMatchObject({
      name: 'workshop-flistudio',
      specStatus: 'found',
      specPath: P,
    });
  });
});

describe('createLaunchReader warnings', () => {
  it('repeats the unreadable warning on every read until a refresh succeeds, with one fetch', async () => {
    let calls = 0;
    const reader = createLaunchReader(async () => {
      calls += 1;
      throw new Error('HTTP 500');
    });
    const first = await reader.read([rig('a')]);
    const second = await reader.read([rig('a')]);

    expect(first).toHaveLength(1);
    expect(first[0]).toMatch(/launch records unreadable/);
    expect(second).toEqual(first);
    expect(calls).toBe(1);
  });

  describe('with fake timers', () => {
    afterEach(() => vi.useRealTimers());

    it('drops the warning once no listed rig is unknown, and does not refetch', async () => {
      vi.useFakeTimers();

      let calls = 0;
      const reader = createLaunchReader(async () => {
        calls += 1;
        throw new Error('HTTP 500');
      });

      expect(await reader.read([rig('a')])).toHaveLength(1);
      vi.advanceTimersByTime(3_600_000);
      expect(await reader.read([])).toEqual([]);
      expect(calls).toBe(1);
    });

    it('clears the warning after a successful refresh and keeps it gone', async () => {
      vi.useFakeTimers();

      let fail = true;
      const reader = createLaunchReader(async () => {
        if (fail) {
          throw new Error('HTTP 500');
        }

        return [{ sourceKind: 'rig_spec', sourceRef: P, rigId: 'id-a' }];
      });

      expect(await reader.read([rig('a')])).toHaveLength(1);
      fail = false;
      vi.advanceTimersByTime(61_000);
      expect(await reader.read([rig('a')])).toEqual([]);
      expect(await reader.read([rig('a')])).toEqual([]);
      expect(await reader.read([rig('b')])).toEqual([]);
    });
  });
});

/**
 * C105 (B): a rig launched from outside the spec folders (or from a file the scan's name pattern
 * misses, like `rig.appyrig.yaml`) gets its spec from the file OpenRig recorded at launch, read
 * directly. Generated fixtures only.
 */

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'appyrig-launchspecs-'));

  dirs.push(d);

  return d;
};

const write = (file: string, text: string) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

afterEach(() => {
  vi.unstubAllGlobals();
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
});

const SPEC = 'version: "0.2"\nname: ladder\nsummary: the ladder\n';

/** The launch file read by createLaunchSpecs' own reader: the rig's entry, or null when refused. */
const readSpecFile = async (path: string) =>
  (await createLaunchSpecs()(new Map(), new Map([['r', path]]))).get('r') ?? null;

describe('the launch file reader (readSpecFile)', () => {
  it('reads a spec by path whatever its file name, rooted at its own folder', async () => {
    const file = join(tmp(), 'ladder', 'rig.appyrig.yaml');

    write(file, SPEC);

    expect(await readSpecFile(file)).toEqual({
      path: file,
      root: dirname(file),
      summary: 'the ladder',
      spec: null,
    });
  });

  it('gives null for a missing file, a folder, a non-spec and an oversize file', async () => {
    const d = tmp();

    write(join(d, 'junk.yaml'), 'just: a map\n');
    write(join(d, 'big.yaml'), `name: big\nsummary: ${'x'.repeat(300 * 1024)}\n`);

    expect(await readSpecFile(join(d, 'gone.yaml'))).toBeNull();
    expect(await readSpecFile(d)).toBeNull();
    expect(await readSpecFile(join(d, 'junk.yaml'))).toBeNull();
    expect(await readSpecFile(join(d, 'big.yaml'))).toBeNull();
  });

  it('refuses a relative path even when it names a real spec from the working directory', async () => {
    const file = join(tmp(), 'rig.yaml');

    write(file, SPEC);

    const rel = relative(process.cwd(), file);

    expect(rel.startsWith('/')).toBe(false);
    expect(await readSpecFile(rel)).toBeNull();
  });

  it('refuses a symlink, even one pointing at a valid spec', async () => {
    const d = tmp();
    const file = join(d, 'real', 'rig.yaml');
    const link = join(d, 'link.yaml');

    write(file, SPEC);
    symlinkSync(file, link);

    expect(await readSpecFile(file)).not.toBeNull();
    expect(await readSpecFile(link)).toBeNull();
  });
});

describe('createLaunchSpecs', () => {
  const scanned: SpecInfo = {
    path: '/specs/w/rig.yaml',
    root: '/specs',
    summary: null,
    spec: null,
  };
  const direct: SpecInfo = { path: '/runs/x/rig.yaml', root: '/runs/x', summary: 'x', spec: null };

  it('adds a launch file the scan missed under the running name, and leaves scanned ones to C75', async () => {
    const read = vi.fn(async (p: string) => (p === direct.path ? direct : null));
    const launchSpecs = createLaunchSpecs(60_000, Date.now, read);
    const out = await launchSpecs(
      new Map([['w', scanned]]),
      new Map([
        ['workshop-flicut', direct.path],
        ['w-renamed', scanned.path],
        ['gone', '/runs/gone/rig.yaml'],
      ])
    );

    expect(out).toEqual(
      new Map([
        ['w', scanned],
        ['workshop-flicut', direct],
      ])
    );
    expect(read.mock.calls.map(([p]) => p)).toEqual([direct.path, '/runs/gone/rig.yaml']);
  });

  it('reads each file at most once per TTL, and again after it', async () => {
    let t = 0;
    const read = vi.fn(async () => direct);
    const launchSpecs = createLaunchSpecs(1000, () => t, read);
    const paths = new Map([['workshop-flicut', direct.path]]);

    await launchSpecs(new Map(), paths);
    await launchSpecs(new Map(), paths);
    expect(read).toHaveBeenCalledTimes(1);

    t = 2000;
    await launchSpecs(new Map(), paths);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('forgets a file once no running rig points at it', async () => {
    const read = vi.fn(async () => direct);
    const launchSpecs = createLaunchSpecs(60_000, Date.now, read);
    const paths = new Map([['workshop-flicut', direct.path]]);

    await launchSpecs(new Map(), paths);
    await launchSpecs(new Map(), undefined);
    await launchSpecs(new Map(), paths);

    expect(read).toHaveBeenCalledTimes(2);
  });

  it('a rig launched from outside the spec folders is found, not "no spec"', async () => {
    const launchSpecs = createLaunchSpecs(60_000, Date.now, async () => direct);
    const specs = withRunningNames(
      await launchSpecs(new Map(), new Map([['workshop-flicut', direct.path]])),
      new Map([['workshop-flicut', direct.path]])
    );
    const [out] = enrichRigs([rig('workshop-flicut')], [], [], specs);

    expect(out).toMatchObject({ specStatus: 'found', specPath: direct.path, summary: 'x' });
  });
});

describe('createSources.specs reads the launch file the scan missed (C105 wiring)', () => {
  it('finds the spec of a rig launched from a run folder outside the spec folders', async () => {
    const specFolder = tmp();
    const runFile = join(tmp(), 'runs', 'flicut-1', 'rig.appyrig.yaml');

    write(join(specFolder, 'other', 'rig.yaml'), 'version: "0.2"\nname: other\n');
    write(runFile, SPEC);
    vi.stubGlobal('fetch', async (url: URL) => {
      if (url.pathname === '/api/ps') {
        return Response.json([
          {
            rigId: 'r1',
            name: 'workshop-flicut',
            status: 'running',
            nodeCount: 0,
            runningCount: 0,
          },
        ]);
      }

      if (url.pathname === '/api/bootstrap') {
        return Response.json([{ sourceKind: 'rig_spec', sourceRef: runFile, rigId: 'r1' }]);
      }

      return Response.json([]);
    });

    const sources = createSources({ rigBin: '/nonexistent/rig', specFolders: [specFolder] });

    await sources.daemon();

    const specs = await sources.specs!();

    expect([...specs.keys()].sort()).toEqual(['other', 'workshop-flicut']);
    expect(specs.get('workshop-flicut')).toMatchObject({ path: runFile, summary: 'the ladder' });
  });
});
