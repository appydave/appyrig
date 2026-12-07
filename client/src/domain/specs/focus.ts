import { commandNamesRig } from '@appydave/shared';
import type { RigCommandRow, ShownSpec } from './model.js';

/** C75: the running rig's name: the spec's own `name` unless the rig was launched under another. */
export const liveRigOf = (spec: Pick<ShownSpec, 'name' | 'liveRig'>): string =>
  spec.liveRig ?? spec.name;

/** C75: a seat session of the spec (`pod-member@<spec name>`) as the running rig names it. */
export function liveId(spec: Pick<ShownSpec, 'name' | 'liveRig'>, session: string): string {
  const suffix = `@${spec.name}`;

  return session.endsWith(suffix)
    ? `${session.slice(0, -suffix.length)}@${liveRigOf(spec)}`
    : session;
}

/** C75: the names a rig's commands may carry: its spec's and, if renamed, its running name. */
export const liveNames = (spec: Pick<ShownSpec, 'name' | 'liveRig'>): string[] => [
  ...new Set([spec.name, liveRigOf(spec)]),
];

/** The list row's where-text: ` · runs on <Mac>` when another Mac runs it, ` · runs as <name>` when renamed. */
export function runsWhere(spec: ShownSpec, label: (id: string) => string): string {
  const on = spec.liveMachine && spec.liveMachine !== spec.machine;
  const as = liveRigOf(spec) !== spec.name && spec.liveMachine !== null;

  return `${on ? ` · runs on ${label(spec.liveMachine!)}` : ''}${as ? ` · runs as ${liveRigOf(spec)}` : ''}`;
}

/** The row on the rig's own machine first, else the first. */
const ownFirst = (rows: ShownSpec[], machine: (s: ShownSpec) => string | null) =>
  rows.find((s) => s.machine === machine(s)) ?? rows[0];

/**
 * C75: the row that follows a focused rig (`machine:running name`): the row whose live rig it is, the spec
 * row on the rig's own machine first. A rig launched under its spec's name matches its own row by key.
 * C105: else the row of the spec it was launched from (`launches`), so a second rig from the same spec on
 * the same Mac, which `liveRig` cannot name, still selects its spec.
 */
export function rowForRig(specs: ShownSpec[], focusKey: string): string | null {
  const exact = specs.find((s) => s.key === focusKey);

  if (exact) {
    return exact.key;
  }

  const live = specs.filter(
    (s) => s.liveMachine !== null && `${s.liveMachine}:${liveRigOf(s)}` === focusKey
  );
  const launchedFrom = (s: ShownSpec) =>
    (s.launches ?? []).find((l) => `${l.machine}:${l.rig}` === focusKey)?.machine ?? null;
  const fromSpec = specs.filter((s) => launchedFrom(s) !== null);

  return (
    (live.length ? ownFirst(live, (s) => s.liveMachine) : ownFirst(fromSpec, launchedFrom))?.key ??
    null
  );
}

/** The commands the panel shows: the selected rig's, or every rig's. Newest first, as the verb sends them. */
export function shownCommands(
  commands: RigCommandRow[],
  rig: string | string[] | null,
  allRigs: boolean
): RigCommandRow[] {
  // C75: a renamed rig is named by its running name in the log, not its spec's.
  const names = rig === null ? [] : Array.isArray(rig) ? rig : [rig];

  if (allRigs || names.length === 0) {
    return commands;
  }

  return commands.filter((c) => names.some((n) => commandNamesRig(c, n)));
}
