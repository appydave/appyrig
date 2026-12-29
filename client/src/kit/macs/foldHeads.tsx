import type { ReactNode } from 'react';
import type { FleetMachine } from '@appydave/shared';
import { seatMarks } from '@client/domain/fleet/macs/folded.js';
import { machineCounts, seatFlags } from '@client/domain/wall/model.js';
import { FoldButton, type Folds } from './fold.js';

/** One Mac's block on the Wall. No label (busiest-first order) means nothing to fold. */
export function WallMachine({
  folds,
  section,
  machines,
  now,
  children,
}: {
  folds: Folds;
  section: { machineId: string; label: string; groups: Parameters<typeof machineCounts>[1] };
  machines: FleetMachine[];
  now: number;
  children: ReactNode;
}) {
  const { machineId: id, label, groups } = section;
  const folded = !!label && folds.has(id);
  const tiles = folded ? groups.flatMap((g) => g.tiles) : [];

  return (
    <div className="ar-wall-machine" data-testid="ar-wall-machine">
      {label && (
        <h2 className="ar-wall-machine-head" data-testid="ar-wall-machine-head">
          <FoldButton
            folds={folds}
            id={id}
            machines={machines}
            counted
            marks={seatMarks(tiles.map((t) => seatFlags(t.seat, t.machine, now)))}
          >
            {machineCounts(label, groups)}
          </FoldButton>
        </h2>
      )}
      {!folded && children}
    </div>
  );
}

/** One Mac's branch of the Rigs drawer: its dot, name and rig count fold it. */
export function DrawerMachine({
  folds,
  fm,
  count,
  children,
}: {
  folds: Folds;
  fm: FleetMachine;
  count: number;
  children: ReactNode;
}) {
  const { id, label } = fm.machine;

  return (
    <section className="rd-machine" data-liveness={fm.liveness}>
      <h3 className="rd-machine-h">
        <FoldButton folds={folds} id={id} machines={[fm]}>
          <span
            className="rd-dot"
            data-pip={fm.liveness === 'asleep' ? 'asleep' : 'working'}
            aria-hidden="true"
          />
          {label}
          <span className="rd-count">{count}</span>
        </FoldButton>
      </h3>
      {!folds.has(id) && children}
    </section>
  );
}
