import type { AgentEntry } from '@client/domain/fleet/seats.js';

/** Find agent (Command-K): every agent on every Mac, matched by part of its name, rig or Mac. */

const byText = (a: string, b: string) => a.localeCompare(b);

/** The words of a name or a query: lower case, split on anything that is not a letter or a digit. */
const words = (s: string) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
/** "Fli Developer", "flideveloper" and "fli-developer" all squash to the same text. */
const squash = (s: string) => words(s).join('');

interface Query {
  /** The whole query with everything but letters and digits taken out. */
  text: string;
  tokens: string[];
}

/** The ways a name can match, best first. */
const NAME_TESTS: ((names: string[], tails: string[], q: string) => boolean)[] = [
  (names, _tails, q) => names.includes(q),
  (names, _tails, q) => names.some((n) => n.startsWith(q)),
  (_names, tails, q) => tails.some((t) => t.startsWith(q)),
  (names, _tails, q) => names.some((n) => n.includes(q)),
];

/** 0 exact, 1 prefix, 2 word start, 3 contains, 4 matched with help from the rig or Mac; null no match. */
function rank(e: AgentEntry, q: Query): number | null {
  const names = [squash(e.name), squash(e.address)];
  const parts = words(e.address);
  const tails = parts.map((_, i) => parts.slice(i).join(''));
  const byName = NAME_TESTS.findIndex((test) => test(names, tails, q.text));

  if (byName >= 0) {
    return byName;
  }

  const fields = [...names, ...[e.rig, e.rigTitle, e.machineLabel].map((f) => squash(f ?? ''))];

  return q.tokens.every((t) => fields.some((f) => f.includes(t))) ? NAME_TESTS.length : null;
}

const stoppedLast = (e: AgentEntry) => Number(e.pip === 'stopped');

/** Ties: name, rig, Mac, so the list holds still while the fleet changes. */
function tieOrder(a: AgentEntry, b: AgentEntry): number {
  return (
    byText(a.name, b.name) ||
    byText(a.rig ?? '~', b.rig ?? '~') ||
    byText(a.machineId, b.machineId) ||
    byText(a.key, b.key)
  );
}

/** The agents a query finds, best first. An empty query is everyone. */
export function findAgents(entries: AgentEntry[], query: string): AgentEntry[] {
  const tokens = words(query);
  const q = { text: tokens.join(''), tokens };

  if (!q.text) {
    return query.trim() ? [] : entries;
  }

  return entries
    .flatMap((e) => {
      const r = rank(e, q);

      return r === null ? [] : [{ e, r }];
    })
    .sort((a, b) => a.r - b.r || stoppedLast(a.e) - stoppedLast(b.e) || tieOrder(a.e, b.e))
    .map((x) => x.e);
}
