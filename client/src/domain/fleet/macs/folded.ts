/**
 * What a folded Mac still says, so folding never hides trouble (blocked agents are marked by the
 * heading itself), and the handoff lines its hidden rig boxes take away.
 */

interface RigTrouble {
  /** Fresh, open asks to David from this rig's seats. */
  asks: number;
  state: string;
  flags: { needsMe: number; stuck: number; failing: number };
}

const sum = <T>(list: readonly T[], of: (item: T) => number) =>
  list.reduce((n, item) => n + of(item), 0);

function words(counts: [glyph: string, n: number, word: string][]): string[] {
  return counts.filter(([, n]) => n > 0).map(([glyph, n, word]) => `${glyph} ${n} ${word}`);
}

/** A Graph column: the rigs it would have shown unfolded. */
function rigMarks(rigs: readonly RigTrouble[]): string[] {
  return words([
    ['▲', sum(rigs, (r) => r.asks), 'asked'],
    // OpenRig flags the rig and no seat of it says why
    ['▲', rigs.filter((r) => r.state === 'attention' && r.flags.needsMe === 0).length, 'flagged'],
    ['⌛', sum(rigs, (r) => r.flags.stuck), 'waiting'],
    ['✕', sum(rigs, (r) => r.flags.failing), 'failing'],
  ]);
}

/** A Wall section: the seats it would have shown unfolded. */
export function seatMarks(seats: readonly { stuck: boolean; failing: boolean }[]): string[] {
  return words([
    ['⌛', seats.filter((s) => s.stuck).length, 'stuck'],
    ['✕', seats.filter((s) => s.failing).length, 'failing'],
  ]);
}

/** Each Graph column: its rigs that show, or, folded, none of them and what they would have said. */
export function foldColumns<
  R extends RigTrouble,
  M extends { id: string; rigs: R[]; loose: R | null },
>(machines: readonly M[], shown: (rig: R) => boolean, folded: (id: string) => boolean) {
  return machines.map((machine) => {
    const all = [...machine.rigs, ...(machine.loose ? [machine.loose] : [])].filter(shown);
    const shut = folded(machine.id);

    return {
      machine,
      groups: shut ? [] : all,
      gone: shut ? all : [],
      marks: shut ? rigMarks(all) : [],
    };
  });
}

/** Lines not drawn because an end is in `gone`; the other end is drawn or gone too. */
export function linesInto<P extends { a: string; b: string }>(
  pairs: readonly P[],
  drawn: ReadonlySet<string>,
  gone: ReadonlySet<string>
): P[] {
  const known = (key: string) => drawn.has(key) || gone.has(key);

  return pairs.filter(
    (p) =>
      !(drawn.has(p.a) && drawn.has(p.b)) &&
      (gone.has(p.a) || gone.has(p.b)) &&
      known(p.a) &&
      known(p.b)
  );
}
