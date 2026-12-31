import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixtureSources } from '@collector/adapters/fixtureSources.js';
import { LoadoutReader } from '@collector/adapters/loadout.js';
import type { SpecInfo } from '@collector/adapters/rig/specs.js';
import type { Sources } from '@collector/adapters/types.js';
import { ROAMY } from '@collector/snapshotCases.js';
import { buildSnapshot } from '@collector/builder.js';
import { collectorOptions } from './wiring.js';

/**
 * Audit #5: the collector's wiring, called for real. Before this, main.ts built the options inline
 * and no test reached them: deleting the C100 `.shape(full)` or the C75 `runningSpecs` passed every
 * test. Recorded roamy daemon fixtures; nothing of this machine is read (temp home and projects).
 */

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'appyrig-wiring-'));

  dirs.push(d);

  return d;
};

afterEach(() => {
  vi.restoreAllMocks();
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
});

const P = '/specs/starter/rig.yaml';
const spec: SpecInfo = { path: P, root: '/specs', summary: 'the starter', spec: null };

function wire(over: Partial<Sources> = {}) {
  const home = tmp();

  return collectorOptions({
    settings: {
      hubUrl: 'http://127.0.0.1:1',
      token: 'test-token-0123456789',
      machine: ROAMY.machine,
      sources: { rigBin: '/usr/bin/false' },
      missionRoots: [],
    },
    sources: {
      ...fixtureSources({ machine: 'roamy' }),
      exec: async () => ({ stdout: '', stderr: '', code: 128 }),
      daemonGet: async () => null,
      ...over,
    },
    config: ROAMY,
    buildSnapshot,
    log: () => {},
    env: { APPYRIG_CONFIG: join(home, 'absent.json') },
    projectsDir: tmp(),
    home,
  });
}

describe('audit #5: the real wiring of the loadout channel', () => {
  it('C100: a change of shape hands every seat over again at once, inside the 30 s cache', async () => {
    const opts = wire();

    await opts.build(); // the snapshot names the OpenRig seats the loadout channel reads

    const stripped = await opts.loadouts!(false);

    expect(stripped?.loadouts.length).toBeGreaterThan(0);
    stripped!.markSent();
    expect(await opts.loadouts!(false)).toBeNull(); // unchanged and cached: nothing more

    // The hub announced seat-spec: without `.shape(full)` in the wiring this is null for 30 s.
    const full = await opts.loadouts!(true);

    expect(full?.loadouts.map((l) => l.seat)).toEqual(stripped!.loadouts.map((l) => l.seat));
  });

  it('C75: the loadout reader gets the specs keyed by running name, not only the spec name', async () => {
    const next = vi.spyOn(LoadoutReader.prototype, 'next');
    const opts = wire({
      specs: async () => new Map([['starter-template', spec]]),
      launchPaths: () => new Map([['starter', P]]),
    });

    await opts.loadouts!(true);

    const specs = next.mock.calls[0]![1];

    expect(specs.get('starter')).toBe(spec); // the running name finds the spec it was launched from
    expect(specs.get('starter-template')).toBe(spec);
  });
});

describe('audit #5: the rest of the wiring', () => {
  it('a reconnect makes every channel offer its data again', async () => {
    const opts = wire();

    await opts.build();

    const first = await opts.loadouts!(true);

    first!.markSent();
    expect(await opts.loadouts!(true)).toBeNull();
    opts.onConnect!();
    expect(await opts.loadouts!(true)).not.toBeNull();
  });

  it('the account readings come from this Mac’s daemon, and a reconnect sends them again', async () => {
    const opts = wire({ daemonGet: async () => ({ rows: [] }) });
    const first = await opts.accountReadings!();

    expect(first!.push).toMatchObject({ status: 'ok', rows: [] });
    first!.markSent();
    expect(await opts.accountReadings!()).toBeNull();
    opts.onConnect!();
    expect(await opts.accountReadings!()).not.toBeNull();
    expect(await wire({ daemonGet: undefined }).accountReadings!()).toBeNull();
  });

  it('the side channels without a source of their own answer null, never throw', async () => {
    const opts = wire({ specs: undefined, queueBodies: undefined });

    expect(await opts.rigFiles!(new Set())).toBeNull();
    expect(await opts.missionFiles!()).toBeNull();
    expect(await opts.rigSpecs!()).toBeNull();
    expect(await opts.handoffs!()).toBeNull();
    expect(await opts.histories!()).toEqual([]); // no snapshot yet: no seats to read
  });
});
