import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { fleetMachine, snapshot } from '@client/test/fleetFixtures.js';
import { findingSubject } from '@client/domain/health/model.js';
import { Findings } from './Findings.js';

const base = fleetMachine(snapshot('m2'));
const rig = base.snapshot.rigs[0]!;
const seat = { ...base.snapshot.seats[0]!, nodeId: 'node-made-up' };
const fm = { ...base, snapshot: { ...base.snapshot, seats: [seat] } };
const scope = (type: string, rigId: string | null, seatId: string | null = null) => ({
  type,
  rigId,
  seatId,
});

describe('what a health finding is about', () => {
  it('names the seat or the rig, and shows an id it cannot name', () => {
    expect(findingSubject(scope('seat', rig.id, 'node-made-up'), fm.snapshot)).toBe(seat.id);
    expect(findingSubject(scope('rig', rig.id), fm.snapshot)).toBe(`rig ${rig.name}`);
    expect(findingSubject(scope('seat', rig.id, 'gone'), fm.snapshot)).toBe(
      `seat gone in ${rig.name}`
    );
    expect(findingSubject(scope('seat', null, 'gone'), undefined)).toBe(
      'seat gone in an unnamed rig'
    );
    expect(findingSubject(scope('mission', null), fm.snapshot)).toBe('mission');
    expect(findingSubject(undefined, fm.snapshot)).toBe('not said');
  });

  it('puts the name, the explanation and the suggested check on the row', () => {
    const finding = {
      id: 'f1',
      detector: 'made-up.detector',
      severity: 'warning',
      summary: 'A made-up mismatch',
      evaluatedAt: null,
      scope: scope('seat', rig.id, 'node-made-up'),
      status: 'active',
      startedAt: '2026-10-18T09:00:00.000Z',
      explanation: 'The made-up setting differs.',
      suggestedInspection: 'Read the made-up setting.',
    };

    render(<Findings findings={[finding]} fm={fm} />);

    expect(screen.getByTestId('hl2-subject')).toHaveTextContent(seat.id);
    expect(screen.getByTestId('hl2-finding')).toHaveTextContent('The made-up setting differs.');
    expect(screen.getByTestId('hl2-finding')).toHaveTextContent('since 2026-10-18T09:00:00.000Z');
    expect(screen.getByTestId('hl2-check')).toHaveTextContent('Read the made-up setting.');
  });
});
