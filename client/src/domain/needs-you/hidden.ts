export interface HiddenAsksFacts {
  /** Asks to David and open gates on switched-off Macs (blocked agents are dropped here). */
  asks: readonly { kind: string; stale: boolean; machineId: string }[];
  /** Running rigs on those Macs whose gates could not be read. */
  unread: number;
  /** Labels of switched-off Macs that are asleep, so never read. */
  asleep: readonly string[];
  /** Every switched-off Mac, turned on by a click when no ask names one. */
  off: string[];
  staleDays: number;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function labelOf(fresh: number, old: number): string {
  if (fresh) {
    return `${plural(fresh, 'ask')} on hidden Macs`;
  }

  return old ? `${plural(old, 'old ask')} on hidden Macs` : 'Gates unread on hidden Macs';
}

function titleOf(fresh: number, old: number, facts: HiddenAsksFacts): string {
  const { unread, asleep, staleDays } = facts;
  const notes = ['Show those Macs', 'the asks are listed on Needs You'];

  if (fresh && old) {
    notes.push(`${old} more older than ${staleDays} days`);
  }

  if (unread) {
    notes.push(`Gates unread for ${plural(unread, 'rig')}: any gate there is not counted`);
  }

  if (asleep.length) {
    notes.push(`${asleep.join(', ')} asleep: gates not read`);
  }

  return notes.join(' · ');
}

/**
 * What the strip says about asks to David and open gates on switched-off Macs: null when there is
 * nothing to say. Blocked agents are not counted here (the Blocked pill has them). Gates that could
 * not be read are said, never shown as none.
 */
export function hiddenAsks(facts: HiddenAsksFacts) {
  const asks = facts.asks.filter((i) => i.kind !== 'blocked');

  if (!asks.length && !facts.unread) {
    return null;
  }

  const fresh = asks.filter((i) => !i.stale).length;
  const old = asks.length - fresh;

  return {
    label: labelOf(fresh, old),
    title: titleOf(fresh, old, facts),
    ids: asks.length ? [...new Set(asks.map((i) => i.machineId))] : facts.off,
  };
}
