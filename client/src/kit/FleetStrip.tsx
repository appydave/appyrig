import type { FleetMachine } from '@appydave/shared';
import { queueProblems } from '@client/domain/fleet/views/core/queueCap.js';
import { visibleMachines, type MacSwitch } from '@client/domain/fleet/macs/macs.js';
import { MacChip } from '@client/kit/macs/MacChip.js';
import '@client/kit/macs/macs.css';
import { StripAttention } from '@client/kit/blocked/StripAttention.js';
import type { FleetSocket, HubLink } from '@client/domain/fleet/useFleet.js';
import { blockedSeats, countSeats } from '@client/domain/fleet/blocked/blocked.js';

/** The collector's wording when nothing listens on the OpenRig port (collector/src/adapters/sources.ts). */
const NO_DAEMON = /no OpenRig daemon running/;

interface Props {
  /** Every machine: a switched-off Mac keeps its pill, dimmed. */
  machines: FleetMachine[];
  macs: MacSwitch;
  now: number;
  link: HubLink;
  received: boolean;
  error: string | null;
  getSocket: () => FleetSocket;
  /** The screen showing. */
  page: string;
  /** A blocked-seat alert opens that seat. */
  onOpen: (key: string) => void;
}

function hubMessage(link: HubLink, received: boolean): string | null {
  if (link === 'unauthorised') {
    return 'Not signed in · open this page once with ?token=<hub token>';
  }

  if (link === 'disconnected') {
    return 'Hub disconnected · showing last-known state';
  }

  if (!received) {
    return 'Connecting to hub…';
  }

  return null;
}

/** Open handoffs or bad rows missing from a Mac's queue list, said on every screen. */
function QueueAlerts({ machines }: { machines: FleetMachine[] }) {
  return machines.flatMap((fm) =>
    queueProblems(fm).map((text) => (
      <span key={`${fm.machine.id}:${text}`} className="alert" data-kind="error">
        ✕ {fm.machine.label} · {text}
      </span>
    ))
  );
}

function AsleepNote({ asleep }: { asleep: FleetMachine[] }) {
  return asleep.length > 0 ? (
    <span className="fresh">
      Handoffs into {asleep.map((m) => m.machine.label).join(', ')} will bounce until it wakes
    </span>
  ) : null;
}

export default function FleetStrip(props: Props) {
  const { machines, macs, now, link, received, error } = props;
  const shown = visibleMachines(machines, macs.off);
  const counts = countSeats(shown);
  const blocked = blockedSeats(shown);
  const hub = hubMessage(link, received);
  const asleep = shown.filter((m) => m.liveness === 'asleep');
  const sourceProblems = machines.flatMap((fm) =>
    (['daemon', 'tmux'] as const)
      .filter((src) => !fm.snapshot.sources[src].ok)
      .map((src) => {
        const err = fm.snapshot.sources[src].error;
        // A machine that simply doesn't run OpenRig is a fact, not a fault.
        const absent = src === 'daemon' && !!err && NO_DAEMON.test(err);

        return {
          key: `${fm.machine.id}:${src}`,
          absent,
          text: absent
            ? `${fm.machine.label} · no OpenRig on this machine (tmux seats only)`
            : `${fm.machine.label} · ${src} unreadable${err ? `: ${err}` : ''}`,
        };
      })
  );

  return (
    <section
      className="strip"
      aria-label="Fleet"
      data-testid="fleet-strip"
      data-needs-you={blocked.length > 0}
    >
      {hub && (
        <span
          className="alert"
          data-kind={link === 'connected' ? 'muted' : 'error'}
          data-testid="hub-status"
        >
          {hub}
        </span>
      )}
      {machines.map((fm) => (
        <MacChip
          key={fm.machine.id}
          fm={fm}
          now={now}
          link={link}
          macs={macs}
          several={machines.length > 1}
          shownCount={shown.length}
        />
      ))}
      {machines.length > 1 && (
        <button
          type="button"
          className="mac-all"
          data-testid="mac-all"
          disabled={macs.off.size === 0}
          title="Show every Mac"
          onClick={macs.showAll}
        >
          all
        </button>
      )}
      <StripAttention {...props} />
      {received && machines.length === 0 && (
        <span className="fresh">No machine has reported to the hub yet.</span>
      )}
      {machines.length > 0 && <span className="sep" />}
      {machines.length > 0 && (
        <span className="counts" data-testid="fleet-counts">
          <b>{counts.byStatus.working}</b> working · <b>{counts.byStatus.idle}</b> idle ·{' '}
          <b data-status="blocked">{counts.byStatus.blocked}</b> blocked ·{' '}
          <b>{counts.byStatus.stopped}</b> stopped
          {counts.byStatus.unknown > 0 && (
            <>
              {' '}
              · <b>{counts.byStatus.unknown}</b> unknown
            </>
          )}
          {counts.paused > 0 && (
            <>
              {' '}
              · <b>{counts.paused}</b> paused (asleep)
            </>
          )}
        </span>
      )}
      <span className="strip-end">
        {sourceProblems.map((p) =>
          p.absent ? (
            <span key={p.key} className="alert" data-kind="muted" data-testid="no-openrig">
              {p.text}
            </span>
          ) : (
            <span key={p.key} className="alert" data-kind="error">
              ✕ {p.text}
            </span>
          )
        )}
        <QueueAlerts machines={machines} />
        {blocked.length === 0 && <AsleepNote asleep={asleep} />}
        {error && (
          <span className="alert" data-kind="error" title={error}>
            ✕ {error}
          </span>
        )}
      </span>
    </section>
  );
}
