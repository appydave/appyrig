import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import type { AccountCheckOutput } from '@appydave/shared';
import { answeringSocket, pageCtx } from '@client/pages/page-test-kit.js';
import { AccountCheckCard } from './AccountCheckCard.js';

const NOW = Date.parse('2026-12-31T03:00:00.000Z');
const answer = (over: Partial<AccountCheckOutput>): AccountCheckOutput => ({
  verdict: 'right',
  why: 'made-up reason',
  checkedAt: new Date(NOW).toISOString(),
  different: ['made-up-seat@made-up'],
  ...over,
});

function card(value?: AccountCheckOutput) {
  const { socket, sent } = answeringSocket(value ? { 'account.check': value } : {});

  render(<AccountCheckCard getSocket={pageCtx([], socket, NOW).getSocket} />);

  return { sent, el: () => screen.getByTestId('account-check') };
}

const verdictText = () => screen.getByTestId('account-check-verdict').textContent;

describe('the M2 agents’ account card', () => {
  it('while loading, shows no verdict', () => {
    const { el, sent } = card(answer({}));

    expect(el().dataset.state).toBe('loading');
    expect(verdictText()).toBe('Checking…');
    expect(sent).toEqual(['account.check']);
  });

  it('when the hub does not answer the verb, says so and shows no verdict', async () => {
    const { el } = card();

    await waitFor(() => expect(el().dataset.state).toBe('unreachable'));
    expect(verdictText()).toBe('No answer from the hub');
    expect(el().textContent).not.toMatch(/Right account|Wrong account|Can't tell/);
  });

  it.each([
    ['right', 'Right account'],
    ['wrong', 'Wrong account'],
    ['cant-tell', "Can't tell"],
  ] as const)(
    'shows %s with its reason, when it was checked and what right means',
    async (v, text) => {
      const { el } = card(
        answer({
          verdict: v,
          ...(v === 'wrong' ? { otherLastAnswered: '2026-12-31T02:00:00.000Z' } : {}),
        })
      );

      await waitFor(() => expect(el().dataset.state).toBe(v));
      expect(verdictText()).toBe(text);
      expect(el().textContent).toContain('M2 agents’ account');
      expect(el().textContent).toContain('made-up reason');
      expect(el().textContent).toContain('Right means the same account as the M4');
      expect(screen.getByTestId('account-check-checked').textContent).toMatch(/^Checked \d/);
      expect(screen.getByTestId('account-check-other').textContent).toMatch(
        v === 'wrong' ? /other account last answered \d/i : /^$/
      );
      // seat names are not needed on the card
      expect(el().textContent).not.toContain('made-up-seat');
    }
  );
});
