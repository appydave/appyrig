import { describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import type { AttentionListOutput, FleetMachine } from '@appydave/shared';
import { NEEDS_YOU_STALE_MS } from '@client/domain/needs-you/model.js';
import { answeringSocket, pageCtx } from '@client/pages/page-test-kit.js';
import { machineHolding, pendingAsk } from '@client/test/queueFixtures.js';
import { page as needsYou } from './index.js';

const NOW = Date.parse('2026-10-18T12:00:00.000Z');
const H = 3600_000;
const ago = (ms: number) => new Date(NOW - ms).toISOString();

/** M2 and Roamy, each with one queue ask to David. */
const twoMachines = (): FleetMachine[] => [
  machineHolding('m2', pendingAsk('m2 queue ask', ago(H))),
  machineHolding('roamy--blocked', pendingAsk('roamy queue ask', ago(H))),
];

/** What `attention.list` answers when M2 sent OpenRig's list and Roamy's collector is older. */
function listed(
  items: AttentionListOutput['items'],
  notes: AttentionListOutput['machines'][number]['notes'] = []
): AttentionListOutput {
  const machine = (id: string, status: 'ok' | 'pending') => ({
    machine: id,
    status,
    collectedAt: null,
    hostId: null,
    total: 0,
    notes: id === 'm2' ? notes : [],
  });

  return { machines: [machine('m2', 'ok'), machine('roamy', 'pending')], items };
}

type Entry = AttentionListOutput['items'][number];

const entry = (id: string, over: Partial<Entry> = {}): Entry => ({
  machine: 'm2',
  id,
  kind: 'action',
  summary: id,
  unblocks: null,
  urgency: 'routine',
  at: ago(H),
  recipient: 'human@kernel',
  asker: 'orch-lead@fernbed-team',
  about: [],
  questions: [],
  ...over,
});

describe('Needs You from OpenRig’s attention list', () => {
  const Page = needsYou.component;
  const answer = listed([
    entry('queue:parked', {
      at: ago(NEEDS_YOU_STALE_MS + 5 * H),
      unblocks: 'Painting the shed',
      questions: [
        {
          question: 'Which colour?',
          options: [
            { label: 'Green', recommended: true },
            { label: 'Blue', recommended: false },
          ],
        },
      ],
    }),
    ...Array.from({ length: 81 }, (_, n) => entry(`health:${n}`, { kind: 'update', asker: null })),
  ]);
  const show = async (value: AttentionListOutput, machines = twoMachines()) => {
    const { socket } = answeringSocket({ 'attention.list': value });

    render(<Page ctx={pageCtx(machines, socket, NOW)} />);
    await waitFor(() => expect(screen.getByTestId('ny-updates')).toBeInTheDocument());
  };

  it('shows every id, and counts what there is to decide apart from updates', async () => {
    await show(answer);

    const ids = screen.getAllByTestId('ny-card').map((c) => c.dataset.attention);

    expect(ids.filter(Boolean)).toHaveLength(82);
    // the request parked long ago is still up front, never filed as stale
    expect(within(screen.getByTestId('ny-fresh')).getByText('queue:parked')).toBeInTheDocument();
    expect(screen.getByTestId('ny-update-count')).toHaveTextContent('Also 81 updates');
    // M2's queue asks are replaced by the list; Roamy, with no list, keeps its own
    expect(screen.queryByText('m2 queue ask')).toBeNull();
    expect(screen.getByTestId('ny-filter-action')).toHaveTextContent('Action required 2');
    expect(screen.getByTestId('ny-no-list')).toHaveTextContent('not collected on Roamy');
  });

  it('shows the question, the options and the recommendation', async () => {
    await show(answer);

    const card = screen
      .getAllByTestId('ny-card')
      .find((c) => c.dataset.attention === 'queue:parked')!;

    expect(card).toHaveTextContent('Which colour?');
    expect(card).toHaveTextContent('Green (recommended)');
    expect(card).toHaveTextContent('Unblocks: Painting the shed');
    expect(within(card).queryByRole('button', { name: /Green|Approve/ })).toBeNull();
  });

  it('keeps the queue asks when OpenRig could not read its queue', async () => {
    const down = [{ source: 'queue', state: 'unavailable', detail: 'made up' }];

    await show(listed([entry('health:1', { kind: 'update' })], down));

    expect(screen.getByText('m2 queue ask')).toBeInTheDocument();
    expect(screen.getByTestId('ny-list-note')).toHaveTextContent('M2: queue unavailable');
  });

  it('folds several unread sources into one count, named on hover', async () => {
    const note = (source: string) => ({ source, state: 'partial', detail: 'made up' });

    await show(
      listed([entry('health:1', { kind: 'update' })], [note('proof: a'), note('proof: b')])
    );

    const line = screen.getByTestId('ny-list-note');

    expect(line).toHaveTextContent('M2: 2 sources not read whole');
    expect(line.getAttribute('title')).toContain('proof: b partial');
  });

  it('says a list may be old when that Mac’s OpenRig was not read', async () => {
    const [m2, roamy] = twoMachines();
    const daemon = { ...m2!.snapshot.sources.daemon, ok: false, error: 'made up' };
    const sources = { ...m2!.snapshot.sources, daemon };

    await show(listed([entry('health:1', { kind: 'update' })]), [
      { ...m2!, snapshot: { ...m2!.snapshot, sources } },
      roamy!,
    ]);

    expect(screen.getByTestId('ny-list-old')).toHaveTextContent('not read on the last try on M2');
  });

  it('says nothing about age while every OpenRig is read', async () => {
    await show(answer);

    expect(screen.queryByTestId('ny-list-old')).toBeNull();
  });

  it('shows no wait for an item OpenRig gave no time', async () => {
    await show(
      listed([entry('queue:undated', { at: null }), entry('health:1', { kind: 'update' })])
    );

    const card = screen
      .getAllByTestId('ny-card')
      .find((c) => c.dataset.attention === 'queue:undated')!;

    expect(within(card).getByTestId('ny-wait')).toBeEmptyDOMElement();
    expect(card).not.toHaveTextContent('just now');
  });
});
