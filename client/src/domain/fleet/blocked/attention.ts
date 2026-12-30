import type { Seat } from '@appydave/shared';
import { ago } from '@client/domain/fleet/views/core/time.js';

/**
 * Why OpenRig says this seat needs attention, or null. The one rule behind "stuck" on the Wall and
 * the Graph. A collector too old to word a reason is read from OpenRig's lifecycle state.
 */
export function attentionOf(seat: Seat): string | null {
  const flagged = seat.lifecycleState === 'attention_required' ? 'flagged by OpenRig' : null;

  return seat.attentionReason ?? flagged;
}

/** "3h old" for a context reading OpenRig calls stale; null for a fresh one, or when not said. */
export function contextAge(seat: Seat | null | undefined, now: number): string | null {
  if (seat?.contextFresh !== false) {
    return null;
  }

  return seat.contextSampledAt ? `${ago(now - Date.parse(seat.contextSampledAt))} old` : 'stale';
}

/** A card's context figure and, when it is stale, its age. */
export const seatContext = (seat: Seat, now: number) => ({
  contextPct: seat.contextUsedPct,
  contextAge: contextAge(seat, now),
});
