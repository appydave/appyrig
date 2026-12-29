import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { FLEET_EVENTS, type FleetMachine, type QueueItem } from '@appydave/shared';
import App from '@client/app/App.js';
import { NEEDS_YOU_STALE_MS } from '@client/domain/needs-you/model.js';
import { answeringSocket } from '@client/pages/page-test-kit.js';
import { fleetMachine, snapshot, update } from '@client/test/fleetFixtures.js';
import { socketWithEvents } from '@client/test/socketWithEvents.js';

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const ask = (id: string, ageMs: number): QueueItem => ({
  id,
  state: 'pending',
  source: 'dev-build@fernbed-team',
  destination: 'human@fernbed-team',
  priority: null,
  tags: [],
  summary: id,
  createdAt: ago(ageMs),
  updatedAt: ago(ageMs),
});

const roamy = fleetMachine(snapshot('roamy--blocked'));
const m2Base = fleetMachine(snapshot('m2'));
/** M2 holding these asks to David, and no other queue rows. */
const m2With = (...queue: QueueItem[]): FleetMachine => ({
  ...m2Base,
  snapshot: {
    ...m2Base.snapshot,
    queue,
    // the fixture's rigs are all stopped, and only a running rig is asked for its gates
    rigs: m2Base.snapshot.rigs.map((r, i) => (i ? r : { ...r, status: 'running' })),
  },
});

/** A second Mac with nothing asked. */
function calmM4(): FleetMachine {
  const calm = fleetMachine(snapshot('m2'));

  calm.machine.id = 'm4';
  calm.snapshot = { ...calm.snapshot, machine: calm.machine, queue: [] };

  return calm;
}

const HOUR = 3600_000;
const OLD = NEEDS_YOU_STALE_MS + HOUR;

const gate = {
  gate: '1',
  state: 'open',
  itemId: 'item-a',
  context: 'pick a cut',
  from: 'dev-build@fernbed-team',
  to: null,
  link: null,
  at: ago(HOUR),
};

/** The app on `address`, the hub answering `rig.waiting` with these gates (or refusing it). */
function start(address: string, machines: FleetMachine[], gates: unknown[] | 'refused' = []) {
  history.replaceState(null, '', address);

  const hub = answeringSocket(
    gates === 'refused' ? {} : { 'rig.waiting': { gates, ssh: null, readAt: ago(0) } }
  );
  const { socket, fire } = socketWithEvents({ timeout: (hub.socket as never)['timeout'] });

  render(<App getSocket={() => socket} />);
  fire(FLEET_EVENTS.UPDATE, update(machines));

  return hub;
}

const button = () => screen.queryByTestId('hidden-asks');

beforeEach(() => localStorage.clear());

describe('asks to David on hidden Macs', () => {
  it('are one quiet button in the strip, which turns the Mac back on', () => {
    start('/?off=m2', [roamy, m2With(ask('a', HOUR), ask('b', OLD))]);

    const strip = screen.getByTestId('fleet-strip');
    const note = within(strip).getByTestId('hidden-asks');

    expect(note).toHaveTextContent('1 ask on hidden Macs');
    expect(note.getAttribute('title')).toContain('1 more older than 3 days');
    expect(note.getAttribute('title')).toContain('listed on Needs You');
    fireEvent.click(note);
    expect(button()).toBeNull();
    expect(new URLSearchParams(window.location.search).get('off')).toBe('none');
  });

  it('says old asks when only old ones are hidden', () => {
    start('/?off=m2', [roamy, m2With(ask('b', OLD), ask('c', OLD))]);

    expect(button()).toHaveTextContent('2 old asks on hidden Macs');
  });

  it('is not there with every Mac on, with nothing asked, or on Needs You', async () => {
    const hub = start('/', [roamy, m2With(ask('a', HOUR))]);

    expect(button()).toBeNull();
    await act(async () => {});
    expect(hub.sent).not.toContain('rig.waiting');
  });

  it('leaves the button off Needs You, which has its own note', () => {
    start('/?page=needs-you&off=m2', [roamy, m2With(ask('a', HOUR))]);

    expect(button()).toBeNull();
    expect(screen.getByTestId('hidden-macs-note')).toHaveTextContent('1 more on hidden Macs');
  });

  it('counts the gates of a hidden Mac, on the strip', async () => {
    start('/?off=m2', [roamy, m2With()], [gate]);

    expect(await screen.findByTestId('hidden-asks')).toHaveTextContent(/asks? on hidden Macs/);
  });

  it('says so when a hidden Mac’s gates cannot be read', async () => {
    start('/?off=m2', [roamy, m2With()], 'refused');

    const note = await screen.findByTestId('hidden-asks');

    expect(note).toHaveTextContent('Gates unread on hidden Macs');
    expect(note.getAttribute('title')).toContain('is not counted');
  });

  it('counts a hidden Mac’s gates on Needs You too', async () => {
    start('/?page=needs-you&off=m2', [roamy, m2With()], [gate]);

    expect(await screen.findByTestId('hidden-macs-note')).toHaveTextContent(/on hidden Macs/);
  });

  it('never says nothing is waiting when what waits is on a hidden Mac', async () => {
    start('/?page=needs-you&off=m2', [m2With(ask('a', HOUR)), calmM4()]);

    const page = screen.getByTestId('ar-needs-you');

    expect(await within(page).findByTestId('ny-empty')).toHaveTextContent(
      "Nothing on the Macs you're showing; 1 waiting on hidden Macs"
    );
    expect(within(page).getByTestId('ny-total')).toHaveTextContent('1 waiting on hidden Macs');
    expect(within(page).getByTestId('ny-total')).not.toHaveTextContent('0 waiting');
    expect(page).not.toHaveTextContent('on every machine');
  });

  it('still says what waits on a hidden Mac under a filter that has none of it', async () => {
    start('/?page=needs-you&off=m2', [m2With(ask('a', HOUR), ask('b', HOUR)), calmM4()]);
    fireEvent.click(screen.getByTestId('ny-filter-blocked'));

    const page = screen.getByTestId('ar-needs-you');

    expect(within(page).getByTestId('ny-total')).toHaveTextContent('2 waiting on hidden Macs');
    expect(await within(page).findByTestId('ny-empty')).toHaveTextContent(
      "Nothing under Blocked on the Macs you're showing; 2 waiting on hidden Macs"
    );
  });

  it('does not say nothing is waiting under a filter while other filters hold asks', async () => {
    start('/?page=needs-you', [m2With(ask('a', HOUR))]);
    fireEvent.click(screen.getByTestId('ny-filter-blocked'));

    expect(await screen.findByTestId('ny-empty')).toHaveTextContent(
      'Nothing under Blocked; 1 waiting under other filters'
    );
  });
});

describe('the Rigs drawer', () => {
  it('says how many are blocked on hidden Macs', () => {
    start('/?off=roamy', [roamy, m2With()]);
    fireEvent.click(screen.getByTestId('rig-drawer-tab'));

    expect(
      within(screen.getByTestId('rig-drawer')).getByTestId('hidden-macs-note')
    ).toHaveTextContent(/\d blocked on hidden Macs/);
  });
});
