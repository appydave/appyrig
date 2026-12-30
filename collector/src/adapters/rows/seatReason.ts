import { z } from 'zod';
import { ATTENTION_REASON_MAX } from '@appydave/shared';
import { redactString } from '@collector/redact.js';

/**
 * Why a seat needs attention, from the same node fields OpenRig's own predicate reads
 * (`seatNeedsAttention`). OpenRig decides whether; this only words the reason.
 */

const text = z.string().nullish().catch(null);

const Facts = z.looseObject({
  needsAttention: z.boolean().optional().catch(undefined),
  lifecycleState: text,
  sessionStatus: text,
  startupStatus: text,
  latestError: text,
  heldReason: text,
  intentionallyStopped: z.boolean().optional().catch(undefined),
  startedWithoutRequired: z.array(z.unknown()).nullish().catch(null),
  arbitratedNeedsInput: z.boolean().nullish().catch(null),
  agentActivity: z
    .looseObject({ state: text, reason: text, stale: z.unknown().optional() })
    .nullish()
    .catch(null),
  identityVerdict: z.looseObject({ reason: text }).nullish().catch(null),
  recoveryGuidance: z.looseObject({ summary: text }).nullish().catch(null),
});

type Node = z.infer<typeof Facts>;

/** Recorded running, but its terminal server gave no answer: OpenRig's CLI says so ahead of all else. */
const notAnswering = (n: Node): boolean =>
  !n.intentionallyStopped &&
  (n.lifecycleState === 'not_answering' ||
    (n.sessionStatus === 'running' && n.identityVerdict?.reason === 'tmux_not_answering'));

const usageLimited = (n: Node): boolean =>
  n.agentActivity?.reason === 'usage_limit' && n.agentActivity.stale === false;

const asksForInput = (n: Node): boolean =>
  n.arbitratedNeedsInput ?? n.agentActivity?.state === 'needs_input';

/** The first that applies names the reason: the most specific first. */
const REASONS: ((n: Node) => string | false | null | undefined)[] = [
  (n) => usageLimited(n) && 'usage limit reached',
  (n) => n.agentActivity?.reason === 'provider_auth_error' && 'sign-in failed',
  (n) => n.agentActivity?.reason === 'provider_billing_error' && 'billing problem',
  (n) => n.startupStatus === 'failed' && `startup failed: ${n.latestError ?? 'no error recorded'}`,
  (n) => asksForInput(n) && 'waiting for input',
  (n) => n.heldReason && `held: ${n.heldReason}`,
  (n) => n.latestError && `error: ${n.latestError}`,
  (n) => (n.startedWithoutRequired?.length ?? 0) > 0 && 'started without a required file',
  (n) => n.startupStatus === 'attention_required' && 'startup needs attention',
  (n) => n.recoveryGuidance?.summary,
  (n) => n.identityVerdict?.reason && `identity check: ${n.identityVerdict.reason}`,
];

/** OpenRig's flag; an OpenRig that serves none is read from the lifecycle state. */
const flagged = (n: Node): boolean => n.needsAttention ?? n.lifecycleState === 'attention_required';

const worded = (n: Node): string => {
  for (const reason of REASONS) {
    const said = reason(n);

    if (said) {
      return said;
    }
  }

  return 'flagged by OpenRig';
};

/** Null when the seat needs none. A usage limit counts even unflagged, as OpenRig's CLI counts it. */
export function attentionReasonOf(node: unknown): string | null {
  const n = Facts.safeParse(node).data;

  if (!n) {
    return null;
  }

  if (notAnswering(n)) {
    return 'terminal not answering';
  }

  return flagged(n) || usageLimited(n)
    ? redactString(worded(n)).slice(0, ATTENTION_REASON_MAX)
    : null;
}
