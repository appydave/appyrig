import { describe, expect, it } from 'vitest';
import {
  AttentionPushSchema,
  type AttentionItem,
  type AttentionListOutput,
} from '@appydave/shared';
import { createCore } from '@server/core/core.js';
import { FleetStore } from '@server/hub/stores/fleetStore.js';
import { loadSnapshot, manualClock } from '@server/test/hubHarness.js';

/** attention.list: what each machine's OpenRig says needs a person, as its collector sent it. */

const item = (id: string, kind: AttentionItem['kind']): AttentionItem => ({
  id,
  kind,
  summary: id,
  unblocks: null,
  urgency: 'routine',
  at: '2026-11-09T02:00:00.000Z',
  recipient: 'human@kernel',
  asker: null,
  about: [],
  questions: [],
});

function list(input: { machine?: string; kind?: AttentionItem['kind'] }): AttentionListOutput {
  const clock = manualClock();
  const store = new FleetStore({ now: clock.now });

  store.put(loadSnapshot('m2'));
  store.put(loadSnapshot('roamy'));
  store.attention.put(
    AttentionPushSchema.parse({
      machineId: 'm2',
      collectedAt: '2026-11-09T03:00:00.000Z',
      hostId: 'host-made-up',
      status: 'ok',
      items: [item('queue:one', 'action'), item('health:two', 'update')],
      total: 2,
      notes: [],
    })
  );

  const core = createCore({
    store,
    identity: { name: 'a', title: 'A', version: '1' },
    now: clock.now,
  });
  const answer = core.call('agent:test', 'attention.list', input);

  if (!answer.ok) {
    throw new Error(`attention.list refused: ${answer.error.message}`);
  }

  return answer.value as AttentionListOutput;
}

describe('Feature: the attention list', () => {
  it('Scenario: given two machines, one of which sent no list, then it is pending, not empty', () => {
    const out = list({});

    expect(out.machines.map((m) => [m.machine, m.status]).sort()).toEqual([
      ['m2', 'ok'],
      ['roamy', 'pending'],
    ]);
    expect(out.items.map((i) => [i.machine, i.id])).toEqual([
      ['m2', 'queue:one'],
      ['m2', 'health:two'],
    ]);
  });

  it('Scenario: given a kind, then only those come back', () => {
    expect(list({ kind: 'action' }).items.map((i) => i.id)).toEqual(['queue:one']);
    expect(list({ machine: 'roamy' }).items).toEqual([]);
  });
});
