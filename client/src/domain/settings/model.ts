import type { SettingsGetOutput } from '@appydave/shared';

/** One machine's row of settings.get, one setting, one value (shared/src/daemondata.ts). */
export type SettingsMachine = SettingsGetOutput['machines'][number];
type SettingRow = SettingsMachine['settings'][number];
export type SettingValue = SettingRow['value'];

/** A settings group is the key's first part (`queue.wake_retry_cap` → queue); known groups first. */
const ORDER = [
  'daemon',
  'host',
  'queue',
  'retention',
  'policies',
  'health',
  'snapshots',
  'transcripts',
  'feed',
  'runtime',
  'launch',
  'recovery',
  'ui',
];

function groupOf(key: string): string {
  return key.includes('.') ? key.slice(0, key.indexOf('.')) : 'general';
}

export interface SettingLine {
  key: string;
  defaultValue: SettingValue;
  /** Per machine id: its value and source, or undefined when that machine did not report the key. */
  byMachine: Record<
    string,
    { value: SettingValue; source: string | null; changed: boolean } | undefined
  >;
  /** The value differs from the default on at least one machine. */
  changed: boolean;
  /** Machines disagree on the value, or some machine does not report the key. */
  differs: boolean;
}

export interface SettingGroup {
  name: string;
  lines: SettingLine[];
}

const same = (a: SettingValue | undefined, b: SettingValue | undefined) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * One row per key across machines, grouped; `changedOnly` keeps keys changed anywhere. "Changed"
 * means the value differs from the default (the source, file or env, is shown beside it): a value
 * set by hand to the default is not a change.
 */
export function groupSettings(machines: SettingsMachine[], changedOnly: boolean): SettingGroup[] {
  const lines = new Map<string, SettingLine>();

  for (const m of machines) {
    for (const s of m.settings) {
      const l =
        lines.get(s.key) ??
        ({
          key: s.key,
          defaultValue: s.defaultValue,
          byMachine: {},
          changed: false,
          differs: false,
        } as SettingLine);
      const changed = !same(s.value, s.defaultValue);

      l.byMachine[m.machine] = { value: s.value, source: s.source, changed };
      l.changed ||= changed;
      lines.set(s.key, l);
    }
  }

  for (const l of lines.values()) {
    // a machine that lacks the key counts as a different value
    const vals = machines.map((m) => JSON.stringify(l.byMachine[m.machine]?.value ?? '\u0000none'));

    l.differs = new Set(vals).size > 1;
  }

  const groups = new Map<string, SettingLine[]>();

  for (const l of [...lines.values()].sort((a, b) => a.key.localeCompare(b.key))) {
    if (changedOnly && !l.changed) {
      continue;
    }

    const g = groupOf(l.key);

    groups.set(g, [...(groups.get(g) ?? []), l]);
  }

  const rank = (g: string) => (ORDER.includes(g) ? ORDER.indexOf(g) : ORDER.length);

  return [...groups.entries()]
    .map(([name, ls]) => ({ name, lines: ls }))
    .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
}

/** What the collector puts in place of a path; the page uses the same words as its backstop. */
const PATH_HIDDEN = '(path hidden)';

/**
 * UI backstop (the collector already hides paths): a string that is, or contains, a path-like
 * value — leading /, ~/, ./, a drive letter, a \\host share, file:// — anywhere, JSON included.
 */
// The path must start the value or follow a quote or bracket, so "UTC / local" is not a path.
const PATHISH = /(^|["'[{(])(\/|~\/|\.\.?\/|[A-Za-z]:[\\/]|\\\\|file:\/\/)/i;

export const looksLikePath = (s: string): boolean => PATHISH.test(s.trim());

export const show = (v: SettingValue | undefined): string =>
  v === undefined
    ? '—'
    : v === null
      ? 'null'
      : typeof v === 'string'
        ? looksLikePath(v)
          ? PATH_HIDDEN
          : v
        : String(v);

/** A setting's source (default / file / env), with the same backstop. */
export const showSource = (s: string | null | undefined): string =>
  !s ? '' : looksLikePath(s) ? PATH_HIDDEN : s;
