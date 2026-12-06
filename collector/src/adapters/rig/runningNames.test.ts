import { describe, expect, it } from 'vitest';
import { enrichRigs } from '@collector/builder.js';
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
