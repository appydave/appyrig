import { useMemo } from 'react';
import type { FleetMachine } from '@appydave/shared';
import type { MacSwitch } from '@client/domain/fleet/macs/macs.js';
import type { FleetSocket } from '@client/domain/fleet/useFleet.js';
import { BlockedMenu } from './BlockedMenu.js';
import { hiddenAsks } from '@client/domain/needs-you/hidden.js';
import { STALE_DAYS, buildNeeds } from '@client/domain/needs-you/model.js';
import { useAttention } from '@client/kit/data/useAttention.js';
import { useGates } from '@client/kit/data/useGates.js';
import '@client/kit/macs/macs.css';

export interface StripAttentionProps {
  machines: FleetMachine[];
  macs: MacSwitch;
  now: number;
  getSocket: () => FleetSocket;
  /** The screen showing: Needs You has a note of its own for hidden asks. */
  page: string;
  /** A blocked-seat row opens that seat. */
  onOpen: (key: string) => void;
}

/** What the strip says needs attention: the Blocked pill, then "3 asks on hidden Macs". */
export function StripAttention(props: StripAttentionProps) {
  return (
    <>
      <BlockedMenu machines={props.machines} macs={props.macs} onOpen={props.onOpen} />
      <HiddenAsks {...props} />
    </>
  );
}

/** Gates are read for the switched-off Macs only, so nothing is fetched while every Mac is on. */
function HiddenAsks({ machines, macs, now, getSocket, page }: StripAttentionProps) {
  const hidden = useMemo(
    () => (page === 'needs-you' ? [] : machines.filter((m) => macs.off.has(m.machine.id))),
    [machines, macs.off, page]
  );
  const { byRig, unread } = useGates(hidden, getSocket);
  const attention = useAttention(getSocket, hidden.length > 0);
  const said = hiddenAsks({
    asks: buildNeeds(hidden, { gates: byRig, attention }, now),
    unread,
    asleep: hidden.filter((m) => m.liveness === 'asleep').map((m) => m.machine.label),
    off: hidden.map((m) => m.machine.id),
    staleDays: STALE_DAYS,
  });

  // `hidden` is empty the moment a Mac is switched back on, before the old read is replaced
  if (!said || !hidden.length) {
    return null;
  }

  return (
    <button
      type="button"
      className="mac-hidden-note"
      data-testid="hidden-asks"
      title={said.title}
      onClick={() => macs.show(said.ids)}
    >
      {said.label}
    </button>
  );
}
