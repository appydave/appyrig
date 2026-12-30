import type { Seat, SeatDetailData, SeatDetailOutput } from '@appydave/shared';

/**
 * What the Agent page draws from the `seat.detail` verb (types come from @appydave/shared). The
 * verb sends the startup file list, the actions (with the text they send), the spec and the peers;
 * it does not send file text, so a real startup file shows its row and "text not sent".
 *
 * When the verb is unknown, refuses, or has nothing for the seat, the page says it was not
 * collected; for a seat that is not an OpenRig seat it says so.
 */
interface StartupFile {
  path: string;
  deliveryHint: string | null;
  required: boolean | null;
  appliesOn: string[];
  /** The file's text; the verb sends none. */
  text: string | null;
}

export interface SeatDetailView {
  spec: { name: string | null; version: string | null; profile: string | null } | null;
  startupFiles: StartupFile[];
  startupActions: { type: string; phase: string | null; text: string | null }[];
  peers: { logicalId: string | null; session: string | null }[];
  recoveryNotes: string[];
}

/** The verb's answer as a view, or null when it is not `ok` or holds nothing to show. */
export function parseSeatDetail(
  value: Partial<SeatDetailOutput> | null | undefined
): SeatDetailView | null {
  if (!value || value.status !== 'ok' || !value.detail) {
    return null;
  }

  const d: SeatDetailData = value.detail;
  const view: SeatDetailView = {
    spec: d.spec ? { name: d.spec.name, version: d.spec.version, profile: d.spec.profile } : null,
    startupFiles: (d.startupFiles ?? []).map((f) => ({
      path: f.path,
      deliveryHint: f.deliveryHint,
      required: f.required,
      appliesOn: f.appliesOn ?? [],
      text: null,
    })),
    startupActions: (d.startupActions ?? []).map((a) => ({
      type: a.type,
      phase: a.phase,
      text: a.text,
    })),
    peers: (d.peers ?? []).map((p) => ({ logicalId: p.logicalId, session: p.session })),
    recoveryNotes: d.recoveryNotes ?? [],
  };
  const empty =
    !view.spec &&
    view.startupFiles.length === 0 &&
    view.startupActions.length === 0 &&
    view.peers.length === 0;

  return empty ? null : view;
}

/** True for a seat that is not in an OpenRig rig: it has no spec or startup files to show. */
export const isOpenRigSeat = (seat: Seat): boolean => seat.source === 'openrig' && !!seat.rig;
