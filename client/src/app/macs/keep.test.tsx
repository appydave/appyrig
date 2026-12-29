import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { FLEET_EVENTS } from '@appydave/shared';
import App from '@client/app/App.js';
import { fleetMachine, snapshot, update } from '@client/test/fleetFixtures.js';
import { socketWithEvents } from '@client/test/socketWithEvents.js';

const roamy = fleetMachine(snapshot('roamy--blocked'));
/** A second Mac with running rigs: the Roamy fixture again, as M4. */
const twin = snapshot('roamy--blocked');
const m4 = fleetMachine({ ...twin, machine: { ...twin.machine, id: 'm4', label: 'M4' } });
const fleet = [roamy, m4];

/** The app on `address` (or where the address already is), with the fleet reported. */
function start(address?: string) {
  if (address) {
    history.replaceState(null, '', address);
  }

  const { socket, fire } = socketWithEvents();
  const view = render(<App getSocket={() => socket} />);

  fire(FLEET_EVENTS.UPDATE, update(fleet));

  return view;
}

const q = (sel: string) => document.querySelector(sel) as HTMLElement;
const wallMac = (label: string) =>
  screen
    .getAllByTestId('ar-wall-machine')
    .find((s) => within(s).getByTestId('ar-wall-machine-head').textContent!.includes(label))!;
const groups = (el: HTMLElement) => within(el).queryAllByTestId('ar-wall-group').length;
const fold = (el: HTMLElement) => within(el).getByTestId('mac-fold');
const drawer = () => {
  fireEvent.click(screen.getByTestId('rig-drawer-tab'));

  return screen.getByTestId('rig-drawer');
};

const drawerMac = (d: HTMLElement, label: string) =>
  [...d.querySelectorAll<HTMLElement>('.rd-machine')].find((s) =>
    s.querySelector('h3')!.textContent!.includes(label)
  )!;

beforeEach(() => {
  localStorage.clear();
  history.replaceState(null, '', '/');
});

describe('folding a Mac', () => {
  it('folds it on the Wall, remembers it, and still says what is blocked there', () => {
    const view = start('/');

    expect(groups(wallMac('Roamy'))).toBeGreaterThan(0);
    expect(fold(wallMac('Roamy'))).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(fold(wallMac('Roamy')));
    expect(groups(wallMac('Roamy'))).toBe(0);
    expect(fold(wallMac('Roamy'))).toHaveAttribute('aria-expanded', 'false');
    // the Wall's heading already counts them, so its mark does not say the number again
    expect(within(wallMac('Roamy')).getByTestId('mac-fold-blocked').textContent).toBe('▲');
    expect(groups(wallMac('M4'))).toBeGreaterThan(0);
    view.unmount();
    start('/');
    expect(groups(wallMac('Roamy'))).toBe(0);
    fireEvent.click(fold(wallMac('Roamy')));
    expect(groups(wallMac('Roamy'))).toBeGreaterThan(0);
  });

  it('folds a column of the Graph', () => {
    start('/?page=graph');

    const column = () => q('[data-machine-col="roamy"]');

    expect(within(column()).queryAllByTestId('g2-rig').length).toBeGreaterThan(0);
    fireEvent.click(fold(column()));
    expect(within(column()).queryAllByTestId('g2-rig')).toHaveLength(0);
    expect(column()).not.toHaveTextContent('No running rigs');
  });

  it('folds it in the Rigs drawer, apart from the Wall', () => {
    start('/');

    const d = drawer();
    const mac = drawerMac(d, 'Roamy');

    fireEvent.click(fold(mac));
    expect(within(mac).queryAllByTestId('drawer-rig')).toHaveLength(0);
    expect(within(drawerMac(d, 'M4')).queryAllByTestId('drawer-rig').length).toBeGreaterThan(0);
    expect(groups(wallMac('Roamy'))).toBeGreaterThan(0);
  });

  it('unfolds a Mac on the Wall when one of its rigs is picked', () => {
    start('/');
    fireEvent.click(fold(wallMac('Roamy')));
    fireEvent.click(within(drawerMac(drawer(), 'Roamy')).getAllByTestId('drawer-rig')[0]!);
    expect(groups(wallMac('Roamy'))).toBeGreaterThan(0);
  });
});

const openByName = (name: string) => {
  fireEvent.keyDown(window, { key: 'k', metaKey: true });
  fireEvent.change(screen.getByTestId('find-input'), { target: { value: name } });
  fireEvent.keyDown(screen.getByTestId('find-input'), { key: 'Enter' });
};

const onTab = (id: string) =>
  expect(screen.getByTestId(`apanel-tab-${id}`)).toHaveAttribute('aria-selected', 'true');
const tabParam = () => new URLSearchParams(window.location.search).get('tab');
const [first, second] = roamy.snapshot.seats.map((s) => s.id);

describe('the Agent panel keeps its tab', () => {
  it('across another agent and a reload, from the address', () => {
    const view = start('/');

    openByName(first!);
    onTab('documents');
    fireEvent.click(screen.getByTestId('apanel-tab-terminal'));
    expect(tabParam()).toBe('terminal');
    openByName(second!);
    onTab('terminal');
    view.unmount();
    start();
    onTab('terminal');
  });

  it('when closed and opened again', async () => {
    start('/');
    openByName(first!);
    fireEvent.click(screen.getByTestId('apanel-tab-messages'));
    fireEvent.click(screen.getByTestId('apanel-close'));
    await waitFor(() => expect(screen.queryByTestId('agent-panel')).toBeNull());
    expect(tabParam()).toBeNull();
    openByName(second!);
    onTab('messages');
  });

  it('on Back, as it was left', async () => {
    start('/');
    openByName(first!);
    fireEvent.click(screen.getByTestId('apanel-tab-terminal'));
    fireEvent.click(screen.getByTestId('ar-group-work'));
    expect(screen.queryByTestId('agent-panel')).toBeNull();
    expect(tabParam()).toBeNull();
    history.back();
    await waitFor(() => expect(screen.getByTestId('agent-panel')).toBeInTheDocument());
    onTab('terminal');
  });

  it('but a control that names a tab still wins', () => {
    start('/');
    openByName(first!);
    fireEvent.click(screen.getByTestId('apanel-tab-terminal'));

    const card = screen.getAllByTestId('ar-seat-card')[0]!;

    fireEvent.click(within(card).getByTestId('ar-card-more'));
    fireEvent.click(within(card).getByTestId('ar-card-docs'));
    onTab('documents');
    expect(tabParam()).toBeNull();
  });
});
