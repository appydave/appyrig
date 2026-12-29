import type { FleetMachine, Seat } from '@appydave/shared';
import { entryOf } from '@client/domain/fleet/seats.js';
import { blockedBecause, blockedDetail, blockedLine, blockedSeats } from './blocked.js';

/** The reasons OpenRig and the collector send, in plain words. */
const PLAIN_REASON: Record<string, string> = {
  hook_trust_gate: 'Wants you to review its hooks',
  trust_gate: 'Wants you to trust its folder',
  permission_prompt: 'Asking for permission',
  permission_request_unverified: 'May be asking for permission',
  selection_prompt: 'Wants you to pick an option',
  needs_input: 'Waiting for your answer',
  dialog_owns_input: 'A dialog on its screen is waiting for you',
  usage_limit: 'Out of usage until the limit resets',
};

/** The blocked reason for people; a reason not listed reads with spaces for underscores. */
function blockedPlain(seat: Seat): string {
  const raw = blockedBecause(seat);
  const known = PLAIN_REASON[raw.replace(/ /g, '_')];

  if (known) {
    return known;
  }

  const spaced = raw.replace(/_/g, ' ');

  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** A blocked seat as the strip's list shows it. */
export function blockedRows(machines: FleetMachine[]) {
  return blockedSeats(machines).map((t) => ({
    ...entryOf(t),
    why: blockedPlain(t.seat),
    detail: blockedDetail(t.seat),
    /** The reason as sent, for the tooltip. */
    raw: blockedLine(t.seat),
  }));
}

/** "queue-worker is stopped: wants you to review its hooks", then the question on screen if any. */
export function stoppedSummary(entryName: string, seat: Seat): string {
  const why = blockedPlain(seat);
  const detail = blockedDetail(seat);
  const words = `${entryName} is stopped: ${why.charAt(0).toLowerCase()}${why.slice(1)}`;

  return detail ? `${words} — ${detail}` : words;
}
