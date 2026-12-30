import type { Seat } from '@appydave/shared';

/**
 * Why OpenRig says this seat needs attention, or null. The one rule behind "stuck" on the Wall and
 * the Graph. A collector too old to word a reason is read from OpenRig's lifecycle state.
 */
export function attentionOf(seat: Seat): string | null {
  const flagged = seat.lifecycleState === 'attention_required' ? 'flagged by OpenRig' : null;

  return seat.attentionReason ?? flagged;
}
