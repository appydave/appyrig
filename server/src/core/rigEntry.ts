import type {
  FleetMachine,
  RigEntry,
  RigSpecsOutput,
  RigSpecsPush,
  SeatHistory,
  SeatHistoryEvent,
} from '@appydave/shared';

/**
 * v1.4 · S4: where did a rig's work come in? The first seat of the rig to act (reply or tool call),
 * and what woke it: the latest prompt before that first action. A nudge about a queued handoff
 * means the work came through the queue; a launch prompt, a direct message from another seat, or
 * text typed in means it did not. Prompts that are not a trigger (watchdog, compaction summary,
 * skill text) are looked past.
 *
 * Pure: histories in, answer out. It says `unknown` rather than guess whenever the history cannot
 * support an answer, and lists the seats it could not see.
 */

const TRIGGERS = new Set(['queue', 'send', 'typed', 'startup']);

interface FirstAct {
  seat: string;
  h: SeatHistory;
  actedAt: string;
  /** The prompt that woke it; null when no prompt precedes the action in the history we have. */
  trigger: SeatHistoryEvent | null;
}

function firstActOf(seat: string, h: SeatHistory): FirstAct | null {
  let trigger: SeatHistoryEvent | null = null;

  for (const e of h.events) {
    if (e.kind === 'prompt') {
      if (e.origin !== undefined && TRIGGERS.has(e.origin)) {
        trigger = e;
      }
    } else {
      return { seat, h, actedAt: e.at, trigger };
    }
  }

  return null;
}

export function rigEntryOf(
  seatIds: string[],
  historyOf: (seat: string) => SeatHistory | undefined
): RigEntry {
  const without: string[] = [];
  const histories: { seat: string; h: SeatHistory }[] = [];

  for (const seat of seatIds) {
    const h = historyOf(seat);

    if (h && h.events.length > 0) {
      histories.push({ seat, h });
    } else {
      without.push(seat);
    }
  }

  const unknown = (reason: string): RigEntry => ({
    status: 'unknown',
    reason,
    entry: null,
    seatsWithoutHistory: without,
  });

  if (histories.length === 0) {
    return unknown('no seat of this rig has history');
  }

  const prompts = histories.flatMap(({ h }) => h.events.filter((e) => e.kind === 'prompt'));

  if (prompts.length > 0 && prompts.every((e) => e.origin === undefined)) {
    return unknown('history has no prompt origin (collector older than v1.4)');
  }

  let best: FirstAct | null = null;

  for (const { seat, h } of histories) {
    const act = firstActOf(seat, h);

    if (act && (!best || Date.parse(act.actedAt) < Date.parse(best.actedAt))) {
      best = act;
    }
  }

  if (!best) {
    return unknown('no seat of this rig has acted yet');
  }

  // The earliest visible action wins even when we cannot see what woke it: skipping it would name a
  // later seat as "first" while this one visibly acted before it.
  if (!best.trigger) {
    return unknown(
      `${best.seat} acted first (${best.actedAt}) but what woke it is not in the history we have`
    );
  }

  // Dropped events are always OLDER than the window we hold, wherever that window starts, so a
  // truncated history can hide an earlier action on its seat. Not knowable, so not answered.
  const blind = histories.find(({ h }) => h.truncated);

  if (blind) {
    return unknown(`older events of ${blind.seat} were dropped; an earlier action may be missing`);
  }

  const trigger = best.trigger;
  const origin = trigger.origin!;

  return {
    status: origin === 'queue' ? 'via-queue' : 'outside-queue',
    reason: null,
    entry: {
      seat: best.seat,
      at: trigger.at,
      actedAt: best.actedAt,
      origin,
      excerpt: trigger.text || null,
    },
    seatsWithoutHistory: without,
  };
}

/**
 * C75: which spec a running rig belongs to, and the `rig.specs` entries built on it. A rig launched
 * under another name (`rig up --name`) keeps its spec's path in its snapshot, so the spec on the SAME
 * machine with that path wins; else the rig's own name (a spec and the rig launched from it normally
 * share one). Pure reading of the FleetStore; the verb handlers call in.
 */

/** What the readings need from the hub's FleetStore (which satisfies it): a machine's pushed specs. */
export interface SpecSource {
  get(machineId: string): RigSpecsPush | undefined;
}

type RunningRig = { name: string; specPath?: string | null };

export function specNameOf(specs: SpecSource, machineId: string, rig: RunningRig): string {
  const found = specs.get(machineId)?.specs.find((s) => s.specPath === rig.specPath);

  return (rig.specPath && found?.name) || rig.name;
}

/** Every rig, fleet-wide, launched from the spec called `name`. */
function launchedOn(specs: SpecSource, fleet: FleetMachine[], name: string) {
  return fleet.flatMap((fm) =>
    fm.snapshot.rigs
      .filter((r) => specNameOf(specs, fm.machine.id, r) === name)
      .map((r) => ({ machine: fm.machine.id, rig: r.name, status: r.status }))
  );
}

/** The running rig of spec `name` on one machine: the one launched under the spec's own name, else any launched from its file. */
function rigOf(specs: SpecSource, m: FleetMachine, name: string) {
  const mine = m.snapshot.rigs.filter((r) => specNameOf(specs, m.machine.id, r) === name);

  return mine.find((r) => r.name === name) ?? mine[0];
}

/** `rig.specs` entries (without the per-machine status rows) for the given machines. */
export function specEntries(
  specs: SpecSource,
  fleet: FleetMachine[],
  machines: FleetMachine[]
): RigSpecsOutput['specs'] {
  return machines.flatMap((m) =>
    (specs.get(m.machine.id)?.specs ?? []).map((spec) => {
      const rig = rigOf(specs, m, spec.name);

      return {
        ...spec,
        machine: m.machine.id,
        launched: rig !== undefined,
        rigStatus: rig?.status ?? null,
        rigName: rig?.name ?? null,
        launchedOn: launchedOn(specs, fleet, spec.name),
      };
    })
  );
}

/** One machine's row in `rig.specs`' `machines[]`: 'pending' (nothing received) is not the same as no specs. */
export function specsStatus(
  machine: string,
  pushed: RigSpecsPush | undefined
): RigSpecsOutput['machines'][number] {
  return pushed
    ? { machine, status: 'ok', reason: null, collectedAt: pushed.collectedAt }
    : {
        machine,
        status: 'pending',
        reason:
          "no rig specs from this machine's collector yet: it predates rig specs, or has not sent them",
        collectedAt: null,
      };
}
