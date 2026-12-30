import { useMemo, useState } from 'react';
import type { AttentionListOutput } from '@appydave/shared';
import '@client/kit/data/coverage.css';
import { PageHeader } from '@client/kit/index.js';
import type { PageDef, PageProps } from '@client/app/types.js';
import { useGates } from '@client/kit/data/useGates.js';
import { useAttention } from '@client/kit/data/useAttention.js';
import { isShown, onHiddenMacs } from '@client/domain/fleet/macs/macs.js';
import { HiddenNote } from '@client/kit/macs/HiddenNote.js';
import './needs.css';
import { Card } from './Card.js';
import { ListNotes } from './ListNotes.js';
import { emptyWords } from '@client/domain/needs-you/emptyWords.js';
import {
  FILTERS,
  STALE_DAYS,
  buildNeeds,
  buildUpdates,
  countsByFilter,
  matches,
  sweepCount,
  type GatesByRig,
  type NeedFilter,
} from '@client/domain/needs-you/model.js';

/** Every Mac's items (for the hidden count) and the shown Macs' ones. */
function useShownNeeds(
  { allMachines, macs, now }: PageProps['ctx'],
  gates: GatesByRig,
  attention: AttentionListOutput | null
) {
  const every = useMemo(
    () => buildNeeds(allMachines, { gates, attention }, now),
    [allMachines, gates, now, attention]
  );
  const real = useMemo(
    () => every.filter((i) => isShown(macs.off, i.machineId)),
    [every, macs.off]
  );
  const updates = useMemo(
    () => buildUpdates(allMachines, attention, now).filter((i) => isShown(macs.off, i.machineId)),
    [allMachines, attention, now, macs.off]
  );

  return { every, real, updates };
}

const filterName = (filter: NeedFilter) =>
  filter === 'all' ? null : FILTERS.find((f) => f.key === filter)!.label;

/** The count beside the title. With everything on hidden Macs it says so, never "0 waiting". */
function TotalLine({
  total,
  fresh,
  stale,
  hidden,
  machines,
}: {
  total: number;
  fresh: number;
  stale: number;
  hidden: number;
  machines: number;
}) {
  if (total === 0 && hidden > 0) {
    return (
      <span className="ny-summary-line" data-testid="ny-total">
        Nothing on the Macs you&apos;re showing · {hidden} waiting on hidden Macs
      </span>
    );
  }

  return (
    <span className="ny-summary-line" data-testid="ny-total">
      {fresh === 0 && stale > 0 ? (
        <>
          Nothing new waiting · <b>{stale}</b> stale
        </>
      ) : (
        <>
          <b>{total}</b> waiting ({fresh} fresh, {stale} stale in this view)
        </>
      )}{' '}
      across {machines} {machines === 1 ? 'machine' : 'machines'}.
    </span>
  );
}

/** Updates are counted apart: they are not waiting on anyone. */
function UpdateCount({ updates }: { updates: number }) {
  return updates > 0 ? (
    <span className="ny-summary-line" data-testid="ny-update-count">
      Also {updates} {updates === 1 ? 'update' : 'updates'}, nothing to decide.
    </span>
  ) : null;
}

function Explainer({ someOff }: { someOff: boolean }) {
  return (
    <p className="quiet ar-explainer">
      Everything waiting on David, on {someOff ? 'the machines you’re showing' : 'every machine'},
      in one list. The longest wait is first; anything older than {STALE_DAYS} days is filed under
      Stale at the bottom. A request on OpenRig&apos;s own list is never filed there. Approvals,
      shipped and progress: not collected. Nothing is answered from this page.
    </p>
  );
}

function NeedsYou({ ctx }: PageProps) {
  const [filter, setFilter] = useState<NeedFilter>('all');
  const [showStale, setShowStale] = useState(false);
  const { byRig: gates, unread, loaded } = useGates(ctx.allMachines, ctx.getSocket);
  const attention = useAttention(ctx.getSocket, ctx.allMachines.length > 0);
  const sweeps = useMemo(() => sweepCount(ctx.machines, attention), [ctx.machines, attention]);
  const { every, real, updates } = useShownNeeds(ctx, gates, attention);
  const counts = countsByFilter(real);
  // across every filter: a picked filter must not turn what is waiting into "nothing"
  const hidden = onHiddenMacs(every, ctx.macs.off).count;
  const shown = real.filter((i) => matches(i, filter));
  const fresh = shown.filter((i) => !i.stale);
  const stale = shown.filter((i) => i.stale);
  const asleep = ctx.machines.filter((m) => m.liveness === 'asleep');

  return (
    <main className="view ar-needs" data-testid="ar-needs-you">
      <PageHeader
        title="Needs You"
        facts={[
          <TotalLine
            key="total"
            total={real.length}
            fresh={fresh.length}
            stale={stale.length}
            hidden={hidden}
            machines={ctx.machines.length}
          />,
          <UpdateCount key="updates" updates={updates.length} />,
        ]}
      />
      <Explainer someOff={ctx.macs.off.size > 0} />
      {!ctx.hubConnected && (
        <p className="ar-note ar-note-warn" data-testid="ny-hub-down">
          The link to the hub is down: what is shown is the last thing it sent, and may be out of
          date.
        </p>
      )}
      <div className="cov" data-testid="ny-coverage">
        <span className="cov-line">
          Real data from{' '}
          {ctx.machines
            .filter((m) => m.liveness !== 'asleep')
            .map((m) => m.machine.label)
            .join(', ') || 'no machine'}
          {asleep.length > 0 && (
            <span data-testid="ny-asleep">
              {' · '}
              {asleep.map((m) => m.machine.label).join(', ')} asleep (last report)
            </span>
          )}
          <ListNotes ctx={ctx} attention={attention} />
          {!loaded && ' · reading gates…'}
          {loaded && unread > 0 && (
            <span data-testid="ny-unread">
              {' · '}
              Gates unread for {unread} {unread === 1 ? 'rig' : 'rigs'}: any gate they hold is not
              counted
            </span>
          )}
          {sweeps > 0 && (
            <span data-testid="ny-sweeps">
              {' · '}
              {sweeps} OpenRig stuck-sweep {sweeps === 1 ? 'notice is' : 'notices are'} hidden
            </span>
          )}
        </span>
      </div>

      <div className="ny-filters" role="tablist" aria-label="Filter" data-testid="ny-filters">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            role="tab"
            aria-selected={filter === f.key}
            className="pill-btn ny-filter"
            data-testid={`ny-filter-${f.key}`}
            onClick={() => setFilter(f.key)}
          >
            {f.label} <span className="ny-count">{counts[f.key]}</span>
          </button>
        ))}
      </div>

      {fresh.length === 0 && stale.length === 0 && (
        <p className="quiet" data-testid="ny-empty">
          {emptyWords({
            machineCount: ctx.machines.length,
            hidden,
            waiting: real.length,
            filter: filterName(filter),
            asleep: asleep.map((m) => m.machine.label),
            gatesUnread: unread > 0 || !loaded,
          })}
        </p>
      )}
      {fresh.length > 0 && (
        <ul className="ny-list" aria-label="Waiting on you" data-testid="ny-fresh">
          {fresh.map((i) => (
            <Card key={i.id} item={i} ctx={ctx} />
          ))}
        </ul>
      )}

      <HiddenNote items={every.filter((i) => matches(i, filter))} macs={ctx.macs} />

      {stale.length > 0 && (
        <section className="ny-stale-band" data-testid="ny-stale-band">
          <h3>
            Stale ({stale.length}){' '}
            <span className="quiet">
              waiting more than {STALE_DAYS} days: probably already dealt with
            </span>
          </h3>
          <p>
            <button
              type="button"
              className="pill-btn"
              data-testid="ny-toggle-stale"
              onClick={() => setShowStale((v) => !v)}
            >
              {showStale ? 'Hide them' : 'Show them'}
            </button>
          </p>
          {showStale && (
            <ul className="ny-list" aria-label="Stale items" data-testid="ny-stale">
              {stale.map((i) => (
                <Card key={i.id} item={i} ctx={ctx} />
              ))}
            </ul>
          )}
        </section>
      )}

      {filter === 'all' && updates.length > 0 && (
        <section data-testid="ny-updates">
          <h3>
            Updates ({updates.length}) <span className="quiet">told to you, nothing to decide</span>
          </h3>
          <ul className="ny-list" aria-label="Updates">
            {updates.map((i) => (
              <Card key={i.id} item={i} ctx={ctx} />
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

export const page: PageDef = {
  key: 'needs-you',
  label: 'Needs You',
  group: 'work',
  component: NeedsYou,
  blurb:
    'Everything waiting on David across all machines, oldest first, with the updates he only needs to read listed apart.',
};
