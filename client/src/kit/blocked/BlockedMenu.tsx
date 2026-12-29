import { useEffect, useRef, useState, type RefObject } from 'react';
import type { FleetMachine } from '@appydave/shared';
import { blockedRows } from '@client/domain/fleet/blocked/rows.js';
import { isShown, type MacSwitch } from '@client/domain/fleet/macs/macs.js';
import { HiddenNote } from '@client/kit/macs/HiddenNote.js';
import './blocked.css';

type Row = ReturnType<typeof blockedRows>[number];

/** While open: a press outside closes it, and Esc closes it and nothing behind it. */
function useDismiss(open: boolean, root: RefObject<HTMLSpanElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) {
      return;
    }

    const away = (e: Event) => {
      if (e.target instanceof Node && !root.current?.contains(e.target)) {
        close();
      }
    };

    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
        root.current?.querySelector('button')?.focus();
      }
    };

    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', esc, true);

    return () => {
      window.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', esc, true);
    };
  }, [open, root, close]);
}

/** The list opens under its pill, pulled left as far as it takes to stay in the window. */
function fitInWindow(list: HTMLDivElement | null) {
  if (list) {
    list.style.marginLeft = '0px';

    const over = list.getBoundingClientRect().right - (window.innerWidth - 12);

    list.style.marginLeft = `${Math.min(0, -over)}px`;
  }
}

function BlockedRow({ row, onPick }: { row: Row; onPick: (key: string) => void }) {
  return (
    <button
      type="button"
      className="blocked-row"
      data-testid="blocked-alert"
      title={row.raw}
      onClick={() => onPick(row.key)}
    >
      <b>{row.name}</b>
      <span className="blocked-mac">{row.machineLabel}</span>
      <span className="blocked-why">
        {row.why}
        {row.detail && <small>{row.detail}</small>}
      </span>
    </button>
  );
}

interface Props {
  /** Every machine; the menu says what the switch hides. */
  machines: FleetMachine[];
  macs: MacSwitch;
  onOpen: (key: string) => void;
}

const shut = (set: (v: boolean) => void) => () => set(false);

function useMenu() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const close = useRef(shut(setOpen)).current;

  useDismiss(open, root, close);

  return { open, root, close, flip: () => setOpen((v) => !v) };
}

/** One "Blocked N" pill, however many agents are blocked; its list opens each one. */
export function BlockedMenu({ machines, macs, onOpen }: Props) {
  const { open, root, close, flip } = useMenu();
  const all = blockedRows(machines);
  const rows = all.filter((r) => isShown(macs.off, r.machineId));
  const pick = (key: string) => {
    close();
    onOpen(key);
  };

  if (!all.length) {
    return null;
  }

  return (
    <span className="blocked-menu" ref={root}>
      <button
        type="button"
        className="alert blocked-pill"
        data-testid="blocked-pill"
        data-quiet={rows.length ? undefined : true}
        aria-expanded={open}
        onClick={flip}
      >
        ▲ Blocked {rows.length || `· ${all.length} on hidden Macs`} ▾
      </button>
      {open && (
        <div className="blocked-list" data-testid="blocked-list" ref={fitInWindow}>
          {rows.map((r) => (
            <BlockedRow key={r.key} row={r} onPick={pick} />
          ))}
          <HiddenNote items={all} macs={macs} />
        </div>
      )}
    </span>
  );
}
