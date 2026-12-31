import { checkView } from '@client/domain/accounts/check.js';
import type { FleetSocket } from '@client/domain/fleet/useFleet.js';
import { useAccountCheck } from '@client/kit/data/useAccountCheck.js';
import './check.css';

const clock = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

/** Are the M2's agents on the M4's Claude account? The hub decides; this only shows its answer. */
export function AccountCheckCard({ getSocket }: { getSocket: () => FleetSocket }) {
  const view = checkView(useAccountCheck(getSocket));

  return (
    <section className="w4-card acheck" data-testid="account-check" data-state={view.state}>
      <h3 className="w4-h">M2 agents’ account</h3>
      <p className="acheck-verdict" data-testid="account-check-verdict">
        {view.title}
      </p>
      <p className="acheck-why">{view.why}</p>
      <p className="quiet acheck-line" data-testid="account-check-checked">
        {view.checkedAt && `Checked ${clock(view.checkedAt)}`}
      </p>
      <p className="acheck-line" data-testid="account-check-other">
        {view.otherLastAnswered &&
          `The other account last answered ${clock(view.otherLastAnswered)}`}
      </p>
      <p className="quiet acheck-line">Right means the same account as the M4</p>
    </section>
  );
}
