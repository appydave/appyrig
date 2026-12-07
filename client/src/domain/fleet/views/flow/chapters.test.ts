import { describe, expect, it } from 'vitest';
import { compareTimes, type FleetMachine, type QueueItem } from '@appydave/shared';
import { fleetMachine, snapshot } from '@client/test/fleetFixtures.js';
import { rigStoryQueue } from '@client/domain/fleet/views/core/queueCap.js';
import { STALE_MS, ms } from '@client/domain/fleet/views/core/time.js';
import { buildFlow, flowMarks } from '@client/domain/fleet/views/flow/flow.js';
import { sweepFlow } from '@client/domain/fleet/views/flow/sweep.js';
import { flowChapters } from '@client/domain/fleet/views/flow/chapters.js';
import { type Chapter, type FlowOptions } from '@client/domain/fleet/views/flow/types.js';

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

/** The pre-C101 replay: first sent back and biggest fresh queue, one buildFlow per handoff. */
function oracle(fm: FleetMachine, now: number, opts: FlowOptions) {
  const items = [...rigStoryQueue(fm, 'big')].sort((a, b) =>
    compareTimes(a.createdAt, b.createdAt)
  );
  let rework: number | null = null;
  let peak = null as { at: number; n: number; label: string } | null;

  for (const q of items) {
    const t = ms(q.createdAt);
    const flow = buildFlow({ fm, rig: 'big', at: t, now, opts })!;
    const top = [...flow.stages].sort((a, b) => b.waiting - a.waiting)[0];

    rework ??= flow.rework > 0 ? t : null;
    peak = top && top.waiting > (peak?.n ?? 1) ? { at: t, n: top.waiting, label: top.label } : peak;
  }

  return { rework, peak };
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

  // The old replay took ~9.5 s here, so the default 5 s timeout is the guard: no timer of its own.
  it('builds the chapters of a 2,000-row run inside the default timeout', () => {
    const chapters = flowChapters({ fm: run(2000, 7), rig: 'big', now: BASE + 6000 * MIN });

    expect(chapters.map((c) => c.kind)).toContain('peak');
  });
});
