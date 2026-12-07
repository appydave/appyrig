import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { RigSpecsOutput } from '@appydave/shared';
import { fleetMachine, snapshot } from '@client/test/fleetFixtures.js';
import { bareDraft } from '@client/test/specsFixtures.js';
import { answeringSocket, pageCtx } from '@client/pages/page-test-kit.js';
import { shownCommands } from '@client/domain/specs/focus.js';
import type { RigCommandRow } from '@client/domain/specs/model.js';
import { page as specsPage } from './index.js';

const NOW = Date.parse('2026-10-20T12:00:00.000Z');

describe('C75: the Rig specs page follows a rig launched under another name', () => {
  it('C75: a rig launched under another name selects its spec row, and its links go to that rig', async () => {
    const m2 = fleetMachine(snapshot('m2'));
    const answer: RigSpecsOutput = {
      machines: [
        { machine: 'm2', status: 'ok', reason: null, collectedAt: '2026-10-20T11:59:00.000Z' },
        { machine: 'm4', status: 'ok', reason: null, collectedAt: '2026-10-20T11:59:00.000Z' },
      ],
      specs: [
        {
          ...bareDraft('m2'),
          name: 'workshop',
          launched: true,
          rigStatus: 'running',
          rigName: 'workshop-flistudio',
          launchedOn: [
            { machine: 'm2', rig: 'workshop-flistudio', status: 'running' },
            { machine: 'm4', rig: 'workshop', status: 'stopped' },
          ],
        },
        {
          ...bareDraft('m4'),
          name: 'workshop',
          launched: true,
          rigStatus: 'stopped',
          rigName: 'workshop',
          launchedOn: [
            { machine: 'm2', rig: 'workshop-flistudio', status: 'running' },
            { machine: 'm4', rig: 'workshop', status: 'stopped' },
          ],
        },
      ],
    };
    const { socket } = answeringSocket({
      'rig.specs': answer,
      'rig.commands': () => ({ machines: [], commands: [] }),
    });
    const base = pageCtx([m2], socket, NOW);
    const ctx = {
      ...base,
      pickedRig: { ...base.rigs[0]!, key: 'm2:workshop-flistudio', name: 'workshop-flistudio' },
    };

    render(<specsPage.component ctx={ctx} />);
    await waitFor(() => expect(screen.getAllByTestId('rs-item')).toHaveLength(2));

    const pressed = () =>
      screen.getAllByTestId('rs-item').filter((i) => i.getAttribute('aria-pressed') === 'true');

    await waitFor(() => expect(pressed()).toHaveLength(1));
    expect(pressed()[0]).toHaveTextContent('runs as workshop-flistudio');

    fireEvent.click(
      within(screen.getByTestId('rs-links')).getByRole('button', { name: 'Rig Map' })
    );
    expect(ctx.chooseRig).toHaveBeenCalledWith('m2:workshop-flistudio');
  });

  it('C105: two rigs from one spec on one Mac can each be focused', async () => {
    const m2 = fleetMachine(snapshot('m2'));
    const launches = [
      { machine: 'm2', rig: 'workshop-a', status: 'running' },
      { machine: 'm2', rig: 'workshop-b', status: 'running' },
    ];
    const answer: RigSpecsOutput = {
      machines: [
        { machine: 'm2', status: 'ok', reason: null, collectedAt: '2026-10-20T11:59:00.000Z' },
      ],
      specs: [
        bareDraft('m2'),
        {
          ...bareDraft('m2'),
          name: 'workshop',
          specPath: '/x/workshop/rig.yaml',
          launched: true,
          rigStatus: 'running',
          rigName: 'workshop-a',
          launchedOn: launches,
        },
      ],
    };

    for (const rig of ['workshop-a', 'workshop-b']) {
      const { socket } = answeringSocket({
        'rig.specs': answer,
        'rig.commands': () => ({ machines: [], commands: [] }),
      });
      const base = pageCtx([m2], socket, NOW);
      const ctx = { ...base, pickedRig: { ...base.rigs[0]!, key: `m2:${rig}`, name: rig } };
      const { unmount } = render(<specsPage.component ctx={ctx} />);
      const pressed = () =>
        screen.getAllByTestId('rs-item').filter((i) => i.getAttribute('aria-pressed') === 'true');

      await waitFor(() => expect(screen.getAllByTestId('rs-item')).toHaveLength(2));
      await waitFor(() => expect(pressed()[0]).toHaveTextContent('workshop'));
      expect(pressed()).toHaveLength(1);
      unmount();
    }
  });

  it('the command log of a renamed rig is found by its running name or its spec name', () => {
    const row = (rig: string): RigCommandRow => ({
      machine: 'm2',
      ts: '2026-10-20T11:59:00.000Z',
      actor: 'claude',
      targetHost: 'local',
      command: 'rig ps',
      raw: 'rig ps',
      rig,
      rigs: [],
      cwd: '/x',
      phase: 'ran',
      exitCode: 0,
      interrupted: false,
      stdoutHead: null,
      stderrHead: null,
    });
    const rows = [row('workshop'), row('workshop-flistudio'), row('other')];

    expect(shownCommands(rows, ['workshop', 'workshop-flistudio'], false)).toHaveLength(2);
    expect(shownCommands(rows, 'workshop', false)).toHaveLength(1);
  });
});
