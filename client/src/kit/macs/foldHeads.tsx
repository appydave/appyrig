import type { ReactNode } from 'react';
import type { FleetMachine } from '@appydave/shared';
import { FoldButton, type Folds } from './fold.js';

interface SectionProps {
  folds: Folds;
  id: string;
  machines: FleetMachine[];
  children: ReactNode;
}

/** One Mac's block on the Wall. No title (busiest-first order) means nothing to fold. */
export function WallMachine({
  folds,
  id,
  machines,
  title,
  children,
}: SectionProps & { title: string }) {
  return (
    <div className="ar-wall-machine" data-testid="ar-wall-machine">
      {title && (
        <h2 className="ar-wall-machine-head" data-testid="ar-wall-machine-head">
          <FoldButton folds={folds} id={id} machines={machines} counted>
            {title}
          </FoldButton>
        </h2>
      )}
      {!(title && folds.has(id)) && children}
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
