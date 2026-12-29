import type { FleetMachine } from '@appydave/shared';
import { pressureOf } from '@client/domain/fleet/health.js';
import type { MacSwitch } from '@client/domain/fleet/macs/macs.js';
import { freshness } from '@client/domain/fleet/model.js';
import type { HubLink } from '@client/domain/fleet/useFleet.js';

const seatWords = (n: number) => `${n} seat${n === 1 ? '' : 's'}`;

function switchTitle(label: string, off: boolean, lastOn: boolean): string {
  if (lastOn) {
    return 'the only Mac shown';
  }

  return off ? `show ${label}` : `hide ${label}`;
}

function healthTitle(p: ReturnType<typeof pressureOf>): string {
  return p.kind === 'no-data' || p.kind === 'unavailable'
    ? `Memory pressure: ${p.word}. ${p.reason ?? ''}`
    : `Memory: ${p.word}. ${p.basis ?? ''} Open Machines for memory, swap and processes.`;
}

const SHORT_WORD: Partial<Record<string, string>> = { 'no-data': 'no data', unavailable: 'n/a' };

/**
 * S6: memory pressure, glyph + word; the reason or detail on hover. A click toggles the strip's
 * detail in place (StripShell); it never navigates.
 */
function HealthMark({ fm, now }: { fm: FleetMachine; now: number }) {
  const p = pressureOf(fm, now);
  const short = SHORT_WORD[p.kind] ?? p.word;
  const title = healthTitle(p);

  return (
    <button
      type="button"
      className="health-mark"
      data-testid="health-mark"
      data-kind={p.kind}
      title={title}
      aria-label={`${fm.machine.label} ${title}`}
    >
      {p.glyph} {short}
    </button>
  );
}

interface Props {
  fm: FleetMachine;
  now: number;
  link: HubLink;
  macs: MacSwitch;
  /** More than one Mac reports, so there is something to choose between. */
  several: boolean;
  /** How many Macs the switch shows now. */
  shownCount: number;
}

/** The dot, name and state: the whole of it turns this Mac on or off. */
function SwitchButton({ fm, now, link, macs, shownCount }: Props) {
  const f = freshness(fm, now, link === 'connected');
  const off = macs.off.has(fm.machine.id);
  const n = fm.snapshot.seats.length;
  const does = switchTitle(fm.machine.label, off, !off && shownCount === 1);

  return (
    <button
      type="button"
      className="mac-switch"
      data-testid="mac-switch"
      aria-pressed={!off}
      title={`${seatWords(n)} · ${does}`}
      onClick={() => macs.toggle(fm.machine.id)}
    >
      <span className="dot" style={{ background: 'var(--pip)' }} data-pulse={f.level === 'live'} />
      {fm.machine.label}
      {/* S6: the per-machine seat count is on the hover and the Machines card, so three machines
          and their pressure marks stay on one row at 1440 px. */}
      <span className="fresh">
        {f.label}
        {fm.liveness === 'asleep' ? ` · ${seatWords(n)} paused` : ''}
      </span>
    </button>
  );
}

/** One Mac's pill in the strip. A switched-off Mac keeps it, dimmed, to be turned back on. */
export function MacChip(props: Props) {
  const { fm, now, link, macs, several, shownCount } = props;
  const level = freshness(fm, now, link === 'connected').level;
  const off = macs.off.has(fm.machine.id);

  return (
    <span
      className="machine"
      data-testid="machine-chip"
      data-machine-id={fm.machine.id}
      data-liveness={fm.liveness}
      data-level={level}
      data-pip={level === 'live' ? 'working' : 'asleep'}
      data-mac-off={off || undefined}
    >
      <SwitchButton {...props} />
      <HealthMark fm={fm} now={now} />
      {several && (
        <button
          type="button"
          className="mac-only"
          data-testid="mac-only"
          disabled={!off && shownCount === 1}
          title={`Show only ${fm.machine.label}`}
          onClick={() => macs.only(fm.machine.id)}
        >
          only
        </button>
      )}
    </span>
  );
}
