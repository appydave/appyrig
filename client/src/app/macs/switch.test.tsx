import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { FLEET_EVENTS, type FleetMachine, type MachineSnapshot } from '@appydave/shared';
import App from '@client/app/App.js';
import { fleetMachine, snapshot, update } from '@client/test/fleetFixtures.js';
import { socketWithEvents } from '@client/test/socketWithEvents.js';

/** A copy of a fixture snapshot under another machine id, so two Macs hold twin agents. */
function twin(of: MachineSnapshot, id: string, label: string): FleetMachine {
  const machine = { ...of.machine, id, label };

  return fleetMachine({ ...of, machine });
}

const roamy = fleetMachine(snapshot('roamy--blocked'));
const m2 = fleetMachine(snapshot('m2'));
const m4 = twin(snapshot('m2'), 'm4', 'M4');
const fleet = [roamy, m2, m4];

function start(machines = fleet) {
  const { socket, fire } = socketWithEvents();
  const view = render(<App getSocket={() => socket} />);
  const push = (list: FleetMachine[]) => fire(FLEET_EVENTS.UPDATE, update(list));

  push(machines);

  return { push, view };
}

const address = () => new URLSearchParams(window.location.search);
const pill = (id: string) =>
  within(document.querySelector(`[data-machine-id="${id}"]`) as HTMLElement).getByTestId(
    'mac-switch'
  );
const commandK = (target: Element | Window = window, mod: 'metaKey' | 'ctrlKey' = 'metaKey') =>
  fireEvent.keyDown(target, { key: 'k', [mod]: true });
const type = (text: string) =>
  fireEvent.change(screen.getByTestId('find-input'), { target: { value: text } });
const press = (key: string) => fireEvent.keyDown(screen.getByTestId('find-input'), { key });
const rows = () => screen.queryAllByTestId('find-row');
const selected = () => rows().find((r) => r.getAttribute('aria-selected') === 'true')!;
/** An agent the m2 fixture holds, so M2 and its twin M4 both have it. */
const seat = m2.snapshot.seats[0]!;
const name = seat.id.split('@')[0]!;
/** The M2 fixture's seats with the first one in this state. */
const seatsOf = (status: 'idle' | 'stopped') =>
  m2.snapshot.seats.map((s) => (s.id === seat.id ? { ...s, status } : s));

beforeEach(() => {
  localStorage.clear();
  history.replaceState(null, '', '/');
});

describe('Find agent', () => {
  it('opens on Command-K or Control-K, also from a field, and Esc gives focus back', () => {
    start();

    const button = screen.getByTestId('find-open');

    button.focus();
    expect(commandK(button, 'ctrlKey')).toBe(false); // the browser's own shortcut is prevented
    expect(screen.getByTestId('find-input')).toHaveFocus();
    press('Escape');
    expect(screen.queryByTestId('find-agent')).toBeNull();
    expect(button).toHaveFocus();

    const field = document.body.appendChild(document.createElement('textarea'));

    field.focus();
    commandK(field);
    expect(screen.getByTestId('find-agent')).toBeInTheDocument();
    field.remove();
  });

  it('opens the agent on Enter, telling twins on two Macs apart', () => {
    start();
    fireEvent.click(screen.getByTestId('find-open'));
    type(name);

    const twins = rows().filter((r) => r.textContent!.startsWith(name));

    expect(twins.map((r) => r.getAttribute('data-agent-key'))).toEqual([
      `m2/${seat.id}`,
      `m4/${seat.id}`,
    ]);
    press('ArrowDown');
    press('Enter');
    expect(screen.queryByTestId('find-agent')).toBeNull();
    expect(screen.getByTestId('agent-panel')).toBeInTheDocument();
    expect(address().get('agent')).toBe(`${seat.id}@m4`);
  });

  it('keeps the selection on the same agent when the hub pushes again', () => {
    const { push } = start();

    commandK();
    type(name);
    press('ArrowDown');

    const key = selected().getAttribute('data-agent-key');
    // a newcomer with the same name that sorts above everyone the query found
    const extra = { ...seat, id: `${name}@000-first`, rig: '000-first' };
    const count = rows().length;

    push([
      roamy,
      { ...m2, snapshot: { ...m2.snapshot, seats: [extra, ...m2.snapshot.seats] } },
      m4,
    ]);
    expect(rows()).toHaveLength(count + 1);
    expect(rows()[0]!.getAttribute('data-agent-key')).toBe(`m2/${extra.id}`);
    expect(selected().getAttribute('data-agent-key')).toBe(key);
  });

  it('keeps the selection on the first result when it stops while the box is open', () => {
    const { push } = start();
    const at = (of: FleetMachine, status: 'idle' | 'stopped') => ({
      ...of,
      snapshot: { ...of.snapshot, seats: seatsOf(status) },
    });

    push([roamy, at(m2, 'idle'), at(m4, 'idle')]);
    commandK();
    type(name);

    const key = `m2/${seat.id}`;

    expect(selected().getAttribute('data-agent-key')).toBe(key);
    push([roamy, at(m2, 'stopped'), at(m4, 'idle')]);
    expect(rows()[0]!.getAttribute('data-agent-key')).toBe(`m4/${seat.id}`);
    expect(selected().getAttribute('data-agent-key')).toBe(key);
  });

  it('searches hidden Macs, marks them, and opening one leaves the switch alone', () => {
    start();
    fireEvent.click(pill('m4'));
    commandK();
    type(name);

    const row = rows().find((r) => r.getAttribute('data-agent-key') === `m4/${seat.id}`)!;

    expect(row).toHaveTextContent('hidden Mac');
    fireEvent.click(row);
    expect(screen.getByTestId('agent-panel')).toBeInTheDocument();
    expect(address().get('off')).toBe('m4');
    expect(pill('m4')).toHaveAttribute('aria-pressed', 'false');
  });

  it('says when nothing matches', () => {
    start();
    commandK();
    type('zzzz');
    expect(screen.getByTestId('find-none')).toHaveTextContent('No agent matches.');
  });
});

describe('the Mac switch', () => {
  it('hides a Mac from the drawer, writes the address, and survives a reload', () => {
    const first = start();

    fireEvent.click(pill('roamy'));
    expect(pill('roamy')).toHaveAttribute('aria-pressed', 'false');
    expect(address().get('off')).toBe('roamy');

    const headings = () =>
      [...document.querySelectorAll('.rd-machine-h')].map(
        (h) => h.querySelector('button')!.childNodes[2]!.textContent
      );
    const rigKeys = () =>
      screen
        .queryAllByTestId('drawer-rig')
        .map((r) => r.getAttribute('data-rig-key')!.split(':')[0]);

    fireEvent.click(screen.getByTestId('rig-drawer-tab'));
    expect(rigKeys()).not.toContain('roamy');
    expect(headings()).toEqual(['M2', 'M4']);
    first.view.unmount();
    history.replaceState(null, '', '/');
    start();
    expect(pill('roamy')).toHaveAttribute('aria-pressed', 'false');
    expect(address().get('off')).toBe('roamy');
  });

  it('takes the address over what is remembered', () => {
    localStorage.setItem('appyrig.v2.macsOff', '["roamy"]');
    history.replaceState(null, '', '/?off=m2');
    start();
    expect(pill('m2')).toHaveAttribute('aria-pressed', 'false');
    expect(pill('roamy')).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows only one Mac, never none, and all again', () => {
    start();
    fireEvent.click(
      within(document.querySelector('[data-machine-id="m4"]') as HTMLElement).getByTestId(
        'mac-only'
      )
    );
    expect(address().get('off')).toBe('m2,roamy');
    fireEvent.click(pill('m4'));
    expect(pill('m4')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('mac-all'));
    expect(address().get('off')).toBe('none');
    expect(pill('m2')).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps a Mac off when it reconnects, shows a new one, and an offline only Mac stays', () => {
    const { push } = start([m2, m4]);

    fireEvent.click(pill('m2'));
    push([m4]);
    push([m2, m4, roamy]);
    expect(pill('m2')).toHaveAttribute('aria-pressed', 'false');
    expect(pill('roamy')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(pill('roamy'));
    push([m2, { ...m4, liveness: 'asleep' }, roamy]);
    expect(pill('m4')).toHaveAttribute('aria-pressed', 'true');
    expect(pill('m4')).toHaveTextContent('asleep');
  });

  it('keeps the switch across Back', () => {
    start();
    fireEvent.click(screen.getByTestId('ar-group-work'));
    fireEvent.click(pill('roamy'));
    history.replaceState(null, '', '/?page=wall');
    fireEvent.popState(window);
    expect(address().get('off')).toBe('roamy');
    expect(pill('roamy')).toHaveAttribute('aria-pressed', 'false');
  });

  it('keeps a chosen rig and an open panel when their Mac goes off', () => {
    const rig = roamy.snapshot.rigs[0]!.name;

    history.replaceState(null, '', `/?page=map&rig=${rig}@roamy`);
    start();
    commandK();
    type(roamy.snapshot.seats[0]!.id);
    press('Enter');
    fireEvent.click(pill('roamy'));
    expect(screen.getByTestId('agent-panel')).toBeInTheDocument();
    expect(screen.getByTestId('rm-body')).toHaveAttribute('data-rig-key', `roamy:${rig}`);
  });
});

describe('the blocked pill', () => {
  it('counts blocked agents in one pill and opens one from its list', () => {
    start();

    const n = roamy.snapshot.seats.filter((s) => s.status === 'blocked').length;

    expect(screen.getByTestId('blocked-pill')).toHaveTextContent(`Blocked ${n}`);
    fireEvent.click(screen.getByTestId('blocked-pill'));

    const list = screen.getAllByTestId('blocked-alert');

    expect(list).toHaveLength(n);
    expect(list[0]).toHaveTextContent('Roamy');
    fireEvent.click(list[0]!);
    expect(screen.getByTestId('agent-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('blocked-list')).toBeNull();
  });

  it('stays, quietly, when every blocked agent is on a hidden Mac, and turns it back on', () => {
    start();
    fireEvent.click(pill('roamy'));
    expect(screen.getByTestId('blocked-pill')).toHaveTextContent(/on hidden Macs/);
    expect(screen.getByTestId('blocked-pill')).toHaveAttribute('data-quiet');
    fireEvent.click(screen.getByTestId('blocked-pill'));
    expect(screen.queryByTestId('blocked-alert')).toBeNull();
    fireEvent.click(within(screen.getByTestId('blocked-list')).getByTestId('hidden-macs-note'));
    expect(pill('roamy')).toHaveAttribute('aria-pressed', 'true');
  });

  it('is not there when nothing is blocked', () => {
    start([m2, m4]);
    expect(screen.queryByTestId('blocked-pill')).toBeNull();
  });
});

describe('Needs You and the switch', () => {
  it('labels each item with its Mac and counts what a hidden Mac holds', () => {
    history.replaceState(null, '', '/?page=needs-you');
    start();
    expect(screen.getAllByTestId('ny-mac').map((e) => e.textContent)).toContain('Roamy');
    fireEvent.click(pill('roamy'));
    expect(screen.queryAllByTestId('ny-mac').map((e) => e.textContent)).not.toContain('Roamy');

    const notes = within(screen.getByTestId('ar-needs-you')).getAllByTestId('hidden-macs-note');

    expect(notes[0]).toHaveTextContent(/more on hidden Macs/);
  });

  it('says why a seat is blocked in plain words, with the raw reason on hover', () => {
    history.replaceState(null, '', '/?page=needs-you');

    const seats = roamy.snapshot.seats.map((s) =>
      s.status === 'blocked' ? { ...s, blockedReason: 'hook_trust_gate' } : s
    );

    start([{ ...roamy, snapshot: { ...roamy.snapshot, seats } }]);

    const card = within(screen.getByTestId('ar-needs-you')).getByText(/is stopped/);

    expect(card).toHaveTextContent('wants you to review its hooks');
    expect(card).not.toHaveTextContent('hook_trust_gate');
    expect(card.getAttribute('title')).toContain('hook_trust_gate');
  });
});
