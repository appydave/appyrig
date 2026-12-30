import type { AttentionListOutput } from '@appydave/shared';
import type { PageProps } from '@client/app/types.js';
import { hasList } from '@client/domain/needs-you/model.js';

type Note = AttentionListOutput['machines'][number]['notes'][number];

/** One Mac's unread sources: named when there is one, counted when there are more. */
function Unread({ label, notes }: { label: string; notes: Note[] }) {
  return (
    <span
      data-testid="ny-list-note"
      title={notes.map((n) => `${n.source} ${n.state}: ${n.detail}`).join('\n')}
    >
      {' · '}
      {label}:{' '}
      {notes.length === 1
        ? `${notes[0]!.source} ${notes[0]!.state}`
        : `${notes.length} sources not read whole`}
    </span>
  );
}

/** Macs whose list is the last one sent, though OpenRig has not been read since. */
function mayBeOld(ctx: PageProps['ctx'], attention: AttentionListOutput | null) {
  return ctx.machines.filter(
    (m) =>
      hasList(attention, m.machine.id) &&
      (m.liveness === 'asleep' || m.snapshot.sources.daemon.ok === false)
  );
}

/** Where OpenRig's own list is missing or was not read whole, said per machine. */
export function ListNotes({
  ctx,
  attention,
}: {
  ctx: PageProps['ctx'];
  attention: AttentionListOutput | null;
}) {
  const without = ctx.machines.filter((m) => !hasList(attention, m.machine.id));
  const partial = ctx.machines.flatMap((m) => {
    const notes = (attention?.machines.find((x) => x.machine === m.machine.id)?.notes ?? []).filter(
      (n) => n.source !== 'kind'
    );

    return notes.length ? [{ label: m.machine.label, id: m.machine.id, notes }] : [];
  });

  const old = mayBeOld(ctx, attention);

  return (
    <>
      {old.length > 0 && (
        <span data-testid="ny-list-old">
          {' · '}
          OpenRig was not read on the last try on {old.map((m) => m.machine.label).join(', ')}: its
          list may be old
        </span>
      )}
      {without.length > 0 && (
        <span data-testid="ny-no-list">
          {' · '}
          OpenRig&apos;s own list not collected on {without.map((m) => m.machine.label).join(', ')}:
          requests there are read from the queue, and updates are not shown
        </span>
      )}
      {partial.map((p) => (
        <Unread key={p.id} {...p} />
      ))}
    </>
  );
}
