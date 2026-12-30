import type { SchemaChanges } from '@appydave/shared';

/**
 * walk #5: one compact line per machine for the version-to-version state, so the table browser
 * comes first. "M2: baseline 0.6.6 (2620dea8), nothing to compare yet".
 */
export function versionLine(
  label: string,
  out: {
    status: string;
    reason: string | null;
    openrigVersion: string | null;
    changes: SchemaChanges | null;
  } | null,
  refused: string | null
): string {
  if (refused) {
    return `${label}: could not read (${refused.replace(/\.+$/, '')})`;
  }

  if (!out) {
    return `${label}: asking…`;
  }

  if (out.status !== 'ok') {
    return `${label}: ${out.reason ?? out.status}`;
  }

  const v = out.openrigVersion ?? 'version not reported';
  const c = out.changes;

  if (!c) {
    return `${label}: ${v}, no comparison available`;
  }

  if (c.status === 'baseline') {
    return `${label}: baseline ${v}, nothing to compare yet`;
  }

  if (c.status === 'unchanged') {
    return `${label}: ${v}, same tables and columns as ${c.comparedTo ?? 'before'}`;
  }

  const bits = [
    c.addedTables.length
      ? `${c.addedTables.length} table${c.addedTables.length === 1 ? '' : 's'} added`
      : '',
    c.removedTables.length ? `${c.removedTables.length} removed` : '',
    c.changedTables.length ? `${c.changedTables.length} changed` : '',
  ].filter(Boolean);

  return `${label}: ${v}, changed since ${c.comparedTo ?? 'the previous version'}: ${bits.join(', ')}`;
}
