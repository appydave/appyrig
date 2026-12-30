import type { AttentionListOutput } from '@appydave/shared';
import type { PageProps } from '@client/app/types.js';
import { hasList } from '@client/domain/needs-you/model.js';

/** Where OpenRig's own list is missing or was not read whole, said per machine. */
export function ListNotes({
  ctx,
  attention,
}: {
  ctx: PageProps['ctx'];
  attention: AttentionListOutput | null;
}) {
  const without = ctx.machines.filter((m) => !hasList(attention, m.machine.id));
  const partial = ctx.machines.flatMap((m) =>
    (attention?.machines.find((x) => x.machine === m.machine.id)?.notes ?? [])
      .filter((n) => n.source !== 'kind')
      .map((n) => ({ key: `${m.machine.id}:${n.source}`, label: m.machine.label, ...n }))
  );

  return (
    <>
      {without.length > 0 && (
        <span data-testid="ny-no-list">
          {' · '}
          OpenRig&apos;s own list not collected on {without.map((m) => m.machine.label).join(', ')}:
          requests there are read from the queue, and updates are not shown
        </span>
      )}
      {partial.map((n) => (
        <span key={n.key} data-testid="ny-list-note" title={n.detail}>
          {' · '}
          {n.label}: {n.source} {n.state}
        </span>
      ))}
    </>
  );
}
