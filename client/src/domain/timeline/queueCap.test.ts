import { describe, expect, it } from 'vitest';
import { QUEUE_MAX_ITEMS, type QueueItem } from '@appydave/shared';
import { fleetMachine, snapshot } from '@client/test/fleetFixtures.js';
import { replaySteps } from '@client/domain/fleet/views/flow/console.js';
import {
  openRowsCut,
  queueCapNote,
  queueCapped,
  queueProblems,
} from '@client/domain/fleet/views/core/queueCap.js';
import { isOpen } from '@client/domain/fleet/views/core/queue.js';
import { buildRun } from './model.js';

/**
 * AFTER walk W1-W3. The collector keeps a machine's most recently updated rows, so on a long run
 * the list holds the newest stretch plus a few old rows that were touched late.
 */
const BASE = Date.parse('2026-11-08T10:00:00.000Z');
const MINUTE = 60_000;
const NOW = BASE + 700 * MINUTE;
const iso = (t: number) => new Date(t).toISOString();

const row = (id: string, created: number, over: Partial<QueueItem> = {}): QueueItem => ({
  id,
  source: 'a@big',
  destination: 'b@big',
  state: 'done',
  priority: null,
  tags: [],
  summary: id,
  createdAt: iso(created),
  updatedAt: iso(created),
  ...over,
});

/** `count` handoffs a minute apart, then one row from 15 hours earlier that was updated late. */
function machine(count: number, straggler: Partial<QueueItem> = {}) {
  const recent = Array.from({ length: count }, (_, i) => row(`q${i}`, BASE + i * MINUTE));
  const old = row('old', BASE - 15 * 60 * MINUTE, {
    updatedAt: iso(BASE + 600 * MINUTE),
    ...straggler,
  });

  return fleetMachine({ ...snapshot('m2'), queue: [old, ...recent] });
}

const capped = (straggler?: Partial<QueueItem>) => machine(QUEUE_MAX_ITEMS - 1, straggler);

describe('a capped queue says what it does not know', () => {
  it('invents no pause from an old row kept beside the newest ones', () => {
    const run = buildRun(capped(), 'big', NOW)!;

    expect(run.phases).toHaveLength(1);
    expect(run.timeline.total).toBe(QUEUE_MAX_ITEMS - 1);
    expect(run.spanMs).toBeLessThan(10 * 60 * MINUTE);
  });

  it('never says finished: nothing open among these is all it knows', () => {
    expect(buildRun(capped(), 'big', NOW)!.outcome).toBe('unseen');
  });

  it('still counts an old row that really is open', () => {
    const run = buildRun(capped({ state: 'in-progress' }), 'big', NOW)!;

    expect(run.open).toBe(1);
    expect(run.outcome).not.toBe('finished');
  });

  it('replays only the part it has whole', () => {
    expect(replaySteps(capped(), 'big')[0]!.id).toBe('q0');
  });

  it('names the cut, and where the list starts', () => {
    expect(queueCapNote(capped())).toContain(`newest ${QUEUE_MAX_ITEMS} handoffs`);
  });

  it('changes nothing for a machine under the cap', () => {
    const under = machine(10);
    const run = buildRun(under, 'big', NOW)!;

    expect(queueCapNote(under)).toBeNull();
    expect(run.outcome).toBe('finished');
    expect(run.phases).toHaveLength(2);
    expect(replaySteps(under, 'big')[0]!.id).toBe('old');
  });
});

/** A list whose collector says what it left out, with `count` rows and one old open one. */
function told(info: { closedSince: string | null; openLeftOut: number | null; badRows?: number }) {
  const fm = machine(QUEUE_MAX_ITEMS + 100, { state: 'blocked', updatedAt: iso(BASE - MINUTE) });

  return fleetMachine({ ...fm.snapshot, queueInfo: { badRows: 0, ...info } });
}

describe('a queue whose collector says what it left out', () => {
  it('is whole however long it is, when nothing was left out', () => {
    const whole = told({ closedSince: null, openLeftOut: 0 });

    expect(queueCapped(whole)).toBe(false);
    expect(openRowsCut(whole)).toBe(false);
    expect(queueCapNote(whole)).toBeNull();
    expect(queueProblems(whole)).toEqual([]);
  });

  it('dates the history from closedSince, not from an old open row, and says open is all here', () => {
    const cut = told({ closedSince: iso(BASE), openLeftOut: 0 });

    expect(openRowsCut(cut)).toBe(false);
    expect(queueCapNote(cut)).toContain('Every open handoff is here');
    expect(replaySteps(cut, 'big')[0]!.id).toBe('q0');
  });

  it('says on screen when the history read was still cut', () => {
    const fm = machine(3);
    const cut = fleetMachine({
      ...fm.snapshot,
      queueInfo: { badRows: 0, openLeftOut: 0, closedSince: iso(BASE), readCut: true },
    });

    expect(queueProblems(cut)).toEqual([
      'history cut at OpenRig’s page limit: closed handoffs are missing',
    ]);
    expect(queueCapNote(cut)).toContain('Every open handoff is here.');
  });

  it('raises open rows left out and bad rows', () => {
    const cut = told({ closedSince: iso(BASE), openLeftOut: 2, badRows: 1 });

    expect(openRowsCut(cut)).toBe(true);
    expect(queueCapNote(cut)).toContain('some may still be open');
    expect(queueProblems(cut)).toEqual([
      '2 open handoffs left out: too big to send',
      '1 queue row unreadable, dropped',
    ]);
  });

  it('counts failed and denied as closed', () => {
    for (const state of ['failed', 'denied']) {
      expect(isOpen(row('x', BASE, { state }))).toBe(false);
    }
  });
});
