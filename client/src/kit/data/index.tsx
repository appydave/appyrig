import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { callVerb } from '@client/domain/fleet/coreCall.js';
import type { FleetSocket } from '@client/domain/fleet/useFleet.js';
import './coverage.css';

/**
 * v2 data layer for the W5 pages: calls the read-only data verbs of
 * the `v2/data-channels` work and says, in words, when a verb is unknown, refused, pending or
 * unsupported, so a page can say so instead of a blank or a false "none".
 *
 * The response types come from `@appydave/shared` (`shared/src/daemondata.ts`). Nothing here
 * writes: every call is a read verb.
 */

export type {
  DataMachine,
  HistoryTransitionRow,
  HistoryTransitionsOutput,
  LibraryGetOutput,
  LibraryItem,
  LibraryListOutput,
  WorkflowListOutput,
} from '@appydave/shared';
import type { WorkflowListOutput } from '@appydave/shared';
import type { DataMachine, DataStatus, Refusal } from '@appydave/shared';

export type WorkflowSpec = WorkflowListOutput['specs'][number];

// ---------------------------------------------------------------- calling

export type VerbState<T> =
  { phase: 'loading' } | { phase: 'ok'; value: T } | { phase: 'refused'; message: string };

type Got<T> =
  | { state: 'loading' }
  | { state: 'ok'; value: T }
  | { state: 'refused'; error: Refusal }
  | { state: 'na' };

/**
 * Asks one read verb once (again when its input changes) and keeps the four states a page shows: loading,
 * ok, refused (with the hub's error) and na (a null input asks nothing). Never throws. The call repeats when
 * `getSocket`, the verb or the input changes, so pass a getter that is stable across renders.
 */
export function useRead<T>(
  getSocket: () => FleetSocket,
  verb: string,
  input: object | null
): Got<T> {
  const dep = JSON.stringify(input);
  const [got, setGot] = useState<Got<T>>({ state: input ? 'loading' : 'na' });

  useEffect(() => {
    if (!input) {
      return setGot({ state: 'na' });
    }

    setGot({ state: 'loading' });

    let live = true;

    void callVerb<T>(getSocket(), verb, input).then((a) => {
      if (live) {
        setGot(a.ok ? { state: 'ok', value: a.value } : { state: 'refused', error: a.error });
      }
    });

    return () => {
      live = false;
    };
    // `dep` describes `input`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getSocket, verb, dep]);

  return got;
}

/** Asks one read verb once (again when its input changes); a null verb asks nothing. Never throws; a refusal is a state. */
export function useVerb<T>(
  getSocket: () => FleetSocket,
  verb: string | null,
  input: Record<string, unknown>
): VerbState<T> {
  const got = useRead<T>(getSocket, verb ?? '', verb ? input : null);

  switch (got.state) {
    case 'ok':
      return { phase: 'ok', value: got.value };
    case 'refused':
      return { phase: 'refused', message: got.error.message };
    default:
      return { phase: 'loading' };
  }
}

/** What to show for one verb: real data, or `sample` (nothing was sent) and the reason why. */
export type Source<T> =
  | { kind: 'loading' }
  | { kind: 'live'; value: T; notes: string[]; real: string[]; other: string[] }
  | { kind: 'sample'; why: string };

const STATUS_WORD: Record<DataStatus, string> = {
  ok: 'ok',
  pending: 'has not sent this yet (older collector, or not collected yet)',
  unsupported: 'runs an OpenRig version without this',
};

/** One line per machine whose data is not `ok`, so a missing machine is never read as an empty one. */
function machineNotes(machines: DataMachine[], label: (id: string) => string): string[] {
  return machines
    .filter((m) => m.status !== 'ok')
    .map((m) => `${label(m.machine)} ${STATUS_WORD[m.status]}${m.reason ? ` (${m.reason})` : ''}.`);
}

/**
 * Real data when the verb answered and at least one machine has data; otherwise `sample`, with the
 * reason: the verb is unknown or refused (it is not on `main` yet), or no machine has data.
 */
export function pick<T>(
  s: VerbState<T>,
  machines: (v: T) => DataMachine[],
  label: (id: string) => string
): Source<T> {
  if (s.phase === 'loading') {
    return { kind: 'loading' };
  }

  if (s.phase === 'refused') {
    return { kind: 'sample', why: `the hub refused the read: ${s.message}` };
  }

  const ms = machines(s.value);

  if (!ms.some((m) => m.status === 'ok')) {
    return {
      kind: 'sample',
      why: ms.length
        ? `no machine has sent this yet. ${machineNotes(ms, label).join(' ')}`
        : 'the hub reported no machines.',
    };
  }

  return {
    kind: 'live',
    value: s.value,
    notes: machineNotes(ms, label),
    real: ms.filter((m) => m.status === 'ok').map((m) => label(m.machine)),
    other: ms.filter((m) => m.status !== 'ok').map((m) => `${label(m.machine)}: ${m.status}`),
  };
}

export function useMachineLabel(machines: { machine: { id: string; label: string } }[]) {
  return useMemo(() => {
    const map = new Map(machines.map((m) => [m.machine.id, m.machine.label]));

    return (id: string) => map.get(id) ?? id;
  }, [machines]);
}

// ---------------------------------------------------------------- display

/**
 * The one "data coverage" line every data page shows, so the caveats stay one line wide:
 * "Real data from M2, M4 · Roamy: pending", with the details behind a disclosure. A source that is
 * not sent reads "Not collected" and keeps the full reason in the disclosure. Unread
 * is always said (never shown as empty). `tail` adds a short fact to the line; `details` is extra
 * content for the disclosure (retention, fallback explanations).
 */
export function Coverage<T>({
  src,
  tail,
  details,
}: {
  src: Source<T>;
  tail?: string;
  details?: ReactNode;
}) {
  if (src.kind === 'loading') {
    return null;
  }

  if (src.kind === 'sample') {
    return (
      <div className="cov cov-sample" data-testid="sample-why">
        <span className="cov-line">
          Not collected · the hub has not sent this{tail ? ` · ${tail}` : ''}
        </span>
        <details className="cov-details">
          <summary>why</summary>
          <p>{src.why}</p>
          {details}
        </details>
      </div>
    );
  }

  const hasMore = src.notes.length > 0 || !!details;

  return (
    <div className="cov" data-testid="coverage">
      <span className="cov-line">
        Real data from {src.real.join(', ')}
        {src.other.length > 0 ? ` · ${src.other.join(' · ')}` : ''}
        {tail ? ` · ${tail}` : ''}
      </span>
      {hasMore && (
        <details className="cov-details">
          <summary>details</summary>
          {src.notes.length > 0 && (
            <ul data-testid="data-notes">
              {src.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          {details}
        </details>
      )}
    </div>
  );
}

export function Loading({ what }: { what: string }) {
  return (
    <p className="quiet" data-testid="ar-loading">
      Reading {what}…
    </p>
  );
}

/** "3h 10m ago" style age from an ISO time ("unknown" when missing). */
export function agoFrom(iso: string | null, now: number): string {
  if (!iso) {
    return 'unknown';
  }

  const m = Math.floor((now - Date.parse(iso)) / 60_000);

  if (Number.isNaN(m)) {
    return 'unknown';
  }

  if (m < 1) {
    return 'just now';
  }

  if (m < 60) {
    return `${m}m ago`;
  }

  if (m < 1440) {
    return `${Math.floor(m / 60)}h ${m % 60}m ago`;
  }

  return `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h ago`;
}
