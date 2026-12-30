import type {
  AttentionListOutput,
  AttentionQuestion,
  FleetMachine,
  RigGate,
} from '@appydave/shared';
import { agentActivityOf, seatKey, seatName } from '@client/domain/fleet/model.js';
import { endpointRig, isOpen, isSweep } from '@client/domain/fleet/views/core/queue.js';
import { blockedLine } from '@client/domain/fleet/blocked/blocked.js';
import { stoppedSummary } from '@client/domain/fleet/blocked/rows.js';

/**
 * Needs You: everything waiting on David across every machine, as one list.
 *
 * `action` is a request to decide: OpenRig's own attention list, or, for a machine that sends none,
 * its open queue items addressed to `human@…`. `blocked` is a seat stopped on a prompt and `gate` a
 * FliStudio gate a rig's handoffs still call open (the rig.waiting verb). `update` is something only
 * told to David: listed apart and never counted as waiting.
 */

export type NeedKind = 'action' | 'blocked' | 'gate' | 'update';
export type NeedFilter = 'all' | 'action' | 'blocked';

export const FILTERS: { key: NeedFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'action', label: 'Action required' },
  { key: 'blocked', label: 'Blocked' },
];

/** What a card is, in words. */
export const KIND_LABEL: Record<NeedKind, string> = {
  action: 'Asked you',
  blocked: 'Blocked',
  gate: 'Gate open',
  update: 'Update',
};

/** A wait longer than this is "stale": filed away at the bottom, not at the top. */
export const STALE_DAYS = 3;
/** Named apart from the fleet views' 2-hour STALE_MS (domain/fleet/views/core/time.ts): this is days. */
export const NEEDS_YOU_STALE_MS = STALE_DAYS * 24 * 3600_000;

export interface NeedItem {
  id: string;
  kind: NeedKind;
  /** The ask, in plain words. */
  summary: string;
  /** The reason as it was sent, when `summary` rewords it (the card's tooltip). */
  raw?: string;
  /** Who asked (a seat name). */
  from: string;
  machineId: string;
  machineLabel: string;
  rig: string | null;
  /** A seat key (machine/seat) the Agent page can open, when the asker is a seat the machine reports. */
  seatKey: string | null;
  /** Who it was addressed to, when known (a gate says; a queue item to David is "human"). */
  to?: string | null;
  /** A FliStudio link a handoff carried, for a gate card. */
  link?: string | null;
  /** When the wait began (ms); null when OpenRig's list does not say. */
  since: number | null;
  waitedMs: number;
  stale: boolean;
  /** OpenRig's attention id, for an item read from its list. */
  attentionId?: string;
  /** The questions the asker gave, with their options. */
  questions?: AttentionQuestion[];
  /** What the answer lets go on, in OpenRig's words. */
  unblocks?: string | null;
}

const bare = (raw: string | null) => (raw ?? '?').split('@')[0] || '?';
const firstLine = (s: string | null) => (s ?? '').split('\n')[0]!.trim();

type Draft = Omit<NeedItem, 'machineId' | 'machineLabel' | 'waitedMs' | 'stale'>;

function item(fm: FleetMachine, now: number, p: Draft): NeedItem {
  const waitedMs = p.since === null ? 0 : Math.max(0, now - p.since);

  return {
    ...p,
    machineId: fm.machine.id,
    machineLabel: fm.machine.label,
    waitedMs,
    // Never filed away as stale: a seat stopped on a prompt is blocked until answered, and what
    // OpenRig's own list still calls open is open.
    stale: p.kind !== 'blocked' && !p.attentionId && waitedMs > NEEDS_YOU_STALE_MS,
  };
}

/** Open queue items addressed to David (`human@…`); OpenRig's own stuck-sweep notices are left out. */
function actionItems(fm: FleetMachine, now: number): NeedItem[] {
  const seats = new Set(fm.snapshot.seats.map((s) => s.id));

  return fm.snapshot.queue
    .filter((q) => isOpen(q) && bare(q.destination) === 'human' && !isSweep(q))
    .map((q) =>
      item(fm, now, {
        id: `${fm.machine.id}:q:${q.id}`,
        kind: 'action',
        summary: firstLine(q.summary) || q.tags.join(', ') || q.id,
        from: bare(q.source),
        rig: endpointRig(fm, q.source),
        seatKey: q.source && seats.has(q.source) ? seatKey(fm.machine.id, q.source) : null,
        since: Date.parse(q.createdAt),
      })
    );
}

type Listed = AttentionListOutput['items'][number];

const seatOfAsker = (fm: FleetMachine, asker: string | null) =>
  asker && fm.snapshot.seats.some((s) => s.id === asker) ? seatKey(fm.machine.id, asker) : null;

/** One entry of OpenRig's attention list as a card. */
function listedItem(fm: FleetMachine, now: number, a: Listed): NeedItem {
  return item(fm, now, {
    id: `${fm.machine.id}:a:${a.id}`,
    attentionId: a.id,
    kind: a.kind,
    summary: a.summary,
    from: a.asker ? bare(a.asker) : 'OpenRig',
    to: a.recipient ? bare(a.recipient) : null,
    rig: a.asker ? endpointRig(fm, a.asker) : null,
    seatKey: seatOfAsker(fm, a.asker),
    since: a.at ? Date.parse(a.at) : null,
    questions: a.questions,
    unblocks: a.unblocks,
  });
}

/** True when this machine's OpenRig list can be taken as its requests: sent, and its queue was read. */
export function hasList(attention: AttentionListOutput | null, machineId: string): boolean {
  const m = attention?.machines.find((x) => x.machine === machineId);

  return (
    m?.status === 'ok' && !m.notes.some((n) => n.source === 'queue' && n.state === 'unavailable')
  );
}

const listedOf = (fm: FleetMachine, attention: AttentionListOutput | null, kind: Listed['kind']) =>
  (attention?.items ?? []).filter((a) => a.machine === fm.machine.id && a.kind === kind);

/** The requests to decide on one machine: OpenRig's list, or its queue rows when it sends none. */
function requestItems(
  fm: FleetMachine,
  attention: AttentionListOutput | null,
  now: number
): NeedItem[] {
  return hasList(attention, fm.machine.id)
    ? listedOf(fm, attention, 'action').map((a) => listedItem(fm, now, a))
    : actionItems(fm, now);
}

/** What OpenRig only tells David, newest first. Not waiting on him, so never in the counts. */
export function buildUpdates(
  machines: FleetMachine[],
  attention: AttentionListOutput | null,
  now: number
): NeedItem[] {
  return machines
    .flatMap((fm) => listedOf(fm, attention, 'update').map((a) => listedItem(fm, now, a)))
    .sort((a, b) => (b.since ?? 0) - (a.since ?? 0) || a.id.localeCompare(b.id));
}

/** Seats stopped on a prompt, on machines that are reporting now. */
function blockedItems(fm: FleetMachine, now: number): NeedItem[] {
  if (fm.liveness === 'asleep') {
    return [];
  }

  return fm.snapshot.seats
    .filter((s) => s.status === 'blocked')
    .map((s) => {
      const at = agentActivityOf(s) ?? s.lastActivityAt;

      return item(fm, now, {
        id: `${fm.machine.id}:b:${s.id}`,
        kind: 'blocked',
        summary: stoppedSummary(seatName(s), s),
        raw: blockedLine(s),
        from: seatName(s),
        rig: s.rig ?? null,
        seatKey: seatKey(fm.machine.id, s.id),
        // No timestamp: count from the report we have rather than guess an older wait.
        since: at ? Date.parse(at) : now,
      });
    });
}

/** Gates a rig's handoffs still call open (from rig.waiting; one list per rig). */
function gateItems(
  fm: FleetMachine,
  { rig, gates }: { rig: string; gates: RigGate[] },
  now: number
): NeedItem[] {
  // Gates named by the same handoff are one card (one ask, several gate ids).
  const byItem = new Map<string, RigGate[]>();

  for (const g of gates) {
    byItem.set(g.itemId, [...(byItem.get(g.itemId) ?? []), g]);
  }

  return [...byItem.entries()].map(([itemId, group]) => {
    const g = group[0]!;
    const ids = group.map((x) => x.gate);

    return item(fm, now, {
      id: `${fm.machine.id}:g:${rig}:${itemId}`,
      kind: 'gate',
      summary: `FliStudio ${ids.length === 1 ? 'gate' : 'gates'} ${ids.join(', ')}: ${g.context}`,
      from: bare(g.from),
      to: g.to ? bare(g.to) : null,
      link: group.find((x) => x.link)?.link ?? null,
      rig,
      seatKey: seatOfAsker(fm, g.from),
      since: Math.min(...group.map((x) => Date.parse(x.at))),
    });
  });
}

/** OpenRig's own stuck-sweep notices addressed to David that the list leaves out (counted, not shown). */
export function sweepCount(
  machines: FleetMachine[],
  attention: AttentionListOutput | null = null
): number {
  let n = 0;

  // a machine read from OpenRig's list hides nothing: the list is shown whole
  for (const fm of machines.filter((m) => !hasList(attention, m.machine.id))) {
    for (const q of fm.snapshot.queue) {
      if (isOpen(q) && bare(q.destination) === 'human' && isSweep(q)) {
        n += 1;
      }
    }
  }

  return n;
}

export type GatesByRig = Record<string, RigGate[]>; // key: `${machineId}:${rig}`

/** What was read beside the snapshot: each rig's gates and OpenRig's attention list. */
export interface NeedReads {
  gates?: GatesByRig;
  attention?: AttentionListOutput | null;
}

/** Everything waiting on David: the longest fresh wait first, stale ones last. */
export function buildNeeds(
  machines: FleetMachine[],
  { gates = {}, attention = null }: NeedReads,
  now: number
): NeedItem[] {
  const out: NeedItem[] = [];

  for (const fm of machines) {
    out.push(...requestItems(fm, attention, now), ...blockedItems(fm, now));
    for (const r of fm.snapshot.rigs) {
      const g = gates[`${fm.machine.id}:${r.name}`];

      if (g?.length) {
        out.push(...gateItems(fm, { rig: r.name, gates: g }, now));
      }
    }
  }

  return sortNeeds(out);
}

/** Fresh before stale; within each, the longest wait first. */
function sortNeeds(items: NeedItem[]): NeedItem[] {
  return [...items].sort(
    (a, b) =>
      Number(a.stale) - Number(b.stale) || b.waitedMs - a.waitedMs || a.id.localeCompare(b.id)
  );
}

export function matches(i: NeedItem, f: NeedFilter): boolean {
  if (f === 'all') {
    return true;
  }

  if (f === 'action') {
    return i.kind === 'action' || i.kind === 'gate';
  }

  return i.kind === f;
}

export function countsByFilter(real: NeedItem[]): Record<NeedFilter, number> {
  const c = {} as Record<NeedFilter, number>;

  for (const f of FILTERS) {
    c[f.key] = real.filter((i) => matches(i, f.key)).length;
  }

  return c;
}
