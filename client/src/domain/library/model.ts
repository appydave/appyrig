import type { LibraryItem } from '@appydave/shared';

export type LibKind = 'workflow' | 'agent' | 'rig' | 'skill' | 'context pack';
export type LibFilter = 'all' | LibKind;

export const LIB_FILTERS: { key: LibFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'workflow', label: 'Workflow' },
  { key: 'agent', label: 'Agent' },
  { key: 'rig', label: 'Rig' },
  { key: 'context pack', label: 'Context pack' },
  { key: 'skill', label: 'Skill' },
];

/** The word the page uses for an item: a spec's own kind (workflow, agent, rig), else skill or context pack. */
export function kindOf(i: LibraryItem): LibKind | 'spec' {
  if (i.group === 'skill') {
    return 'skill';
  }

  if (i.group === 'context-pack') {
    return 'context pack';
  }

  const k = (i.kind ?? '').toLowerCase();

  return k === 'workflow' || k === 'agent' || k === 'rig' ? k : 'spec';
}

/** Items matching the kind chip and the search box (name, id, summary, machine). */
export function filterLibrary(
  items: LibraryItem[],
  filter: LibFilter,
  text: string
): LibraryItem[] {
  const q = text.trim().toLowerCase();

  return items.filter(
    (i) =>
      (filter === 'all' || kindOf(i) === filter) &&
      (!q || [i.name, i.id, i.summary ?? '', i.machine].some((s) => s.toLowerCase().includes(q)))
  );
}

export function countByKind(items: LibraryItem[]): Record<LibFilter, number> {
  const c: Record<LibFilter, number> = {
    all: items.length,
    workflow: 0,
    agent: 0,
    rig: 0,
    'context pack': 0,
    skill: 0,
  };

  for (const i of items) {
    const k = kindOf(i);

    if (k !== 'spec') {
      c[k] += 1;
    }
  }

  return c;
}

export const itemKey = (i: LibraryItem) => `${i.machine}:${i.group}:${i.id}`;

/** Which kind chip each unread list affects: specs hold workflow, agent and rig. */
const GROUP_FILTERS: Record<'specs' | 'skills' | 'contextPacks', LibFilter[]> = {
  specs: ['workflow', 'agent', 'rig'],
  skills: ['skill'],
  contextPacks: ['context pack'],
};

/**
 * Per chip, the machines (by label) whose list for that kind could not be read: a null count is
 * "unread", never 0. `all` collects every unread list so the empty state can say so.
 */
export function unreadByFilter(
  machines: {
    machine: string;
    status: string;
    counts: { specs: number | null; skills: number | null; contextPacks: number | null };
  }[],
  label: (id: string) => string
): Record<LibFilter, string[]> {
  const out: Record<LibFilter, string[]> = {
    all: [],
    workflow: [],
    agent: [],
    rig: [],
    'context pack': [],
    skill: [],
  };

  for (const m of machines) {
    if (m.status !== 'ok') {
      continue;
    }

    for (const g of ['specs', 'skills', 'contextPacks'] as const) {
      if (m.counts[g] !== null) {
        continue;
      }

      for (const f of GROUP_FILTERS[g]) {
        out[f].push(label(m.machine));
      }

      out.all.push(`${g === 'contextPacks' ? 'context packs' : g} on ${label(m.machine)}`);
    }
  }

  return out;
}
