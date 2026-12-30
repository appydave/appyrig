import { describe, it, expect } from 'vitest';
import { DaemonDataPushSchema, stripFindingReasons, SeatSchema } from '@appydave/shared';
import {
  DaemonDataReader,
  parseLibraryPacks,
  parseLibrarySkills,
  parseLibrarySpecs,
  parseHealthFindings,
  parseSeatDetail,
  parseSettings,
  SETTINGS_ALLOW,
  parseTransitionRow,
  parseWorkflowInstances,
  parseWorkflowSpecs,
} from './index.js';
import { readFixtureJson } from './fixtureSources.js';
import { parseNodes } from './daemon.js';
import { isNotFound, settle } from './daemondata/reads/get.js';

/** A node record shaped like the live 0.6.6 GET /api/rigs/:id/nodes/:logicalId. */
const node = (over: Record<string, unknown> = {}) => ({
  nodeId: 'N1',
  logicalId: 'dev.build',
  resolvedSpecName: 'implementer',
  resolvedSpecVersion: '1.0',
  resolvedSpecHash: 'abc123',
  profile: 'default',
  resumeToken: '1f0a2b3c-4d5e-4f60-8a71-9b2c3d4e5f60',
  resumeCommand: "claude --resume '1f0a2b3c-4d5e-4f60-8a71-9b2c3d4e5f60'",
  recoveryGuidance: {
    summary: 'Try native Claude resume first.',
    commands: ["claude --resume '1f0a2b3c-4d5e-4f60-8a71-9b2c3d4e5f60'"],
    notes: ['fall back to the picker'],
  },
  startupFiles: [
    {
      kind: 'file',
      path: 'guidance/role.md',
      deliveryHint: 'send_text',
      required: true,
      appliesOn: ['fresh_start', 'restore'],
      absolutePath: '/x/guidance/role.md',
    },
  ],
  startupActions: [{ type: 'send_text', phase: 'after_ready', value: 'dev-build@r\nidentity' }],
  installedResources: [{ id: 'shared:openrig-core', category: 'plugin', targetPath: '' }],
  peers: [{ logicalId: 'dev.qa', canonicalSessionName: 'dev-qa@r', runtime: 'claude-code' }],
  recentEvents: [{ type: 'agent.activity', payload: { big: 'x'.repeat(5000) } }],
  transcript: { path: '/Users/x/.openrig/transcripts/t.log' },
  ...over,
});

describe('v2 · seat detail (step 2)', () => {
  it('reduces the node record to the Agent page fields and drops the token, command, events', () => {
    const d = parseSeatDetail(node());

    expect(d.spec).toEqual({
      name: 'implementer',
      version: '1.0',
      profile: 'default',
      hash: 'abc123',
    });
    expect(d.startupFiles).toEqual([
      {
        path: 'guidance/role.md',
        deliveryHint: 'send_text',
        required: true,
        appliesOn: ['fresh_start', 'restore'],
      },
    ]);
    expect(d.startupActions[0]).toMatchObject({ type: 'send_text', phase: 'after_ready' });
    expect(d.peers).toEqual([{ logicalId: 'dev.qa', session: 'dev-qa@r', runtime: 'claude-code' }]);
    expect(d.recoveryNotes).toEqual(['Try native Claude resume first.', 'fall back to the picker']);
    expect(d.installedResources).toEqual([{ id: 'shared:openrig-core', category: 'plugin' }]);

    const wire = JSON.stringify(d);

    expect(wire).not.toContain('a0cf4780');
    expect(wire).not.toContain('transcripts');
    expect(wire).not.toContain('big');
  });

  it('is lenient: a bad field drops that field or row, never the whole detail', () => {
    const d = parseSeatDetail(
      node({
        startupFiles: [{ path: 7 }, 'junk', { path: 'ok.md', required: 'yes', appliesOn: 'x' }],
        peers: 'nope',
        resolvedSpecName: 12,
        recoveryGuidance: 'weird',
        installedResources: [null, { id: 3 }],
      })
    );

    expect(d.startupFiles).toEqual([
      { path: 'ok.md', deliveryHint: null, required: null, appliesOn: [] },
    ]);
    expect(d.peers).toEqual([]);
    expect(d.spec).toMatchObject({ name: null, version: '1.0', hash: 'abc123' });
    expect(d.recoveryNotes).toEqual([]);
    expect(d.installedResources).toEqual([]);
    expect(() => parseSeatDetail('not an object')).toThrow(/object/);
  });

  it('pins each skip and cap rule of the seat-detail rows', () => {
    const d = parseSeatDetail({
      compactSpec: { name: 'compact-name', profile: 'compact-profile' },
      startupFiles: [{ path: '' }, { path: 'a.md', appliesOn: [1, 'x', ...Array(12).fill('y')] }],
      startupActions: ['junk', { phase: 'p' }, { type: 'send_text', value: 5 }],
      peers: [{ canonicalSessionName: 's' }, { logicalId: 'dev.qa' }],
      recoveryGuidance: { summary: 'first', notes: [1, 'second', ...Array(12).fill('n')] },
      installedResources: [{ id: 'r1' }],
    });

    expect(d.spec).toEqual({
      name: 'compact-name',
      version: null,
      profile: 'compact-profile',
      hash: null,
    });
    expect(d.startupFiles).toHaveLength(1);
    expect(d.startupFiles[0]!.appliesOn).toEqual(['x', ...Array(9).fill('y')]);
    expect(d.startupActions).toEqual([{ type: 'send_text', phase: null, text: null }]);
    expect(d.peers).toEqual([{ logicalId: 'dev.qa', session: null, runtime: null }]);
    expect(d.recoveryNotes).toHaveLength(10);
    expect(d.recoveryNotes.slice(0, 2)).toEqual(['first', 'second']);
    expect(d.installedResources).toEqual([{ id: 'r1', category: null }]);
    expect(parseSeatDetail({}).spec).toBeNull();
  });

  it('never lets a secret through the notes or the startup-action text, and the node beats its compact spec', () => {
    const key = 'sk-abcdefghijklmnop1234';
    const d = parseSeatDetail({
      resolvedSpecName: 'own-name',
      compactSpec: { name: 'compact-name' },
      recoveryGuidance: { summary: `use ${key}`, notes: [`ANTHROPIC_API_KEY=${key}`] },
      startupActions: [{ type: 'send_text', value: `export TOKEN=${key}` }],
    });

    expect(d.spec?.name).toBe('own-name');
    expect(JSON.stringify(d)).not.toContain(key);
    expect(d.recoveryNotes).toEqual(['use <REDACTED>', 'ANTHROPIC_API_KEY=<REDACTED>']);
    expect(d.startupActions[0]!.text).toBe('export TOKEN=<REDACTED>');
  });

  const T = { seat: 'dev-build@r', rigId: 'RIG1', logicalId: 'dev.build' };
  const reader = (get: (p: string) => Promise<unknown>, log: (l: string) => void = () => {}) => {
    let t = 1_000_000;
    const r = new DaemonDataReader('m4', get, { now: () => t, log, kinds: ['seatdetail'] });

    return { r, tick: (ms: number) => (t += ms) };
  };

  it('reads each OpenRig seat once, validates the push, and only resends what changed', async () => {
    const paths: string[] = [];
    const { r, tick } = reader(async (p) => {
      paths.push(p);

      return node();
    });
    const first = await r.next([T]);

    expect(paths).toEqual(['/api/rigs/RIG1/nodes/dev.build']);
    expect(first!.pushes).toHaveLength(1);
    expect(DaemonDataPushSchema.safeParse(first!.pushes[0]).success).toBe(true);
    expect(first!.pushes[0]).toMatchObject({
      kind: 'seatdetail',
      key: 'dev-build@r',
      machineId: 'm4',
      status: 'ok',
    });
    // not accepted yet: it is offered again after the interval
    tick(61_000);

    const again = await r.next([T]);

    expect(again!.pushes).toHaveLength(1);
    again!.markSent();
    tick(61_000);
    expect(await r.next([T])).toBeNull(); // unchanged since the hub accepted it
    tick(61_000);
    r.reset(); // a reconnect: the hub may have restarted
    expect(await r.next([T])).not.toBeNull();
  });

  it('a 404 on ONE seat is not-found (the route exists); a 404 on the route itself is unsupported', async () => {
    const { r } = reader(async (p) => {
      if (p.endsWith('/nodes/dev.build')) {
        throw new Error(`GET ${p} -> HTTP 404`);
      }

      return [];
    });
    const p = await r.next([T]);

    expect(p!.pushes[0]).toMatchObject({ status: 'not-found', data: null, key: 'dev-build@r' });
    expect(DaemonDataPushSchema.safeParse(p!.pushes[0]).success).toBe(true);
  });

  it('a seat dropped from one snapshot is sent again when it returns, with no reconnect', async () => {
    const { r, tick } = reader(async () => node());
    const p = await r.next([T]);

    p!.markSent();
    tick(61_000);
    expect(await r.next([T])).toBeNull(); // unchanged since the hub accepted it
    // the build that drops the rig (a partial daemon read) also forgets what was sent for it
    r.forgetSeatsNotIn(new Set());
    tick(61_000);

    const back = await r.next([T]); // the rig is back in the next snapshot

    expect(back!.pushes[0]).toMatchObject({ kind: 'seatdetail', key: 'dev-build@r' });
    back!.markSent();
    // seats still listed are left alone
    r.forgetSeatsNotIn(new Set([T.seat]));
    tick(61_000);
    expect(await r.next([T])).toBeNull();
  });

  it('a payload the pusher skipped is not recorded as sent, so it is offered again', async () => {
    const { r, tick } = reader(async () => node());
    const p = await r.next([T]);

    p!.markSkipped!(p!.pushes[0]!);
    p!.markSent();
    tick(61_000);
    expect((await r.next([T]))!.pushes).toHaveLength(1);
  });

  it('only a seat-detail push has a key; every other kind must have the empty key', () => {
    const settings = {
      kind: 'settings',
      machineId: 'm4',
      collectedAt: '2026-10-18T12:00:00.000Z',
      status: 'ok',
      reason: null,
      key: '',
      data: { settings: {}, withheld: 0, pathsHidden: 0 },
    };

    expect(DaemonDataPushSchema.safeParse(settings).success).toBe(true);
    expect(DaemonDataPushSchema.safeParse({ ...settings, key: 'dev-build@r' }).success).toBe(false);
    expect(
      DaemonDataPushSchema.safeParse({
        kind: 'seatdetail',
        machineId: 'm4',
        collectedAt: '2026-10-18T12:00:00.000Z',
        status: 'not-found',
        reason: null,
        key: '',
        data: null,
      }).success
    ).toBe(false);
  });

  it('a 404 on every seat AND the route probe is pushed as unsupported (never as none)', async () => {
    const { r } = reader(async () => {
      throw new Error('GET /api/rigs/RIG1/nodes/dev.build -> HTTP 404');
    });
    const p = await r.next([T]);

    expect(p!.pushes[0]).toMatchObject({ status: 'unsupported', data: null });
  });

  it('a failing endpoint sends nothing for it, logs once, and recovers quietly', async () => {
    const lines: string[] = [];
    let healthy = false;
    const { r, tick } = reader(
      async () => {
        if (!healthy) {
          throw new Error('boom');
        }

        return node();
      },
      (l) => lines.push(l)
    );

    expect(await r.next([T])).toBeNull();
    tick(61_000);
    expect(await r.next([T])).toBeNull();
    tick(61_000);
    expect(await r.next([T])).toBeNull();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/seat detail unreadable/);
    healthy = true;
    tick(61_000);
    expect((await r.next([T]))!.pushes).toHaveLength(1);
    expect(lines).toHaveLength(1);
  });

  it('a seat whose read throws a plain string is reported by that text, not "undefined"', async () => {
    const lines: string[] = [];
    const { r } = reader(
      async () => {
        throw 'node-route-boom';
      },
      (l) => lines.push(l)
    );

    expect(await r.next([T])).toBeNull();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(`first ${T.seat}: node-route-boom`);
  });

  it('one bad seat does not stop the others', async () => {
    const { r } = reader(async (p) => {
      if (p.includes('bad')) {
        throw new Error('HTTP 500');
      }

      return node();
    });
    const p = await r.next([
      { seat: 'a@r', rigId: 'R', logicalId: 'a' },
      { seat: 'bad@r', rigId: 'R', logicalId: 'bad' },
      { seat: 'c@r', rigId: 'R', logicalId: 'c' },
    ]);

    expect(p!.pushes.map((x) => x.key)).toEqual(['a@r', 'c@r']);
  });
});

describe('v2 · old hub compatibility', () => {
  it('a seat with no new data validates against the OLD seat shape', () => {
    const raw = readFixtureJson(
      'roamy--api-rig-kernel-01M4B5W1CNTZHHD8SY77Y03229-nodes.json'
    ) as Record<string, unknown>[];
    const bare = raw.map((n) => ({ ...n, tmuxAttachCommand: null }));
    const OldSeat = SeatSchema.omit({ tmuxAttachCommand: true });

    for (const s of parseNodes(bare)) {
      expect(OldSeat.safeParse(s).success).toBe(true);
    }
  });
});

// ── step 3: library ─────────────────────────────────────────────────────────────────────────────

const specRows = [
  {
    id: 'e9aebbf1794477cc',
    kind: 'agent',
    name: 'vault-specialist',
    version: '1.0',
    sourceType: 'builtin',
    sourcePath: '/opt/openrig/agents/apps/vault-specialist/agent.yaml',
    relativePath: 'agents/apps/vault-specialist/agent.yaml',
    updatedAt: '2026-10-11T11:19:10.586Z',
    summary: 'Vault specialist agent',
  },
  {
    id: 'workflow:basic-loop:1',
    kind: 'workflow',
    name: 'basic-loop',
    version: '1',
    sourceType: 'builtin',
    rolesCount: 3,
    stepsCount: 4,
    terminalTurnRule: 'hot_potato',
    targetRig: 'conveyor',
    isBuiltIn: true,
    status: 'valid',
  },
];
const skillRows = [
  {
    id: 'openrig-managed:process/agent-browser',
    name: 'agent-browser',
    source: 'openrig-managed',
    files: [
      { name: 'SKILL.md', path: 'SKILL.md', size: 16560 },
      { name: 'OPENRIG.md', path: 'OPENRIG.md', size: 2454 },
    ],
    absolutePath: '/opt/openrig/skills/process/agent-browser',
  },
];
const packRows = [
  {
    id: 'context-pack:skills/process/agent-browser',
    kind: 'context-pack',
    name: 'agent-browser',
    version: '0.6.6',
    purpose: 'Browser automation CLI',
    taxonomy: 'skills',
    sourceType: 'builtin',
    sourcePath: '/opt/openrig/context-packs/agent-browser',
    manifestEstimatedTokens: 1200,
    derivedEstimatedTokens: 900,
    files: [],
  },
];

describe('v2 · library (step 3)', () => {
  it('maps specs, skills and packs to rows; facts are primitives only; file text is never read', () => {
    const specs = parseLibrarySpecs(specRows);

    expect(specs[1]).toMatchObject({
      id: 'workflow:basic-loop:1',
      kind: 'workflow',
      facts: {
        rolesCount: 3,
        stepsCount: 4,
        terminalTurnRule: 'hot_potato',
        targetRig: 'conveyor',
        isBuiltIn: true,
      },
    });
    expect(specs[0]).toMatchObject({
      path: '/opt/openrig/agents/apps/vault-specialist/agent.yaml',
      facts: {},
    });

    const skills = parseLibrarySkills(skillRows);

    expect(skills[0]).toMatchObject({
      kind: 'skill',
      sourceType: 'openrig-managed',
      facts: { fileCount: 2, totalBytes: 19014 },
      files: [
        { name: 'SKILL.md', size: 16560 },
        { name: 'OPENRIG.md', size: 2454 },
      ],
    });
    expect(parseLibraryPacks(packRows)[0]).toMatchObject({
      summary: 'Browser automation CLI',
      facts: { taxonomy: 'skills', tokens: 1200 },
    });
  });

  it('is lenient: rows without an id or name, or of the wrong type, are skipped; an envelope works', () => {
    expect(
      parseLibrarySpecs([{ id: 1, name: 'x' }, 'junk', null, { id: 'a', name: 'b' }])
    ).toHaveLength(1);
    expect(parseLibrarySpecs({ specs: specRows })).toHaveLength(2);
    expect(() => parseLibrarySpecs('nope')).toThrow(/array/);

    const many = Array.from({ length: 500 }, (_, i) => ({ id: `i${i}`, name: `n${i}` }));

    expect(parseLibrarySpecs(many)).toHaveLength(300);
  });

  const libraryReader = (routes: Record<string, unknown>, log: (l: string) => void = () => {}) => {
    const seen: string[] = [];
    const r = new DaemonDataReader(
      'm4',
      async (p) => {
        seen.push(p);

        const v = routes[p];

        if (v instanceof Error) {
          throw v;
        }

        if (v === undefined) {
          throw new Error(`GET ${p} -> HTTP 404`);
        }

        return v;
      },
      { now: () => 5_000_000, log, kinds: ['library'] }
    );

    return { r, seen };
  };

  const only = (p: Awaited<ReturnType<DaemonDataReader['next']>>, kind: string) =>
    p?.pushes.find((x) => x.kind === kind);

  it('pushes the three lists with the OpenRig version, reading GET routes only', async () => {
    const { r, seen } = libraryReader({
      '/api/specs/library': specRows,
      '/api/skills/library': skillRows,
      '/api/context-packs/library': packRows,
      '/healthz': { semver: '0.6.6' },
    });
    const push = only(await r.next([]), 'library');

    expect(DaemonDataPushSchema.safeParse(push).success).toBe(true);
    expect(push).toMatchObject({ status: 'ok', key: '', data: { openrigVersion: '0.6.6' } });
    expect(seen.sort()).toEqual([
      '/api/context-packs/library',
      '/api/skills/library',
      '/api/specs/library',
      '/healthz',
    ]);
    for (const p of seen) {
      expect(p).toMatch(/^\/(api\/|healthz)/);
    }
  });

  it('a list that cannot be read is null (not empty) and the others still go; logged once', async () => {
    const lines: string[] = [];
    const { r } = libraryReader(
      {
        '/api/specs/library': specRows,
        '/api/skills/library': new Error('boom'),
        '/api/context-packs/library': { not: 'a list' },
      },
      (l) => lines.push(l)
    );
    const push = only(await r.next([]), 'library') as {
      data: { specs: unknown[]; skills: unknown; contextPacks: unknown };
    };

    expect(push.data.specs).toHaveLength(2);
    expect(push.data.skills).toBeNull();
    expect(push.data.contextPacks).toBeNull();
    expect(lines).toHaveLength(2);
  });

  it('all routes 404 = unsupported; all failing otherwise = nothing sent, logged once', async () => {
    const a = libraryReader({});

    expect(only(await a.r.next([]), 'library')).toMatchObject({
      status: 'unsupported',
      data: null,
    });

    const lines: string[] = [];
    const b = libraryReader(
      {
        '/api/specs/library': new Error('HTTP 500'),
        '/api/skills/library': new Error('HTTP 500'),
        '/api/context-packs/library': new Error('HTTP 500'),
      },
      (l) => lines.push(l)
    );

    expect(await b.r.next([])).toBeNull();
    expect(lines).toEqual([expect.stringMatching(/library unreadable/)]);
  });
});

// ── step 4: queue transitions ───────────────────────────────────────────────────────────────────

/** A fake daemon holding `n` transitions (ids 1..n) that serves the telemetry envelope in pages. */
function fakeTelemetry(opts: { n: number; boot?: string }) {
  let n = opts.n;
  let boot = opts.boot ?? 'boot-1';
  const calls: string[] = [];
  const cursorOf = (last: number) =>
    Buffer.from(JSON.stringify({ boot, last })).toString('base64url');
  const get = async (path: string) => {
    calls.push(path);

    const url = new URL(path, 'http://x');
    const limit = Number(url.searchParams.get('limit'));

    if (!(limit >= 1 && limit <= 128)) {
      throw new Error('GET -> HTTP 400');
    }

    const start = url.searchParams.get('start');
    const cursor = url.searchParams.get('cursor');

    if (start && cursor) {
      throw new Error('GET -> HTTP 400');
    }

    let after = 0;

    if (cursor) {
      const c = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as {
        boot: string;
        last: number;
      };

      if (c.boot !== boot) {
        throw new Error('GET -> HTTP 400');
      }

      after = c.last;
    }

    const ids = Array.from({ length: n }, (_, i) => i + 1)
      .filter((i) => i > after)
      .slice(0, limit);
    const last = ids.length ? ids[ids.length - 1]! : after;

    return {
      schemaVersion: 1,
      source: { hostId: 'host-1', bootEpoch: boot },
      rows: ids.map((i) => ({
        transitionId: String(i),
        qitemId: `q-${Math.ceil(i / 2)}`,
        originalTimestamp: new Date(Date.UTC(2026, 9, 11, 12, 0, i)).toISOString(),
        state: i % 2 ? 'pending' : 'done',
        actorSession: 'a@r',
        closureReason: i % 2 ? null : 'no-follow-on',
        closureTarget: null,
      })),
      page: {
        hasMore: last < n,
        nextCursor: cursorOf(last),
        retainedHighWatermark: String(n),
      },
    };
  };

  return {
    get,
    calls,
    grow: (k: number) => (n += k),
    newBoot: (b: string) => {
      boot = b;
      n = 5;

      return n;
    },
  };
}

describe('v2 · queue transitions (step 4)', () => {
  const trReader = (get: (p: string) => Promise<unknown>, log: (l: string) => void = () => {}) => {
    let t = 9_000_000;

    return {
      r: new DaemonDataReader('m4', get, { now: () => t, log, kinds: ['transitions'] }),
      tick: (ms = 21_000) => (t += ms),
    };
  };

  const data = (p: Awaited<ReturnType<DaemonDataReader['next']>>) =>
    (p!.pushes[0] as { data: { rows: { id: string }[]; retained: number; truncated: boolean } })
      .data;

  it('parses a row leniently: ids may be numbers, bad rows are skipped', () => {
    expect(
      parseTransitionRow({
        transitionId: 7,
        qitemId: 'q',
        createdAt: '2026-10-11T12:00:00Z',
        state: 's',
      })
    ).toMatchObject({ id: '7', at: '2026-10-11T12:00:00.000Z' });
    expect(parseTransitionRow({ transitionId: 7 })).toBeNull();
    expect(parseTransitionRow('x')).toBeNull();
    expect(
      parseTransitionRow({
        transitionId: 'x'.repeat(40),
        qitemId: 'q',
        createdAt: '2026-10-11T12:00:00Z',
        state: 's',
      })
    ).toBeNull();
  });

  describe('parseTransitionRow, each way a row is kept or dropped', () => {
    const good = {
      transitionId: 'tr-1',
      qitemId: 'q',
      state: 's',
      createdAt: '2026-10-11T12:00:00Z',
    };
    const row = (over: object) => parseTransitionRow({ ...good, ...over });

    it('keeps a string id trimmed, a number id as text, and nothing else as an id', () => {
      expect(row({ transitionId: '  tr-9 ' })?.id).toBe('tr-9');
      expect(row({ transitionId: 42 })?.id).toBe('42');
      expect(row({ transitionId: '   ' })).toBeNull();
      expect(row({ transitionId: null })).toBeNull();
      expect(row({ transitionId: true })).toBeNull();
      expect(row({ transitionId: undefined })).toBeNull();
    });

    it('keeps an id of 30 characters and drops one of 31', () => {
      expect(row({ transitionId: 'x'.repeat(30) })?.id).toHaveLength(30);
      expect(row({ transitionId: 'x'.repeat(31) })).toBeNull();
    });

    it('needs a qitem id and a state', () => {
      expect(row({ qitemId: undefined })).toBeNull();
      expect(row({ qitemId: '' })).toBeNull();
      expect(row({ state: undefined })).toBeNull();
      expect(row({ state: '' })).toBeNull();
    });

    it('needs a time that parses: originalTimestamp first, createdAt when it is absent', () => {
      expect(row({ createdAt: 'not a date' })).toBeNull();
      expect(row({ createdAt: undefined })).toBeNull();
      expect(row({ originalTimestamp: '2026-01-02T03:04:05Z' })?.at).toBe(
        '2026-01-02T03:04:05.000Z'
      );
      expect(row({ originalTimestamp: undefined })?.at).toBe('2026-10-11T12:00:00.000Z');
      // A present but unparseable originalTimestamp does not fall back to createdAt.
      expect(row({ originalTimestamp: 'bad' })).toBeNull();
    });

    it('carries the actor and the closure fields, null when absent', () => {
      expect(row({})).toMatchObject({ actor: null, closureReason: null, closureTarget: null });
      expect(
        row({ actorSession: 'a@r', closureReason: 'denied', closureTarget: 'b@r' })
      ).toMatchObject({ actor: 'a@r', closureReason: 'denied', closureTarget: 'b@r' });
    });

    it('redacts the free-text fields (actor, closure reason and target) and leaves the enums alone (audit #25)', () => {
      const ghp = 'ghp_' + 'a1B2c3D4e5F6g7H8';
      const out = row({
        state: 'closed',
        actorSession: `ops@r password: hunter2hunter2`,
        closureReason: `denied, token ${ghp}`,
        closureTarget: `deploy@r Bearer abcdefgh12345678`,
      });

      expect(out?.actor).not.toContain('hunter2hunter2');
      expect(out?.closureReason).not.toContain(ghp);
      expect(out?.closureTarget).not.toContain('abcdefgh12345678');
      expect(out?.closureReason).toContain('denied');
      // fixed values pass through untouched
      expect(out?.state).toBe('closed');
      expect(row({ closureReason: 'no-follow-on', closureTarget: 'b@r' })).toMatchObject({
        closureReason: 'no-follow-on',
        closureTarget: 'b@r',
      });
    });
  });

  it('pages from start=retained, then continues from the cursor and reads only what is new', async () => {
    const d = fakeTelemetry({ n: 300 });
    const { r, tick } = trReader(d.get);
    const first = await r.next([]);

    expect(data(first).rows).toHaveLength(300);
    expect(data(first).retained).toBe(300);
    expect(DaemonDataPushSchema.safeParse(first!.pushes[0]).success).toBe(true);
    expect(d.calls[0]).toContain('start=retained');
    expect(d.calls.slice(1).every((c) => c.includes('cursor=') && !c.includes('start='))).toBe(
      true
    );
    expect(d.calls.every((c) => c.includes('limit=128'))).toBe(true);
    first!.markSent();
    d.grow(3);
    tick();

    const second = await r.next([]);

    expect(data(second).rows).toHaveLength(303);
    expect(data(second).rows.at(-1)!.id).toBe('303');
    expect(d.calls.at(-1)).not.toContain('start=');
    second!.markSent();
    tick();
    expect(await r.next([])).toBeNull(); // nothing new since the hub accepted it
  });

  it('keeps only the newest 1000 rows and says it was cut', async () => {
    const d = fakeTelemetry({ n: 1300 });
    const { r } = trReader(d.get);
    const p = await r.next([]); // 11 pages of 128 in one round

    expect(data(p).rows).toHaveLength(1000);
    expect(data(p).rows[0]!.id).toBe('301');
    expect(data(p).rows.at(-1)!.id).toBe('1300');
    expect(data(p).truncated).toBe(true);
    expect(data(p).retained).toBe(1300);
  });

  it('a rejected cursor (daemon history reset) starts over from the retained start, logged once', async () => {
    const d = fakeTelemetry({ n: 10 });
    const lines: string[] = [];
    const { r, tick } = trReader(d.get, (l) => lines.push(l));

    (await r.next([]))!.markSent();
    d.newBoot('boot-2');
    tick();
    expect(await r.next([])).toBeNull(); // the old cursor is refused: nothing sent, state dropped
    expect(lines).toHaveLength(1);
    tick();

    const p = await r.next([]);

    expect(data(p).rows).toHaveLength(5); // the new history only, not appended to the old
    expect(d.calls.at(-1)).toContain('start=retained'); // the restart read
    expect(lines).toHaveLength(1);
  });

  /**
   * OpenRig's own reply to a bookmark from before a restart (domain/finite-telemetry.ts): HTTP 200,
   * no rows, no next cursor, and a restart cursor that sits at the NEWEST row.
   */
  const resetReply = (boot: string, high: number) => ({
    schemaVersion: 1,
    stream: 'queue-transitions',
    source: { hostId: 'host-1', bootEpoch: boot, sequenceSpaceId: null },
    rows: [],
    page: {
      lastScanned: String(high),
      retainedHighWatermark: String(high),
      hasMore: false,
      nextCursor: null,
      restartCursor: 'restart-at-the-newest-row',
    },
    coverage: {
      status: 'unavailable',
      gaps: [{ code: 'boot_boundary_history_unverified' }],
      gapCount: 1,
    },
  });

  it('a 200 reply with a restart cursor and no next one starts again from the oldest kept row', async () => {
    let d = fakeTelemetry({ n: 10 });
    let restarted = false;
    const calls: string[] = [];
    const { r, tick } = trReader(async (p) => {
      calls.push(p);

      return restarted && p.includes('cursor=') ? resetReply('boot-2', 10) : d.get(p);
    });

    (await r.next([]))!.markSent();
    // OpenRig restarts: a new boot holding the same history, and the held bookmark is dead
    restarted = true;
    d = fakeTelemetry({ n: 12 });
    d.newBoot('boot-2');
    d.grow(7);
    tick();

    const before = calls.length;
    const p = await r.next([]);

    expect(data(p).rows).toHaveLength(12);
    expect(data(p).rows[0]!.id).toBe('1');
    expect(calls.slice(before)).toEqual([
      expect.stringContaining('cursor='),
      expect.stringContaining('start=retained'),
    ]);
    expect(calls.join()).not.toContain('restart-at-the-newest-row');
  });

  it('a caught-up feed on a healthy OpenRig never starts again', async () => {
    const d = fakeTelemetry({ n: 10 });
    const { r, tick } = trReader(d.get);

    (await r.next([]))!.markSent();
    for (let round = 0; round < 3; round++) {
      tick();
      expect(await r.next([])).toBeNull();
    }

    expect(d.calls.filter((c) => c.includes('start=retained'))).toHaveLength(1);
    expect(d.calls).toHaveLength(4);
  });

  it('L1: retained is the daemon high-water mark, not rows read', async () => {
    const d = fakeTelemetry({ n: 300 });
    const { r } = trReader(d.get);
    const p = await r.next([]);

    expect(data(p).retained).toBe(300);
  });

  it('truncated compares rows read with rows held, not ids with rows', async () => {
    // the daemon pruned its history: high-water mark 900 but only 10 rows exist
    const { r } = trReader(async () => ({
      source: { hostId: 'h', bootEpoch: 'b' },
      rows: Array.from({ length: 10 }, (_, i) => ({
        transitionId: String(891 + i),
        qitemId: 'q',
        originalTimestamp: `2026-10-11T12:00:0${i}.000Z`,
        state: 's',
      })),
      page: { hasMore: false, nextCursor: 'c', retainedHighWatermark: '900' },
    }));
    const p = await r.next([]);

    expect(data(p)).toMatchObject({ retained: 900, truncated: false });
    expect(data(p).rows).toHaveLength(10);
  });

  it('L2: a row that arrives on two pages is held once', async () => {
    const row = (i: number) => ({
      transitionId: String(i),
      qitemId: 'q',
      originalTimestamp: `2026-10-11T12:00:0${i}.000Z`,
      state: 's',
    });
    let n = 0;
    const { r } = trReader(async () => {
      n += 1;

      return {
        source: { hostId: 'h', bootEpoch: 'b' },
        rows: n === 1 ? [row(1), row(2)] : [row(2), row(3)],
        page: { hasMore: n === 1, nextCursor: 'c' + n },
      };
    });
    const p = await r.next([]);

    expect(data(p).rows.map((x) => x.id)).toEqual(['1', '2', '3']);
  });

  it('M3: a timeout or 5xx keeps the rows and cursor; only a rejected cursor starts over', async () => {
    const d = fakeTelemetry({ n: 10 });
    let down: string | null = null;
    const lines: string[] = [];
    const { r, tick } = trReader(
      async (p) => {
        if (down) {
          throw new Error(down);
        }

        return d.get(p);
      },
      (l) => lines.push(l)
    );

    (await r.next([]))!.markSent();
    d.grow(2);
    for (const err of ['GET x -> HTTP 503', 'daemon timed out after 8000ms', 'GET x -> HTTP 500']) {
      down = err;
      tick();
      expect(await r.next([])).toBeNull();
    }

    expect(lines).toHaveLength(1); // logged once
    down = null;
    tick();

    const p = await r.next([]);

    expect(data(p).rows).toHaveLength(12); // nothing was thrown away, and it continued from the cursor
    expect(d.calls.at(-1)).toContain('cursor=');
    expect(d.calls.filter((c) => c.includes('start=retained'))).toHaveLength(1);
    // a 410 naming the cursor is a rejection: start over
    down = 'GET x -> HTTP 410';
    tick();
    expect(await r.next([])).toBeNull();
    down = null;
    tick();

    const again = await r.next([]);

    expect(d.calls.at(-1)).toContain('start=retained');
    expect(data(again).rows).toHaveLength(12);
  });

  it('a rejected cursor thrown as a plain string starts over, same as an Error', async () => {
    const d = fakeTelemetry({ n: 10 });
    let down: unknown = null;
    const { r, tick } = trReader(async (p) => {
      if (down) {
        throw down;
      }

      return d.get(p);
    });

    (await r.next([]))!.markSent();
    d.grow(2);
    down = 'GET x -> HTTP 410';
    tick();
    expect(await r.next([])).toBeNull();
    down = null;
    tick();
    await r.next([]);
    expect(d.calls.at(-1)).toContain('start=retained');
  });

  it('404 is unsupported, never none', async () => {
    const { r } = trReader(async () => {
      throw new Error('GET /api/telemetry/v1/queue-transitions -> HTTP 404');
    });

    expect((await r.next([]))!.pushes[0]).toMatchObject({
      kind: 'transitions',
      status: 'unsupported',
    });
  });
});

// ── step 5: workflows, health findings, settings ────────────────────────────────────────────────

describe('v2 · workflows (step 5)', () => {
  it('redacts the workflow rule text, keeps the names (audit #25)', () => {
    const [spec] = parseWorkflowSpecs({
      specs: [
        {
          name: 'basic-loop',
          targetRig: 'build@r',
          purpose: 'p',
          terminalTurnRule: 'hot_potato; api_key=sk-' + 'A1b2C3d4E5f6G7h8I9',
        },
      ],
    });

    expect(spec?.terminalTurnRule).not.toContain('A1b2C3d4E5f6G7h8I9');
    expect(spec?.terminalTurnRule).toContain('hot_potato');
    expect(spec).toMatchObject({ name: 'basic-loop', targetRig: 'build@r' });
  });

  it('parses specs and instances leniently', () => {
    expect(
      parseWorkflowSpecs({
        specs: [
          {
            name: 'basic-loop',
            version: 1,
            purpose: 'Walk a packet',
            targetRig: 'conveyor',
            coordinationTerminalTurnRule: 'hot_potato',
            isBuiltIn: true,
          },
          { name: 7 },
          'junk',
        ],
      })
    ).toEqual([
      {
        name: 'basic-loop',
        version: '1',
        purpose: 'Walk a packet',
        targetRig: 'conveyor',
        terminalTurnRule: 'hot_potato',
        isBuiltIn: true,
      },
    ]);
    expect(
      parseWorkflowInstances([
        {
          instanceId: 'wf-1',
          workflowName: 'basic-loop',
          workflowVersion: 1,
          status: 'active',
          currentStepId: 's2',
          hopCount: 3,
          createdAt: '2026-10-18T00:00:00Z',
          deadline: { state: 'healthy' },
        },
        { status: 'active' },
        { instanceId: 'wf-2', hopCount: 'many' },
      ])
    ).toMatchObject([
      { instanceId: 'wf-1', workflowVersion: '1', hopCount: 3, deadlineState: 'healthy' },
      { instanceId: 'wf-2', hopCount: null },
    ]);
  });

  it('an empty instance list is read-and-empty; an unreadable one is null', async () => {
    const lines: string[] = [];
    const r = new DaemonDataReader(
      'm4',
      async (p) => {
        if (p === '/api/workflow/specs') {
          return { specs: [{ name: 'basic-loop' }] };
        }

        throw new Error('HTTP 500');
      },
      { now: () => 1, log: (l) => lines.push(l), kinds: ['workflows'] }
    );
    const a = (await r.next([]))!.pushes[0] as { data: { specs: unknown[]; instances: unknown } };

    expect(a.data.specs).toHaveLength(1);
    expect(a.data.instances).toBeNull();

    const b = new DaemonDataReader(
      'm4',
      async (p) => (p === '/api/workflow/specs' ? { specs: [] } : []),
      { now: () => 1, kinds: ['workflows'] }
    );

    expect((await b.next([]))!.pushes[0]).toMatchObject({ data: { specs: [], instances: [] } });
  });
});

describe('v2 · health findings (step 5)', () => {
  const live = {
    '/api/health': {
      schema: 'openrig.health-list/v0alpha1',
      total: 0,
      truncated: false,
      records: [],
      coverage: [
        {
          source: 'passive-ceremony',
          unit: 'handoff families',
          total: 0,
          evaluated: 0,
          omitted: 0,
          partial: false,
          evaluatedAt: '2026-10-18T12:04:24.727Z',
        },
      ],
    },
    '/api/health-diagnosis/policy': {
      policy: {
        disabledDetectors: [],
        thresholds: { ceremonyTransitions: 20, ceremonyRatio: 12 },
        diagnosis: { enabled: false, detectors: ['process.ceremony-amplification'] },
      },
    },
    '/api/health-summary/context': { total: 25, critical: 0, warning: 0, stale: 23 },
    '/api/restore-check': {
      verdict: 'not_restorable',
      counts: { red: 13, yellow: 14, green: 141 },
    },
    '/healthz': { semver: '0.6.6', commit: 'abc', eventLoop: { lagP99Ms: 17.0 } },
  } as Record<string, unknown>;

  const healthReader = (routes: Record<string, unknown>, log: (l: string) => void = () => {}) =>
    new DaemonDataReader(
      'm4',
      async (p) => {
        const v = routes[p];

        if (v instanceof Error) {
          throw v;
        }

        if (v === undefined) {
          throw new Error(`GET ${p} -> HTTP 404`);
        }

        return v;
      },
      { now: () => 1, log, kinds: ['health'] }
    );

  it('carries findings with coverage and policy, so empty is not read as healthy', async () => {
    const push = (await healthReader(live).next([]))!.pushes[0]!;

    expect(DaemonDataPushSchema.safeParse(push).success).toBe(true);
    expect(push).toMatchObject({
      kind: 'health',
      status: 'ok',
      data: {
        findings: [],
        findingsTotal: 0,
        coverage: [{ source: 'passive-ceremony', evaluated: 0, partial: false }],
        policy: { diagnosisEnabled: false, thresholds: { ceremonyTransitions: 20 } },
        contextSummary: { total: 25, stale: 23 },
        restore: { verdict: 'not_restorable', red: 13, green: 141 },
        daemon: { semver: '0.6.6', eventLoopLagP99Ms: 17 },
      },
    });
  });

  it('carries what each finding is about, and drops it for a hub that cannot take it', async () => {
    const record = {
      id: 'made-up-1',
      summary: 'A made-up mismatch',
      scope: { type: 'seat', rigId: 'rig-made-up', seatId: 'node-made-up' },
      status: 'active',
      startedAt: '2026-10-18T09:00:00.000Z',
      lastObservedAt: '2026-10-18T10:00:00.000Z',
      explanation: 'It differs.',
      suggestedInspection: 'Read it.',
    };
    const health = { records: [record, { id: 'made-up-2' }], coverage: [] };
    const push = (await healthReader({ ...live, '/api/health': health }).next([]))!.pushes[0]!;

    expect(DaemonDataPushSchema.safeParse(push).success).toBe(true);
    expect(push).toMatchObject({
      data: {
        findings: [
          { scope: record.scope, evaluatedAt: record.lastObservedAt, explanation: 'It differs.' },
          { scope: null, status: null },
        ],
      },
    });

    const old = stripFindingReasons(push);

    expect(DaemonDataPushSchema.safeParse(old).success).toBe(true);
    expect(Object.keys((old.data as { findings: object[] }).findings[0]!)).toEqual([
      'id',
      'detector',
      'severity',
      'summary',
      'evaluatedAt',
    ]);
  });

  it('a part that cannot be read is null (not empty) and logged once; the rest still goes', async () => {
    const lines: string[] = [];
    const push = (await healthReader(
      { ...live, '/api/health': new Error('HTTP 500'), '/api/restore-check': { weird: 1 } },
      (l) => lines.push(l)
    ).next([]))!.pushes[0] as { data: Record<string, unknown> };

    expect(push.data.findings).toBeNull();
    expect(push.data.coverage).toEqual([]);
    expect(push.data.restore).toMatchObject({ verdict: null, red: null });
    expect(push.data.policy).not.toBeNull();
    expect(lines).toEqual([expect.stringMatching(/health findings unreadable/)]);
  });

  it('every route 404 = unsupported', async () => {
    expect((await healthReader({}).next([]))!.pushes[0]).toMatchObject({
      kind: 'health',
      status: 'unsupported',
      data: null,
    });
  });

  it('records are read leniently', () => {
    const f = parseHealthFindings({
      records: [
        { id: 'f1', detector: 'context.pressure', severity: 'warning', summary: 'high' },
        { findingId: 'f2', title: 'T' },
        'junk',
        {},
      ],
    });

    expect(f.findings!.map((x) => [x.id, x.detector, x.summary])).toEqual([
      ['f1', 'context.pressure', 'high'],
      ['f2', null, 'T'],
      ['finding-3', null, null],
    ]);
  });
});

describe('v2 · settings (step 5)', () => {
  const config = {
    settings: {
      'daemon.port': { value: 7433, source: 'env', defaultValue: 7433 },
      'db.path': {
        value: '/Users/x/.openrig/openrig.sqlite',
        source: 'env',
        defaultValue: '/Users/x/.openrig/openrig.sqlite',
      },
      'workspace.root': {
        value: '/Users/x/.openrig/workspace',
        source: 'file',
        defaultValue: '/Users/x/w',
      },
      'files.allowlist': { value: '/a,/b', source: 'file', defaultValue: '' },
      'recovery.provider_auth_env_allowlist': {
        value: ['ANTHROPIC_API_KEY'],
        source: 'default',
        defaultValue: [],
      },
      'health.context_pressure.warning_percent': { value: 95, source: 'default', defaultValue: 95 },
      'queue.stuck_sweep_interval_seconds': { value: 600, source: 'file', defaultValue: 300 },
      'queue.api_key_hint': { value: 'sk-secret', source: 'file', defaultValue: '' },
      // a key a newer OpenRig adds is withheld until it is listed: no prefix allowlist
      'queue.brand_new_thing': { value: 1, source: 'file', defaultValue: 0 },
      'policies.claude_compaction.message_inline': {
        value: 'Read the skill',
        source: 'file',
        defaultValue: '',
      },
      'feed.subscriptions.approvals': {
        value: '/Users/x/feed',
        source: 'file',
        defaultValue: true,
      },
      'retention.transitions_days': { value: { a: 1 }, source: 'default', defaultValue: null },
      'ui.timezone': { value: 'America/Los_Angeles', source: 'default', defaultValue: 'UTC' },
      'queue.wake_retry_cap': { value: undefined, source: 'default' },
    },
  };

  it('forwards only exact allowlisted keys, hides path-like values, withholds the rest', () => {
    const s = parseSettings(config);

    expect(Object.keys(s.settings).sort()).toEqual([
      'daemon.port',
      'feed.subscriptions.approvals',
      'health.context_pressure.warning_percent',
      'queue.stuck_sweep_interval_seconds',
      'retention.transitions_days',
      'ui.timezone',
    ]);
    expect(s.settings['daemon.port']).toEqual({ value: 7433, source: 'env', defaultValue: 7433 });
    expect(s.settings['feed.subscriptions.approvals']!.value).toBe('(path hidden)');
    // db.path, workspace.root, files.allowlist, recovery.*, api_key_hint, brand_new_thing, message_inline
    expect(s.withheld).toBe(7);
    expect(s.pathsHidden).toBe(1);

    const wire = JSON.stringify(s);

    for (const bad of [
      '/Users/x',
      'sk-secret',
      'ANTHROPIC_API_KEY',
      'openrig.sqlite',
      'Read the skill',
    ]) {
      expect(wire).not.toContain(bad);
    }
  });

  it('every allowlisted key is forwarded, and none looks like a path, file, instruction, url or session', () => {
    const all = {
      settings: Object.fromEntries(
        SETTINGS_ALLOW.map((k) => [k, { value: 1, source: 'default', defaultValue: 1 }])
      ),
    };
    const s = parseSettings(all);

    expect(Object.keys(s.settings).sort()).toEqual([...SETTINGS_ALLOW].sort());
    expect(s.withheld).toBe(0);
    for (const k of SETTINGS_ALLOW) {
      expect(k).not.toMatch(/path|root|file|dir|instruction|inline|url|webhook|session/i);
    }

    // and a key with such a name is withheld whatever its value, even on a list that included it
    const risky = parseSettings({
      settings: { 'agents.advisor_session': { value: 'x', source: 'default', defaultValue: 'x' } },
    });

    expect(risky.settings).toEqual({});
  });

  it('pins how each kind of setting value is read', () => {
    const entry = (value: unknown, defaultValue?: unknown) => ({
      value,
      source: 'file',
      defaultValue,
    });
    const s = parseSettings({
      settings: {
        'daemon.port': entry(Number.POSITIVE_INFINITY),
        'ui.timezone': entry('x'.repeat(300), '~/mine'),
        'feed.subscriptions.approvals': entry(false, Number.NaN),
        'retention.transitions_days': entry(null, [1, 2]),
        'health.context_pressure.warning_percent': 'not a record',
      },
    });

    // a non-finite number is skipped, not counted as withheld
    expect(s.settings['daemon.port']).toBeUndefined();
    expect((s.settings['ui.timezone']!.value as string).length).toBe(200);
    expect(s.settings['ui.timezone']!.defaultValue).toBe('(path hidden)');
    expect(s.settings['feed.subscriptions.approvals']).toMatchObject({
      value: false,
      defaultValue: null,
    });
    expect(s.settings['retention.transitions_days']).toMatchObject({
      value: null,
      defaultValue: '[1,2]',
    });
    expect(s.pathsHidden).toBe(1);
    expect(s.withheld).toBe(0);
    expect(() => parseSettings({ settings: 'x' })).toThrow(/settings/);
  });

  it('never lets a secret through a setting value, and counts only record entries it holds back', () => {
    const key = 'ghp_abcdefghijklmnop1234';
    const s = parseSettings({
      settings: {
        'ui.timezone': { value: `tz ${key}`, source: 'file', defaultValue: `dflt ${key}` },
        'not.on.the.list': { value: 1 },
        'also.not.listed': 'not a record',
      },
    });

    expect(JSON.stringify(s)).not.toContain(key);
    expect(s.settings['ui.timezone']).toMatchObject({
      value: 'tz <REDACTED>',
      defaultValue: 'dflt <REDACTED>',
    });
    expect(s.withheld).toBe(1);
  });

  it('is read, validated and 404-aware; an unreadable config pushes nothing', async () => {
    const mk = (get: (p: string) => Promise<unknown>, log: (l: string) => void = () => {}) =>
      new DaemonDataReader('m4', get, { now: () => 1, log, kinds: ['settings'] });
    const ok = (await mk(async () => config).next([]))!.pushes[0]!;

    expect(DaemonDataPushSchema.safeParse(ok).success).toBe(true);
    expect(ok).toMatchObject({ kind: 'settings', status: 'ok' });
    expect(
      (await mk(async () => {
        throw new Error('GET -> HTTP 404');
      }).next([]))!.pushes[0]
    ).toMatchObject({ status: 'unsupported' });

    const lines: string[] = [];

    expect(
      await mk(
        async () => ({ nope: 1 }),
        (l) => lines.push(l)
      ).next([])
    ).toBeNull();
    expect(lines).toEqual([expect.stringMatching(/settings unreadable/)]);
  });
});

describe('settle and isNotFound read what was thrown, not .message', () => {
  it('a thrown string, an Error, undefined', async () => {
    expect(
      await settle(async () => {
        throw 'HTTP 404 gone';
      }, '/x')
    ).toEqual({ ok: false, notFound: true, error: 'HTTP 404 gone' });
    expect(
      await settle(async () => {
        throw new Error('GET -> HTTP 404');
      }, '/x')
    ).toEqual({ ok: false, notFound: true, error: 'GET -> HTTP 404' });
    expect(
      await settle(async () => {
        throw 'HTTP 4040';
      }, '/x')
    ).toMatchObject({ notFound: false });
    expect(
      await settle(async () => {
        throw undefined;
      }, '/x')
    ).toMatchObject({ notFound: false, error: 'undefined' });
    expect(isNotFound('HTTP 404')).toBe(true);
    expect(isNotFound(null)).toBe(false);
  });
});
