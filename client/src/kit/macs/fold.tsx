import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { FleetMachine } from '@appydave/shared';
import { blockedSeats } from '@client/domain/fleet/blocked/blocked.js';
import { readStoredJson, writeStoredJson } from '@client/lib/storage/storage.js';
import './macs.css';

export interface Folds {
  has: (id: string) => boolean;
  toggle: (id: string) => void;
}

/** A rig the viewer picked: its Mac unfolds, so the pick is never a no-op. */
interface Picked {
  machineId: string;
  key: string;
}

const keyFor = (screen: string) => `appyrig.v2.folded.${screen}`;

function readFolded(screen: string): string[] {
  const v = readStoredJson(keyFor(screen), []);

  return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
}

/** The Macs folded on one screen, remembered in this browser. Each screen keeps its own. */
export function useFoldedMacs(screen: string, picked?: Picked | null, nonce?: number): Folds {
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
    if (picked) {
      change((was) => was.filter((x) => x !== picked.machineId));
    }
    // a new pick, or the same rig picked again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked?.key, nonce]);

  return { has: (id) => ids.includes(id), toggle };
}

export interface FoldButtonProps {
  folds: Folds;
  id: string;
  /** To say what is blocked on a folded Mac: folding never hides trouble. */
  machines: FleetMachine[];
  /** The heading already says how many are blocked: mark it, without the number. */
  counted?: boolean;
  /** The heading itself. */
  children: ReactNode;
}

export function FoldButton({ folds, id, machines, counted, children }: FoldButtonProps) {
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
    </button>
  );
}
