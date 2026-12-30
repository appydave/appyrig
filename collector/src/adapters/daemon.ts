import {
  RIG_EDGES_MAX,
  type RigEdge,
  type RigSummary,
  type Seat,
  type SeatStatus,
} from '@appydave/shared';
import {
  LenientGraph,
  LenientNode,
  LenientPsRow,
  issueMessages,
  type LenientNodeShape as LenientNodeT,
} from './openrigShapes.js';
import { optText, parseList, type OnBadRow } from './rows/lists.js';
import { attentionReasonOf } from './rows/seatReason.js';

/**
 * Daemon adapter: turns the OpenRig daemon's /api/ps, /api/rigs/:id/nodes and `rig queue list`
 * output into AppyRig pieces (the queue rows are in rows/queue.ts). Pure parsing here; the real fetch/exec lives in sources.ts.
 */

export function parsePs(raw: unknown, onBad?: OnBadRow): RigSummary[] {
  return parseList(LenientPsRow, raw, { what: '/api/ps', onBad })
    .filter((r) => r.isArchived !== true)
    .map((r) => ({
      id: r.rigId,
      name: r.name,
      status: r.status,
      lifecycleState: r.lifecycleState ?? null,
      nodeCount: r.nodeCount,
      runningCount: r.runningCount,
      attentionCount: r.attentionCount ?? 0,
    }));
}

/** `attached` is a seat an outside program runs: up, though OpenRig holds no terminal for it. */
const UP_SESSIONS = ['running', 'attached'];

interface Derived {
  status: SeatStatus;
  blockedReason: string | null;
}

type Activity = NonNullable<LenientNodeT['activityState']>;

const is = (status: SeatStatus): Derived => ({ status, blockedReason: null });

/** What OpenRig's own display word means; anything else reads as unknown. */
const DISPLAY: Record<string, Derived> = {
  working: is('working'),
  idle: is('idle'),
  'needs-input': { status: 'blocked', blockedReason: 'needs input' },
};

function activityStatus(a: Activity): Derived {
  return a.needsInput.count > 0
    ? { status: 'blocked', blockedReason: a.needsInput.reason ?? 'needs input' }
    : (DISPLAY[a.display] ?? is('unknown'));
}

/**
 * D4: stopped when the session is neither running nor attached; unknown when the terminal does not
 * answer; else blocked when anyone needs input, else the oracle.
 */
function deriveStatus(node: LenientNodeT): Derived {
  // a terminal server that does not answer says nothing about what the seat is doing
  const unread = node.lifecycleState === 'not_answering';

  if (!unread && !UP_SESSIONS.includes(node.sessionStatus)) {
    return is('stopped');
  }

  return unread || !node.activityState ? is('unknown') : activityStatus(node.activityState);
}

/** When the context reading was taken and whether OpenRig still calls it fresh. */
function contextAge(usage: LenientNodeT['contextUsage']): Partial<Seat> {
  const fresh = usage?.fresh;
  const at = Date.parse(optText(usage?.sampledAt, 40) ?? '');

  return {
    ...(typeof fresh === 'boolean' ? { contextFresh: fresh } : {}),
    ...(Number.isNaN(at) ? {} : { contextSampledAt: new Date(at).toISOString() }),
  };
}

/** The strings among these that OpenRig said, by the key each is sent under. */
const said = (fields: Record<string, string | null | undefined>): Partial<Seat> =>
  Object.fromEntries(Object.entries(fields).filter(([, v]) => v));

/**
 * The attach command (V2_SEAT_KEYS) and SEAT_REASON_KEYS, each left out when OpenRig says nothing.
 * The pusher also drops them for a hub that did not advertise the cap: a live daemon always has
 * them, so omission alone cannot protect an older strict hub. The resume command is never carried:
 * it holds the Claude session id.
 */
function laterFields(node: LenientNodeT): Partial<Seat> {
  return {
    ...said({
      tmuxAttachCommand: optText(node.tmuxAttachCommand, 500),
      nodeId: optText(node.nodeId, 100),
      attentionReason: attentionReasonOf(node),
    }),
    ...contextAge(node.contextUsage),
  };
}

function nodeToSeat(node: LenientNodeT): Seat {
  const { status, blockedReason } = deriveStatus(node);
  const a = node.activityState;
  const g = node.recoveryGuidance;

  return {
    id: node.canonicalSessionName,
    source: 'openrig',
    rig: node.rigName,
    pod: node.podNamespace,
    logicalId: node.logicalId,
    runtime: node.runtime,
    model: node.model ?? null,
    status,
    blockedReason,
    lifecycleState: node.lifecycleState,
    sessionStatus: node.sessionStatus,
    ...(a
      ? {
          activity: {
            activity: a.activity,
            display: a.display,
            needsInputCount: a.needsInput.count,
            needsInputReason: a.needsInput.reason ?? null,
            decidedBy: a.decidedBy ?? null,
          },
        }
      : {}),
    viewerStatus: null,
    lastActivityAt: node.lastActivityAt ?? null,
    contextUsedPct: node.contextUsage?.usedPercentage ?? null,
    // Omitted (not null) when unknown, so a new collector still validates against an older hub.
    ...(typeof node.contextUsage?.totalInputTokens === 'number' &&
    Number.isFinite(node.contextUsage.totalInputTokens)
      ? { contextTokens: Math.max(0, Math.round(node.contextUsage.totalInputTokens)) }
      : {}),
    work: {
      pending: node.pendingWorkCount ?? 0,
      inProgress: node.inProgressWorkCount ?? 0,
      blocked: node.blockedWorkCount ?? 0,
    },
    cwd: node.cwd ?? null,
    recoveryGuidance: g ? [g.summary, g.action].filter(Boolean).join(' — ') || null : null,
    tail: null,
    ...laterFields(node),
  };
}

export function parseNodes(raw: unknown, onBad?: OnBadRow): Seat[] {
  return parseNodesWithRefs(raw, onBad).seats;
}

/**
 * v1.5 · L1: the seats, plus seat id → agent spec folder from each node's `agentRef`
 * (`path:/…/agents/development/implementer`). Kept out of the snapshot: only the loadout reads it.
 */
export function parseNodesWithRefs(
  raw: unknown,
  onBad?: OnBadRow
): {
  seats: Seat[];
  agentDirs: Map<string, string>;
  /** D09 W3: seat id → the node's raw agentRef (`path:…` or `local:…`), for its role. */
  agentRefs: Map<string, string>;
} {
  const nodes = parseList(LenientNode, raw, { what: '/api/rigs/:id/nodes', onBad });
  const agentDirs = new Map<string, string>();
  const agentRefs = new Map<string, string>();

  for (const n of nodes) {
    const ref = n.agentRef;

    if (typeof ref === 'string' && ref.startsWith('path:') && ref.length > 5) {
      agentDirs.set(n.canonicalSessionName, ref.slice(5));
    }

    if (typeof ref === 'string' && ref) {
      agentRefs.set(n.canonicalSessionName, ref);
    }
  }

  return { seats: nodes.map(nodeToSeat), agentDirs, agentRefs };
}

/**
 * D09 W2: the rig's planned edges from GET /api/rigs/:id/graph, seat to seat by session name.
 * OpenRig's edges name graph node ids, always member to member. A member with no session yet has
 * no canonical session name here, so an edge touching it is left out rather than pinned on a
 * guessed seat. The authored edges, every one, travel as RigSummary.pods[].edges / specEdges.
 */
export function parseGraphEdges(raw: unknown): RigEdge[] {
  const g = LenientGraph.safeParse(raw);

  if (!g.success) {
    throw new Error(`/api/rigs/:id/graph: ${issueMessages(g.error).join('; ')}`);
  }

  const session = new Map<string, string>();

  for (const n of g.data.nodes) {
    const name = n.data?.canonicalSessionName;

    if (typeof name === 'string' && name) {
      session.set(n.id, name);
    }
  }

  const out: RigEdge[] = [];

  for (const e of g.data.edges) {
    const from = session.get(e.source);
    const to = session.get(e.target);

    if (from && to && e.label) {
      out.push({ from, to, kind: e.label.slice(0, 60) });
    }
  }

  return out.slice(0, RIG_EDGES_MAX);
}
