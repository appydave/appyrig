import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { FLEET_EVENTS, type FleetMachine } from '@appydave/shared';
import App from '@client/app/App.js';
import { fleetMachine, snapshot, update } from '@client/test/fleetFixtures.js';
import { socketWithEvents } from '@client/test/socketWithEvents.js';

const roamy = fleetMachine(snapshot('roamy--blocked'));
/** A second Mac with running rigs: the Roamy fixture again, as M4. */
const twin = snapshot('roamy--blocked');
const m4 = fleetMachine({ ...twin, machine: { ...twin.machine, id: 'm4', label: 'M4' } });
const fleet = [roamy, m4];

/** The app on `address` (or where the address already is), with the fleet reported. */
function start(address?: string, machines: FleetMachine[] = fleet) {
  if (address) {
    history.replaceState(null, '', address);
  }

  const { socket, fire } = socketWithEvents();
  const view = render(<App getSocket={() => socket} />);

  const push = (machines: FleetMachine[]) => fire(FLEET_EVENTS.UPDATE, update(machines));

  push(machines);

  return { ...view, push };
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

const panelGone = () => waitFor(() => expect(screen.queryByTestId('agent-panel')).toBeNull());

describe('a folded Mac stays folded when one of its rigs was picked earlier', () => {
  /** A Roamy rig picked from the drawer, then Roamy folded on the Wall. */
  const pickThenFold = () => {
    const view = start('/');

    fireEvent.click(within(drawerMac(drawer(), 'Roamy')).getAllByTestId('drawer-rig')[0]!);
    fireEvent.click(fold(wallMac('Roamy')));
    expect(groups(wallMac('Roamy'))).toBe(0);
    expect(new URLSearchParams(window.location.search).get('rig')).toContain('@roamy');

    return view;
  };

  it('through a reload', () => {
    pickThenFold().unmount();
    start();
    expect(groups(wallMac('Roamy'))).toBe(0);
  });

  it('through opening and closing the Agent panel', async () => {
    pickThenFold();
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    fireEvent.keyDown(screen.getByTestId('find-input'), { key: 'Enter' });
    fireEvent.click(screen.getByTestId('apanel-close'));
    await panelGone();
    await new Promise<void>((done) => queueMicrotask(done));
    expect(groups(wallMac('Roamy'))).toBe(0);
  });

  it('through another page and back, by the menu and by Back', async () => {
    pickThenFold();
    fireEvent.click(screen.getByTestId('ar-group-work'));
    fireEvent.click(screen.getByTestId('ar-group-fleet'));
    expect(groups(wallMac('Roamy'))).toBe(0);
    fireEvent.click(screen.getByTestId('ar-group-work'));
    history.back();
    await waitFor(() => expect(screen.getAllByTestId('ar-wall-machine').length).toBeGreaterThan(0));
    expect(groups(wallMac('Roamy'))).toBe(0);
  });

  it('but a pick made on another page unfolds it', () => {
    pickThenFold();
    fireEvent.click(screen.getByTestId('ar-group-work'));
    fireEvent.click(within(drawerMac(drawer(), 'Roamy')).getAllByTestId('drawer-rig')[0]!);
    fireEvent.click(screen.getByTestId('ar-group-fleet'));
    expect(groups(wallMac('Roamy'))).toBeGreaterThan(0);
  });
});

describe('the scroll place', () => {
  it('survives switching a Mac before going Back', async () => {
    let y = 0;

    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y);

    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(((_x: number, to: number) => {
      y = to;
    }) as typeof window.scrollTo);

    start('/');
    y = 300;
    fireEvent.scroll(window);
    fireEvent.click(screen.getByTestId('ar-group-work'));
    expect(y).toBe(0);
    // the browser says so when the new page jumps to the top
    fireEvent.scroll(window);
    fireEvent.click(within(q('[data-machine-id="m4"]')).getByTestId('mac-switch'));
    history.back();
    await waitFor(() => expect(scrollTo).toHaveBeenLastCalledWith(0, 300));
    vi.restoreAllMocks();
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

const docsFromCard = (card: HTMLElement) => {
  fireEvent.click(within(card).getByTestId('ar-card-more'));
  fireEvent.click(within(card).getByTestId('ar-card-docs'));
};

const firstCard = () => screen.getAllByTestId('ar-seat-card')[0]!;
const params = () => new URLSearchParams(window.location.search);

describe('one Close closes the Agent panel', () => {
  it('after the same agent was opened again on another tab', async () => {
    start('/');
    fireEvent.click(within(firstCard()).getByTestId('terminal-card-open'));
    fireEvent.click(screen.getByTestId('apanel-tab-terminal'));
    docsFromCard(firstCard());
    fireEvent.click(screen.getByTestId('apanel-close'));
    await panelGone();
  });

  it('and stays on the page when the agent came from a link', async () => {
    start('/');

    const key = firstCard().dataset.seatKey!;
    const [mac, id] = [key.slice(0, key.indexOf('/')), key.slice(key.indexOf('/') + 1)];
    const link = `/?page=wall&agent=${id}@${mac}&tab=terminal`;

    cleanup();
    start(link);

    const back = vi.spyOn(window.history, 'back');

    docsFromCard(firstCard());
    fireEvent.click(screen.getByTestId('apanel-close'));
    await panelGone();
    expect(back).not.toHaveBeenCalled();
    expect(params().get('page')).toBe('wall');
    back.mockRestore();
  });

  it('by going Back to where it was opened, so the next Back leaves that page', async () => {
    start('/');
    fireEvent.click(screen.getByTestId('ar-group-work'));
    fireEvent.click(screen.getByTestId('ar-group-fleet'));
    openByName(first!);
    fireEvent.click(screen.getByTestId('apanel-close'));
    await panelGone();
    history.back();
    await waitFor(() => expect(params().get('page')).not.toBe('wall'));
  });

  it('and a tab change keeps the Mac switch in the address', () => {
    start('/?off=m4');
    openByName(first!);
    fireEvent.click(screen.getByTestId('apanel-tab-terminal'));
    expect(params().get('off')).toBe('m4');
  });
});

/** Roamy again with one fresh ask to David and one seat OpenRig says needs attention. */
function troubled(): FleetMachine {
  const [asker, waiter] = roamy.snapshot.seats.filter((s) => s.rig === 'kernel');
  const row = (id: string, ageMs: number, ends: { source: string; destination: string }) => ({
    id,
    state: 'pending',
    ...ends,
    priority: null,
    tags: [],
    summary: id,
    createdAt: new Date(Date.now() - ageMs).toISOString(),
    updatedAt: new Date(Date.now() - ageMs).toISOString(),
  });
  const queue = [
    row('ask', 60_000, { source: asker!.id, destination: 'human@kernel' }),
    row('old', 24 * 3600_000, { source: asker!.id, destination: waiter!.id }),
  ];

  const seats = roamy.snapshot.seats.map((s) =>
    s.id === waiter!.id ? { ...s, attentionReason: 'held: made up' } : s
  );

  return { ...roamy, snapshot: { ...roamy.snapshot, queue, seats } };
}

describe('a folded Mac still says what is wrong there', () => {
  // reported from the start: the Graph rebuilds only every few seconds
  const withTrouble = (address: string) => start(address, [troubled(), m4]);

  it('asks and stuck seats on a Graph column, only while folded', () => {
    withTrouble('/?page=graph');

    const column = () => q('[data-machine-col="roamy"]');
    const head = () => column().querySelector('header')!;

    expect(head()).not.toHaveTextContent('asked');
    fireEvent.click(fold(column()));
    expect(head()).toHaveTextContent('1 asked');
    expect(head()).toHaveTextContent(/\d stuck/);
    fireEvent.click(fold(column()));
    expect(head()).not.toHaveTextContent('asked');
  });

  it('counts the lines a folded column takes away', () => {
    start('/?page=graph');

    const caption = () => screen.getByTestId('g2-caption').textContent!;

    expect(caption()).not.toContain('folded');
    fireEvent.click(fold(q('[data-machine-col="m4"]')));
    expect(caption()).toMatch(/\d+ to folded Macs/);
  });

  it('waiting work on a folded Wall heading', () => {
    withTrouble('/');
    expect(wallMac('Roamy')).not.toHaveTextContent('⌛');
    fireEvent.click(fold(wallMac('Roamy')));
    expect(within(wallMac('Roamy')).getByTestId('ar-wall-machine-head')).toHaveTextContent(
      /⌛ \d stuck/
    );
  });
});
