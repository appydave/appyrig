import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildSnapshot, enrichRigs } from '@collector/builder.js';
import { fixtureSources, recordedDaemon } from '@collector/adapters/fixtureSources.js';
import { ROAMY, NOW } from '@collector/snapshotCases.js';
import { createLaunchReader } from '@collector/adapters/narrow/launchRecords.js';
import { withRunningNames, type SpecInfo } from './specs.js';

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
