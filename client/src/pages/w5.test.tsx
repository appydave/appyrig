import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { FleetMachine } from '@appydave/shared';
import { fleetMachine, snapshot } from '@client/test/fleetFixtures.js';
import { page as library } from './library/index.js';
import { page as workflows } from './workflows/index.js';
import { page as history } from './history/index.js';
import { filterHistory, fromQueue, fromTransitions } from '@client/domain/history/model.js';
import { answeringSocket, ok, pageCtx } from './page-test-kit.js';

const NOW = Date.parse('2026-10-18T12:00:00.000Z');
const machines = (): FleetMachine[] => [
  fleetMachine(snapshot('m2')),
  fleetMachine(snapshot('roamy--blocked')),
];
const refused = () => answeringSocket({});

async function notSentShown() {
  await waitFor(() => expect(screen.getByTestId('sample-why')).toBeInTheDocument());
  expect(screen.getByTestId('sample-why')).toHaveTextContent('refused');
  expect(screen.queryByTestId('sample-label')).toBeNull();
}

describe('Library', () => {
  const Page = library.component;
  const item = (name: string, group: string, kind: string | null, machine = 'm2') => ({
    machine,
    group,
    id: `${group}:${name}`,
    kind,
    name,
    version: '1',
    sourceType: 'builtin',
    summary: `about ${name}`,
    path: null,
    updatedAt: null,
    facts: {},
  });

  it('a refused verb says the library was not read, and lists nothing made up', async () => {
    const { socket } = refused();

    render(<Page ctx={pageCtx(machines(), socket, NOW)} />);
    await notSentShown();
    expect(screen.getByTestId('lib-not-read')).toHaveTextContent('not the same as an empty');
    expect(screen.queryByTestId('lib-item')).toBeNull();
  });

  it('shows real items, filters by kind, searches, and opens one inline', async () => {
    const { socket } = answeringSocket({
      'library.list': {
        machines: [
          ok('m2', { openrigVersion: '0.6.6', counts: { specs: 2, skills: 1, contextPacks: 0 } }),
          {
            machine: 'roamy',
            status: 'pending',
            reason: null,
            collectedAt: null,
            openrigVersion: null,
            counts: { specs: null, skills: null, contextPacks: null },
          },
        ],
        items: [
          item('basic-loop', 'spec', 'workflow'),
          item('implementer', 'spec', 'agent'),
          item('agent-browser', 'skill', null),
        ],
        total: 3,
        truncated: false,
      },
    });

    render(<Page ctx={pageCtx(machines(), socket, NOW)} />);
    await waitFor(() => expect(screen.getAllByTestId('lib-item')).toHaveLength(3));
    expect(screen.queryByTestId('sample-why')).toBeNull();
    // the machine that has not sent is said, not silently missing
    expect(screen.getByTestId('data-notes')).toHaveTextContent('has not sent');
    fireEvent.click(screen.getByTestId('lib-filter-workflow'));
    expect(screen.getAllByTestId('lib-item')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('lib-filter-all'));
    fireEvent.change(screen.getByTestId('lib-search'), { target: { value: 'browser' } });
    expect(screen.getAllByTestId('lib-item')).toHaveLength(1);
    fireEvent.click(within(screen.getByTestId('lib-item')).getByRole('button'));
    expect(screen.getByTestId('lib-detail')).toHaveTextContent('about agent-browser');
  });
});

describe('Workflows', () => {
  const Page = workflows.component;

  it('a refused verb says specs and traces were not read, and shows no made-up run', async () => {
    const { socket } = refused();

    render(<Page ctx={pageCtx(machines(), socket, NOW)} />);
    await notSentShown();
    expect(screen.getByTestId('wf-specs-none')).toHaveTextContent('not read');
    expect(screen.getByTestId('wf-trail-none')).toHaveTextContent('not collected');
    expect(screen.queryByTestId('wf-spec')).toBeNull();
    expect(screen.queryByTestId('wf-step')).toBeNull();
  });

  it('an instance list that was read and is empty says no workflow has been run', async () => {
    const { socket } = answeringSocket({
      'workflow.list': {
        machines: [ok('m2', { specsRead: true, instancesRead: true })],
        specs: [
          {
            machine: 'm2',
            name: 'basic-loop',
            version: '1',
            purpose: 'a loop',
            targetRig: null,
            terminalTurnRule: null,
            isBuiltIn: true,
          },
        ],
        instances: [],
      },
    });

    render(<Page ctx={pageCtx(machines(), socket, NOW)} />);
    await waitFor(() =>
      expect(screen.getByTestId('wf-no-runs')).toHaveTextContent('No workflow has been run')
    );
    expect(screen.getAllByTestId('wf-spec')).toHaveLength(1);
    expect(screen.getByTestId('wf-trail-none')).toHaveTextContent('not collected');
  });

  it('an unread instance list is not "no runs"', async () => {
    const { socket } = answeringSocket({
      'workflow.list': {
        machines: [ok('m2', { specsRead: true, instancesRead: false })],
        specs: [],
        instances: [],
      },
    });

    render(<Page ctx={pageCtx(machines(), socket, NOW)} />);
    await waitFor(() => expect(screen.getByTestId('wf-unread')).toBeInTheDocument());
    expect(screen.queryByTestId('wf-no-runs')).toBeNull();
  });
});

describe('History', () => {
  const Page = history.component;
  const t = (id: string, state: string, over = {}) => ({
    id,
    qitemId: `q-${id}`,
    at: `2026-10-18T0${id}:00:00.000Z`,
    state,
    actor: 'dev-qa@fliedit-team',
    closureReason: state === 'done' ? 'no-follow-on' : null,
    closureTarget: null,
    machine: 'm2',
    source: 'orch-lead@fliedit-team',
    destination: 'dev-qa@fliedit-team',
    summary: `job ${id}`,
    ...over,
  });

  it('a refused verb falls back to real snapshot rows and says events are not collected', async () => {
    const { socket } = refused();

    render(<Page ctx={pageCtx(machines(), socket, NOW)} />);
    await notSentShown();
    expect(screen.getByTestId('hist-fallback')).toBeInTheDocument();
    expect(screen.getAllByTestId('hist-row').length).toBeGreaterThan(5);
    expect(screen.getAllByTestId('hist-row')[0]).toHaveAttribute('data-origin', 'snapshot');
    expect(screen.getByTestId('hist-events-none')).toHaveTextContent('not collected');
  });

  it('shows transitions with closure reasons, filters by state and machine, searches reasons', async () => {
    const { socket } = answeringSocket({
      'history.transitions': {
        machines: [
          ok('m2', {
            held: 3,
            retained: 10,
            truncated: true,
            earliestAt: '2026-10-10T00:00:00.000Z',
          }),
        ],
        rows: [
          t('1', 'pending'),
          t('2', 'done'),
          t('3', 'done', { machine: 'roamy', summary: 'other' }),
        ],
        total: 3,
        nextCursor: null,
      },
    });

    render(<Page ctx={pageCtx(machines(), socket, NOW)} />);
    await waitFor(() => expect(screen.getAllByTestId('hist-row')).toHaveLength(3));
    expect(screen.queryByTestId('sample-why')).toBeNull();
    expect(screen.getAllByTestId('hist-closure')[0]).toHaveTextContent('no-follow-on');
    expect(screen.getByTestId('hist-retention')).toHaveTextContent('not all history');
    // newest first
    expect(screen.getAllByTestId('hist-row')[0]).toHaveTextContent(
      'job 3'.replace('job 3', 'other')
    );
    fireEvent.change(screen.getByTestId('hist-state'), { target: { value: 'pending' } });
    expect(screen.getAllByTestId('hist-row')).toHaveLength(1);
    fireEvent.change(screen.getByTestId('hist-state'), { target: { value: '' } });
    fireEvent.change(screen.getByTestId('hist-search'), { target: { value: 'no-follow-on' } });
    expect(screen.getAllByTestId('hist-row')).toHaveLength(2);
    fireEvent.change(screen.getByTestId('hist-machine'), { target: { value: 'roamy' } });
    expect(screen.getAllByTestId('hist-row')).toHaveLength(1);
  });

  it('loads older rows with the keyset cursor', async () => {
    const page = (rows: unknown[], nextCursor: string | null) => ({
      machines: [ok('m2', { held: 2, retained: 2, truncated: false, earliestAt: null })],
      rows,
      total: 2,
      nextCursor,
    });
    const asked: unknown[] = [];
    const { socket } = answeringSocket({
      'history.transitions': (input: { before?: string }) => {
        asked.push(input);

        return input.before ? page([t('1', 'done')], null) : page([t('2', 'pending')], 'cur_abc');
      },
    });

    render(<Page ctx={pageCtx(machines(), socket, NOW)} />);
    await waitFor(() => expect(screen.getAllByTestId('hist-row')).toHaveLength(1));
    fireEvent.click(screen.getByTestId('hist-older'));
    await waitFor(() => expect(screen.getAllByTestId('hist-row')).toHaveLength(2));
    expect(asked[1]).toMatchObject({ before: 'cur_abc' });
    expect(screen.queryByTestId('hist-older')).toBeNull();
  });

  it('jumps to the agent that acted', async () => {
    const ms = machines();
    const seat = ms[0]!.snapshot.seats[0]!.id;
    const { socket } = answeringSocket({
      'history.transitions': {
        machines: [ok('m2', { held: 1, retained: 1, truncated: false, earliestAt: null })],
        rows: [t('1', 'done', { actor: seat, source: seat })],
        total: 1,
        nextCursor: null,
      },
    });
    const ctx = pageCtx(ms, socket, NOW);

    render(<Page ctx={ctx} />);
    await waitFor(() => expect(screen.getByTestId('hist-open-agent')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('hist-open-agent'));
    expect(ctx.openAgentPage).toHaveBeenCalledWith(`m2/${seat}`);
  });

  it('model: search covers seat, rig, reason and text', () => {
    const rows = fromTransitions([
      t('1', 'done') as never,
      t('2', 'pending', { summary: 'needle' }) as never,
    ]);

    expect(filterHistory(rows, { text: 'fliedit-team', state: '', machine: '' })).toHaveLength(2);
    expect(filterHistory(rows, { text: 'needle', state: '', machine: '' })).toHaveLength(1);
    expect(filterHistory(rows, { text: 'no-follow', state: '', machine: '' })).toHaveLength(1);
    expect(fromQueue(machines()).every((r) => r.closureReason === null)).toBe(true);
  });
});
