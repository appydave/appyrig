import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { fleetMachine, snapshot } from '@client/test/fleetFixtures.js';
import { specsAnswer } from '@client/test/specsFixtures.js';
import { answeringSocket, pageCtx, withPickedRig } from '@client/pages/page-test-kit.js';
import { page as specsPage } from './index.js';

/**
 * C74: a rig picked in the Rigs drawer is brought into view inside the Rig specs list, and the page
 * itself never scrolls. jsdom has no layout, so the boxes are given: the list shows 0–100 px and the
 * picked row sits at 150–180 in it, below the part that shows. Scrolling the list moves the row up.
 */
const NOW = Date.parse('2026-10-20T12:00:00.000Z');
const scrolled = new WeakMap<Element, number>();
const rect = (top: number, bottom: number): DOMRect =>
  DOMRect.fromRect({ x: 0, y: top, width: 100, height: bottom - top });

function fakeLayout() {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function box(
    this: Element
  ) {
    const list = document.querySelector('[data-testid="rs-list"]');
    const by = list ? (scrolled.get(list) ?? 0) : 0;

    if (this === list) {
      return rect(0, 100);
    }

    return this.getAttribute('aria-pressed') === 'true' ? rect(150 - by, 180 - by) : rect(0, 20);
  });
  vi.spyOn(Element.prototype, 'scrollTop', 'get').mockImplementation(function get(this: Element) {
    return scrolled.get(this) ?? 0;
  });
  vi.spyOn(Element.prototype, 'scrollTop', 'set').mockImplementation(function set(
    this: Element,
    v: number
  ) {
    scrolled.set(this, v);
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

describe('Rig specs: a drawer pick scrolls the list only (C74)', () => {
  it('moves the list by the row overrun and never calls scrollIntoView', async () => {
    const m2 = fleetMachine(snapshot('m2'));
    const { name, status } = m2.snapshot.rigs[0]!;
    // only the specs verb: the page's command feed is refused, which the list does not need
    const { socket } = answeringSocket({ 'rig.specs': specsAnswer('m2', name, status) });
    const ctx = withPickedRig(pageCtx([m2], socket, NOW), name);
    // scrollIntoView scrolls every scrolling ancestor, the window too: the page must not use it
    const intoView = vi.fn();

    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      value: intoView,
    });
    fakeLayout();
    render(<specsPage.component ctx={ctx} />);
    await waitFor(() => expect(screen.getByTestId('rs-detail-name')).toHaveTextContent(name));
    await act(async () => {});

    expect(intoView).not.toHaveBeenCalled();
    expect(screen.getByTestId('rs-list').scrollTop).toBe(80);
  });
});
