import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { FleetMachine, Seat } from '@appydave/shared';
import { answeringSocket, pageCtx } from '@client/pages/page-test-kit.js';
import { fleetMachine, snapshot } from '@client/test/fleetFixtures.js';
import { page as wall } from './index.js';

const NOW = Date.parse('2026-10-18T12:00:00.000Z');
const base = fleetMachine(snapshot('m2'));

/** One made-up row per state: what OpenRig's reason reads as on the card. */
const STATES: [string, Partial<Seat>][] = [
  ['terminal not answering', { status: 'unknown', sessionStatus: 'running' }],
  ['usage limit reached', { status: 'unknown', sessionStatus: 'running' }],
  ['held: made up', { status: 'idle', sessionStatus: 'attached' }],
];

describe('a Wall card for each state', () => {
  const Page = wall.component;

  it.each(STATES)('shows %s, with the age of a stale reading', (reason, over) => {
    const seat: Seat = {
      ...base.snapshot.seats[0]!,
      ...over,
      lifecycleState: 'attention_required',
      attentionReason: reason,
      contextUsedPct: 43,
      contextFresh: false,
      contextSampledAt: '2026-10-18T09:00:00.000Z',
    };
    const fm: FleetMachine = {
      ...base,
      liveness: 'live',
      snapshot: { ...base.snapshot, seats: [seat] },
    };

    localStorage.clear();
    render(<Page ctx={pageCtx([fm], answeringSocket().socket, NOW)} />);

    const card = screen.getByTestId('ar-seat-card');

    expect(card).toHaveTextContent(reason);
    expect(card).toHaveTextContent('43% (3h old)');
    expect(card.getAttribute('data-flags')).toContain('stuck');
  });
});
