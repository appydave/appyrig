import type { FleetMachine } from '@appydave/shared';
import { FoldButton, type Folds } from '@client/kit/macs/fold.js';

interface Props {
  machine: {
    id: string;
    label: string;
    liveness: string;
    rigs: { agents: number }[];
    loose: { agents: number } | null;
  };
  folds: Folds;
  machines: FleetMachine[];
  marks: string[];
}

/** A machine column's heading: its name folds it; the counts stay. */
export function MachineHead({ machine, folds, machines, marks }: Props) {
  const all = [...machine.rigs, ...(machine.loose ? [machine.loose] : [])];
  const agents = all.reduce((n, r) => n + r.agents, 0);
  const counts = `${machine.liveness} · ${machine.rigs.length} rig${machine.rigs.length === 1 ? '' : 's'} · ${agents} agents`;

  return (
    <header className="g2-machine-head">
      <FoldButton folds={folds} id={machine.id} machines={machines} marks={marks}>
        <b>{machine.label}</b>
      </FoldButton>
      <i title={counts}>{counts}</i>
    </header>
  );
}
