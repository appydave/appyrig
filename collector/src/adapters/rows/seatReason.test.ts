import { describe, expect, it } from 'vitest';
import { attentionReasonOf } from './seatReason.js';

/** Made-up nodes in the shape of OpenRig 0.8.6's GET /api/rigs/:id/nodes. */
const flagged = (over: object) => attentionReasonOf({ needsAttention: true, ...over });
const limited = {
  agentActivity: { state: 'unknown', reason: 'usage_limit', stale: false },
};

describe('why a seat needs attention', () => {
  it.each([
    ['usage limit reached', limited],
    ['sign-in failed', { agentActivity: { state: 'unknown', reason: 'provider_auth_error' } }],
    ['billing problem', { agentActivity: { state: 'unknown', reason: 'provider_billing_error' } }],
    ['startup failed: boom', { startupStatus: 'failed', latestError: 'boom' }],
    ['startup failed: no error recorded', { startupStatus: 'failed' }],
    ['waiting for input', { agentActivity: { state: 'needs_input' } }],
    ['waiting for input', { arbitratedNeedsInput: true }],
    ['held: made up', { heldReason: 'made up' }],
    ['error: boom', { latestError: 'boom' }],
    ['started without a required file', { startedWithoutRequired: ['a.md'] }],
    ['startup needs attention', { startupStatus: 'attention_required' }],
    ['look at the pane', { recoveryGuidance: { summary: 'look at the pane' } }],
    ['identity check: pane_missing', { identityVerdict: { reason: 'pane_missing' } }],
    ['flagged by OpenRig', {}],
  ])('words %s', (words, node) => {
    expect(flagged(node)).toBe(words);
  });

  it('follows OpenRig’s flag, not the fields', () => {
    expect(attentionReasonOf({ needsAttention: false, latestError: 'boom' })).toBeNull();
    expect(attentionReasonOf({ lifecycleState: 'attention_required' })).toBe('flagged by OpenRig');
    expect(attentionReasonOf({ lifecycleState: 'running' })).toBeNull();
    expect(attentionReasonOf(null)).toBeNull();
  });

  it('counts a usage limit even unflagged, and not a stale one', () => {
    expect(attentionReasonOf({ needsAttention: false, ...limited })).toBe('usage limit reached');
    expect(
      attentionReasonOf({ agentActivity: { ...limited.agentActivity, stale: true } })
    ).toBeNull();
  });

  it('says a terminal is not answering, unless it was stopped on purpose', () => {
    const silent = { sessionStatus: 'running', identityVerdict: { reason: 'tmux_not_answering' } };

    expect(attentionReasonOf({ lifecycleState: 'not_answering' })).toBe('terminal not answering');
    expect(attentionReasonOf(silent)).toBe('terminal not answering');
    expect(
      attentionReasonOf({ lifecycleState: 'not_answering', intentionallyStopped: true })
    ).toBeNull();
  });

  it('redacts what it quotes', () => {
    const secret = 'ghp_' + 'a1B2c3D4e5F6g7H8';

    expect(flagged({ latestError: `token ${secret}` })).not.toContain(secret);
  });
});
