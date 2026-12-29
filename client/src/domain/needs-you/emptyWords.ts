interface EmptyFacts {
  /** The filter's name when it is one nothing real is collected for yet. */
  uncollected: string | null;
  machineCount: number;
  /** What waits on switched-off Macs, under any filter. */
  hidden?: number;
  /** The picked filter's name; null under "All". */
  filter?: string | null;
  /** What waits on the shown Macs, under any filter. */
  waiting?: number;
  /** Labels of machines asleep, so never read this round. */
  asleep: string[];
  /** A running rig's gates could not be read, or are still being read. */
  gatesUnread: boolean;
}

/** What Needs You says with an empty list. "Nothing" only when everything really was read. */
export function emptyWords(facts: EmptyFacts): string {
  const shown = shownWords(facts);
  const elsewhere = elsewhereWords(facts);

  if (facts.uncollected) {
    return `Nothing real is collected for ${facts.uncollected} yet; the sample cards below show the shape.`;
  }

  if (!elsewhere) {
    return shown;
  }

  // keep the warning about what could not be read on the shown Macs
  return shown === ALL_CLEAR ? elsewhere : `${elsewhere} ${shown}`;
}

const ALL_CLEAR = 'Nothing is waiting on David.';

/** What waits out of sight, so an empty list never reads as "all clear": null when nothing does. */
function elsewhereWords({ filter, hidden = 0, waiting = 0 }: EmptyFacts): string | null {
  const under = filter ? ` under ${filter}` : '';

  if (hidden) {
    return `Nothing${under} on the Macs you're showing; ${hidden} waiting on hidden Macs.`;
  }

  return filter && waiting ? `Nothing${under}; ${waiting} waiting under other filters.` : null;
}

/** The same, for the Macs shown. */
function shownWords({ machineCount, asleep, gatesUnread }: EmptyFacts): string {
  if (machineCount === 0) {
    return 'No machine is reporting, so this cannot say what is waiting (not the same as nothing waiting).';
  }

  if (asleep.length > 0) {
    return `Nothing found so far, but ${asleep.join(', ')} ${asleep.length === 1 ? 'is' : 'are'} asleep and could not be read: that is not the same as nothing waiting.`;
  }

  return gatesUnread
    ? 'Nothing found so far, but not every rig could be read for gates (see above): that is not the same as nothing waiting.'
    : ALL_CLEAR;
}
