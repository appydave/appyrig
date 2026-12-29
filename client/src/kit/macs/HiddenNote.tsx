import type { FleetMachine } from '@appydave/shared';
import { blockedSeats } from '@client/domain/fleet/blocked/blocked.js';
import { onHiddenMacs, type MacSwitch } from '@client/domain/fleet/macs/macs.js';
import './macs.css';

/** "2 more on hidden Macs", where the items would have been. A click turns those Macs back on. */
export function HiddenNote({
  items,
  what = 'more',
  macs,
}: {
  items: readonly { machineId: string }[];
  /** The words between the number and "on hidden Macs". */
  what?: string;
  macs: MacSwitch;
}) {
  const { count, ids } = onHiddenMacs(items, macs.off);

  if (!count) {
    return null;
  }

  return (
    <button
      type="button"
      className="mac-hidden-note"
      data-testid="hidden-macs-note"
      title="Show those Macs"
      onClick={() => macs.show(ids)}
    >
      {count} {what} on hidden Macs
    </button>
  );
}

/** The same note for blocked agents, on the fleet screens that draw them. */
export function HiddenBlocked({
  on = true,
  machines,
  macs,
}: {
  on?: boolean;
  machines: FleetMachine[];
  macs: MacSwitch;
}) {
  const items = blockedSeats(machines).map((t) => ({ machineId: t.machine.machine.id }));

  return on ? <HiddenNote items={items} what="blocked" macs={macs} /> : null;
}
