import type { AccountCheckOutput, CallAnswer } from '@appydave/shared';

/** What the card shows. Loading and no answer are states of their own, never a verdict. */
export interface CheckView {
  state: 'loading' | 'unreachable' | AccountCheckOutput['verdict'];
  title: string;
  why: string;
  checkedAt: string | null;
  otherLastAnswered: string | null;
}

const TITLE: Record<AccountCheckOutput['verdict'], string> = {
  right: 'Right account',
  wrong: 'Wrong account',
  'cant-tell': "Can't tell",
};

const none = { checkedAt: null, otherLastAnswered: null };

/** `answer` is null until the hub has answered once. */
export function checkView(answer: CallAnswer<AccountCheckOutput> | null): CheckView {
  if (!answer) {
    return { state: 'loading', title: 'Checking…', why: 'Asking the hub.', ...none };
  }

  if (!answer.ok) {
    return {
      state: 'unreachable',
      title: 'No answer from the hub',
      why: answer.error.message,
      ...none,
    };
  }

  const { verdict, why, checkedAt, otherLastAnswered } = answer.value;

  return {
    state: verdict,
    title: TITLE[verdict],
    why,
    checkedAt,
    otherLastAnswered: otherLastAnswered ?? null,
  };
}
