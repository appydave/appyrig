import { describe, expect, it, vi } from 'vitest';
import { compareTimes, type FleetMachine, type QueueItem } from '@appydave/shared';
import { fleetMachine, snapshot } from '@client/test/fleetFixtures.js';
import { rigStoryQueue } from '@client/domain/fleet/views/core/queueCap.js';
import { STALE_MS, ms } from '@client/domain/fleet/views/core/time.js';
import { buildFlow, flowMarks } from '@client/domain/fleet/views/flow/flow.js';
import * as time from '@client/domain/fleet/views/core/time.js';
import * as flow from '@client/domain/fleet/views/flow/flow.js';
import { sweepFlow } from '@client/domain/fleet/views/flow/sweep.js';
import { flowChapters } from '@client/domain/fleet/views/flow/chapters.js';
import {
  type Chapter,
  type FlowOptions,
  type FlowView,
} from '@client/domain/fleet/views/flow/types.js';

// Audit #16: pass-through spies, so the replay's work can be counted rather than timed.
vi.mock('@client/domain/fleet/views/core/time.js', async (real) => {
  const mod = await real<typeof import('@client/domain/fleet/views/core/time.js')>();

  return { ...mod, ms: vi.fn(mod.ms) };
});
vi.mock('@client/domain/fleet/views/flow/flow.js', async (real) => {
  const mod = await real<typeof import('@client/domain/fleet/views/flow/flow.js')>();

  return { ...mod, buildFlow: vi.fn(mod.buildFlow) };
});

/**
 * C101: flowChapters sweeps the run once instead of building the whole flow per handoff. The
 * oracle below is the old replay (buildFlow at every handoff time); the sweep must agree with it on
 * a mixed run: open, closed, stale and late-closed items, verdicts, sends back and ties.
 */
const BASE = Date.parse('2026-11-08T10:00:00.000Z');
const MIN = 60_000;
const SEATS = ['orch-lead', 'dev-build', 'dev-build2', 'qa-tester', 'review-r1'];
const STATES = ['done', 'done', 'done', 'in-progress', 'pending', 'rejected', 'blocked'];
const VERDICTS = ['changes', 'fail', 'pass', 'accept'];

function rng(seed: number) {
  let s = seed;

  return () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
}

function run(n: number, seed: number): FleetMachine {
  const r = rng(seed);
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)]!;
  const queue = Array.from({ length: n }, (_, i): QueueItem => {
    // Whole minutes, so closes and stale cut-offs land exactly on other handoffs' times.
    const created = BASE + Math.floor(i * r() * 2) * MIN - (r() < 0.05 ? STALE_MS : 0);
    const span = pick([0, MIN, 2 * MIN, Math.floor(r() * 90) * MIN, STALE_MS, STALE_MS + MIN]);

    return {
      id: `g${i}`,
      source: `${pick(SEATS)}@big`,
      destination: r() < 0.05 ? 'human@big' : `${pick(SEATS)}@big`,
      state: pick(STATES) as QueueItem['state'],
      priority: null,
      tags: r() < 0.2 ? [`verdict:${pick(VERDICTS)}`] : [],
      summary: `g${i}`,
      createdAt: new Date(created).toISOString(),
      updatedAt: new Date(created + span).toISOString(),
    };
  });

  return machine(queue);
}

/** A handful of rows on three time slots: heavy ties, and queues that peak at 1, 2 or 3. */
function tiny(n: number, seed: number, unreadable = false): FleetMachine {
  const r = rng(seed);
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)]!;
  const stamp = (t: number) =>
    unreadable && r() < 0.15 ? 'not-a-time' : new Date(t).toISOString();
  const queue = Array.from({ length: n }, (_, i): QueueItem => {
    const created = BASE + Math.floor(r() * 3) * MIN;

    return {
      id: `t${i}`,
      source: `${pick(SEATS)}@big`,
      destination: `${pick(SEATS)}@big`,
      state: pick(STATES) as QueueItem['state'],
      priority: null,
      tags: r() < 0.2 ? [`verdict:${pick(VERDICTS)}`] : [],
      summary: `t${i}`,
      createdAt: stamp(created),
      updatedAt: stamp(created + pick([0, MIN, 2 * MIN, STALE_MS + MIN])),
    };
  });

  return machine(queue);
}

function machine(queue: QueueItem[]): FleetMachine {
  const snap = snapshot('m2');

  return fleetMachine({
    ...snap,
    rigs: [...snap.rigs, { ...snap.rigs[0]!, name: 'big' }],
    seats: [
      ...snap.seats,
      ...SEATS.map((s) => ({ ...snap.seats[0]!, id: `${s}@big`, rig: 'big' })),
    ],
    queue,
  });
}

interface OraclePeak {
  at: number;
  n: number;
  label: string;
  tied: boolean;
}

/** The pre-C101 replay: first sent back and biggest fresh queue, one buildFlow per handoff. */
function oracle(fm: FleetMachine, now: number, opts: FlowOptions) {
  const items = [...rigStoryQueue(fm, 'big')].sort((a, b) =>
    compareTimes(a.createdAt, b.createdAt)
  );
  let rework: number | null = null;
  let peak = null as OraclePeak | null;
  let most = 0;

  for (const q of items) {
    const t = ms(q.createdAt);
    const flow = buildFlow({ fm, rig: 'big', at: t, now, opts })!;
    const top = topOf(flow);

    rework ??= flow.rework > 0 ? t : null;
    most = Math.max(most, top.n);
    peak = top.n > (peak?.n ?? 1) ? { at: t, ...top } : peak;
  }

  return { rework, peak, most };
}

/** The biggest box (a stable sort keeps the first in the flow's order on top) and whether another box ties it. */
function topOf(flow: FlowView): Omit<OraclePeak, 'at'> {
  const [top, next] = [...flow.stages].sort((a, b) => b.waiting - a.waiting);

  if (!top) {
    return { n: 0, label: '', tied: false };
  }

  return {
    n: top.waiting,
    label: top.label,
    tied: next !== undefined && next.waiting === top.waiting && next.label !== top.label,
  };
}

const find = (cs: Chapter[], kind: Chapter['kind']) => cs.find((c) => c.kind === kind) ?? null;

describe('the run timeline replays the run in one sweep (C101)', () => {
  const RULES: FlowOptions[] = [{}, { sentBack: 'stage' }, { sentBack: 'verdict-or-stage' }];

  for (const seed of [7, 11, 13]) {
    for (const opts of RULES) {
      it(`finds the same first send-back and peak as a flow per handoff (seed ${seed}, ${opts.sentBack ?? 'default'})`, () => {
        const fm = run(150, seed);
        const now = BASE + 450 * MIN;
        const want = oracle(fm, now, opts);
        const got = flowChapters({ fm, rig: 'big', now, opts });

        expect(want.rework).not.toBeNull();
        expect(want.peak).not.toBeNull();
        expect(find(got, 'first-rework')?.at).toBe(want.rework);
        expect(find(got, 'peak')?.at).toBe(want.peak!.at);
        expect(find(got, 'peak')?.text).toContain(
          `${want.peak!.n} items waiting at ${want.peak!.label}`
        );
      });
    }
  }

  for (const opts of RULES) {
    it(`counts what buildFlow counts at every handoff time (${opts.sentBack ?? 'default'})`, () => {
      const fm = run(300, 5);
      const now = BASE + 700 * MIN;
      const times = rigStoryQueue(fm, 'big').map((q) => ms(q.createdAt));
      const sweep = sweepFlow(flowMarks({ fm, rig: 'big', now, opts })!, times);

      for (const t of times) {
        const flow = buildFlow({ fm, rig: 'big', at: t, now, opts })!;

        expect(sweep.order).toEqual(flow.stages.map((s) => s.stage));
        expect([t, sweep.rework(t), sweep.waiting(t)]).toEqual([
          t,
          flow.rework,
          flow.stages.map((s) => s.waiting),
        ]);
      }
    });
  }

  // Audit #16: the old replay built the whole flow per handoff (O(n²), ~9.5 s at 2,000 rows). This guard
  // used to be the default 5 s timeout, which any testTimeout setting would switch off. Counted: a 4x longer
  // run must cost about 4x the timestamp reads (n log n allows a little more), and the whole flow is
  // built a fixed number of times (the peak and the end), never once per row.
  it('does work in step with the run, not with its square', () => {
    const work = (n: number) => {
      vi.mocked(time.ms).mockClear();
      vi.mocked(flow.buildFlow).mockClear();

      const chapters = flowChapters({ fm: run(n, 7), rig: 'big', now: BASE + 3 * n * MIN });

      expect(chapters.map((c) => c.kind)).toContain('peak');

      return {
        reads: vi.mocked(time.ms).mock.calls.length,
        flows: vi.mocked(flow.buildFlow).mock.calls.length,
      };
    };

    const small = work(500);
    const big = work(2000);

    expect(big.flows).toBe(small.flows);
    expect(small.flows).toBeLessThanOrEqual(2);
    expect(big.reads / small.reads).toBeLessThan(6); // 4x the rows; O(n²) would be ~16x
  });
});

/** What the peak chapter must say, or '' when there is none. */
const peakLine = (p: OraclePeak | null) => (p ? `${p.n} items waiting at ${p.label}` : '');

/** One small run: chapters agree with the oracle; tallies which of the pinned rules it exercised. */
function checkSmall(fm: FleetMachine, seen: { noPeak: number; tied: number; unreadable: number }) {
  const now = BASE + 10 * MIN;
  const want = oracle(fm, now, {});
  const got = flowChapters({ fm, rig: 'big', now });
  const peak = find(got, 'peak');

  expect(find(got, 'first-rework')?.at ?? null).toBe(want.rework);
  expect(peak?.at ?? null).toBe(want.peak ? want.peak.at : null);
  expect(peak?.text ?? '').toContain(peakLine(want.peak));

  seen.noPeak += Number(want.most === 1 && !peak);
  seen.tied += Number(!!want.peak?.tied);
  seen.unreadable += Number(rigStoryQueue(fm, 'big').some((q) => Number.isNaN(ms(q.createdAt))));
}

// Review of #192: the peak floor (a queue of 1 is no chapter) and the box tie (the first box in
// the flow's order is named) were pinned by nothing. Small runs on three time slots hit both, and
// the tallies prove they did; the not-a-time pass covers the unreadable-stamp branches.
describe('small, tied runs pin the peak floor and the box tie (C101 review)', () => {
  for (const unreadable of [false, true]) {
    it(`agrees with a flow per handoff (${unreadable ? 'with' : 'no'} not-a-time stamps)`, () => {
      const seen = { noPeak: 0, tied: 0, unreadable: 0 };

      for (let n = 1; n <= 8; n++) {
        for (let seed = 1; seed <= 40; seed++) {
          checkSmall(tiny(n, seed, unreadable), seen);
        }
      }

      expect(seen.noPeak).toBeGreaterThan(0);
      expect(seen.tied).toBeGreaterThan(0);
      expect(seen.unreadable > 0).toBe(unreadable);
    });
  }
});
