import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { FleetMachine } from '@appydave/shared';
import { blockedSeats } from '@client/domain/fleet/blocked/blocked.js';
import { readStoredJson, writeStoredJson } from '@client/lib/storage/storage.js';
import './macs.css';

export interface Folds {
  has: (id: string) => boolean;
  toggle: (id: string) => void;
}

const keyFor = (screen: string) => `appyrig.v2.folded.${screen}`;

function readFolded(screen: string): string[] {
  const v = readStoredJson(keyFor(screen), []);

  return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
}

/** The screens a rig pick can scroll to. The drawer keeps its own folds: a pick there is on show. */
const PICK_SCREENS = ['wall', 'graph'];
const UNFOLD = 'appyrig:unfold';

/**
 * The viewer picked a rig on this Mac, so it unfolds on the screens that show the pick, mounted or
 * not. Only a real pick calls this: a reload, a page change or Back leaves folds as they are.
 */
export function unfoldMac(id: string): void {
  for (const screen of PICK_SCREENS) {
    writeStoredJson(
      keyFor(screen),
      readFolded(screen).filter((x) => x !== id)
    );
  }

  window.dispatchEvent(new CustomEvent(UNFOLD, { detail: id }));
}

/** The Macs folded on one screen, remembered in this browser. Each screen keeps its own. */
export function useFoldedMacs(screen: string): Folds {
  const [ids, setIds] = useState(() => readFolded(screen));
  const change = useCallback(
    (next: (was: string[]) => string[]) =>
      setIds((was) => {
        const now = next(was);

        writeStoredJson(keyFor(screen), now);

        return now;
      }),
    [screen]
  );
  const toggle = useCallback(
    (id: string) =>
      change((was) => (was.includes(id) ? was.filter((x) => x !== id) : [...was, id])),
    [change]
  );

  useEffect(() => {
    if (!PICK_SCREENS.includes(screen)) {
      return;
    }

    const unfold = (e: Event) => {
      if (e instanceof CustomEvent) {
        setIds((was) => was.filter((x) => x !== e.detail));
      }
    };

    window.addEventListener(UNFOLD, unfold);

    return () => window.removeEventListener(UNFOLD, unfold);
  }, [screen]);

  return { has: (id) => ids.includes(id), toggle };
}

export interface FoldButtonProps {
  folds: Folds;
  id: string;
  /** To say what is blocked on a folded Mac: folding never hides trouble. */
  machines: FleetMachine[];
  /** The heading already says how many are blocked: mark it, without the number. */
  counted?: boolean;
  /** Other trouble to say while folded ("⌛ 2 waiting"). */
  marks?: string[];
  /** The heading itself. */
  children: ReactNode;
}

export function FoldButton({
  folds,
  id,
  machines,
  counted,
  marks = [],
  children,
}: FoldButtonProps) {
  const folded = folds.has(id);
  const blocked = folded ? blockedSeats(machines).filter((t) => t.machine.machine.id === id) : [];

  return (
    <button
      type="button"
      className="mac-fold"
      data-testid="mac-fold"
      aria-expanded={!folded}
      title={folded ? 'Unfold this Mac' : 'Fold this Mac'}
      onClick={() => folds.toggle(id)}
    >
      {/* drawn by CSS, so the heading reads as it did */}
      <span className="mac-fold-caret" aria-hidden="true" />
      {children}
      {blocked.length > 0 && (
        <span className="mac-fold-blocked" data-testid="mac-fold-blocked">
          {counted ? '▲' : `▲ ${blocked.length} blocked`}
        </span>
      )}
      {folded &&
        marks.map((mark) => (
          <span key={mark} className="mac-fold-mark">
            {mark}
          </span>
        ))}
    </button>
  );
}
