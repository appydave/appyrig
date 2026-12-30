import type { AttentionItem, AttentionListOutput, FleetMachine } from '@appydave/shared';
import type { FleetStore } from '@server/hub/stores/fleetStore.js';

/** `attention.list`: what each machine's OpenRig says needs a person, as its collector last sent it. */
export function attentionList(
  machines: FleetMachine[],
  store: FleetStore,
  kind?: AttentionItem['kind']
): AttentionListOutput {
  const pushed = machines.map((m) => ({
    id: m.machine.id,
    push: store.attention.get(m.machine.id),
  }));

  return {
    machines: pushed.map(({ id, push }) => ({
      machine: id,
      status: push?.status ?? 'pending',
      collectedAt: push?.collectedAt ?? null,
      hostId: push?.hostId ?? null,
      total: push?.total ?? 0,
      notes: push?.notes ?? [],
    })),
    items: pushed.flatMap(({ id, push }) =>
      (push?.items ?? [])
        .filter((i) => kind === undefined || i.kind === kind)
        .map((i) => ({ ...i, machine: id }))
    ),
  };
}
