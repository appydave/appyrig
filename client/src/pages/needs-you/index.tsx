import { useMemo, useState } from 'react';
import '@client/kit/data/coverage.css';
import { FakeControl, MockMark, MockNote, PageHeader, SampleData } from '@client/kit/index.js';
import type { PageDef, PageProps } from '@client/app/types.js';
import { useGates } from '@client/kit/data/useGates.js';
import { isShown, onHiddenMacs } from '@client/domain/fleet/macs/macs.js';
import { HiddenNote } from '@client/kit/macs/HiddenNote.js';
import './needs.css';
import { emptyWords } from '@client/domain/needs-you/emptyWords.js';
import {
  FILTERS,
  KIND_LABEL,
  SUBSCRIPTION_KINDS,
  STALE_DAYS,
  buildNeeds,
  countsByFilter,
  matches,
  sampleNeeds,
  sweepCount,
  waited,
  type GatesByRig,
  type NeedFilter,
  type NeedItem,
} from '@client/domain/needs-you/model.js';

type Pretend = 'Approved' | 'Dismissed' | 'Snoozed' | 'Replied';

const ACTIONS: { label: string; done: Pretend; kinds?: NeedItem['kind'][] }[] = [
  { label: 'Approve', done: 'Approved', kinds: ['action', 'gate', 'approval'] },
  { label: 'Reply', done: 'Replied' },
  { label: 'Snooze', done: 'Snoozed' },
  { label: 'Dismiss', done: 'Dismissed' },
];

/**
 * The four per-card actions. They are mocks: a click only changes this card's own look
 * ("Approved (pretend)") and never calls the hub, the socket or OpenRig.
 */
function ItemActions({ item }: { item: NeedItem }) {
  const [done, setDone] = useState<Pretend | null>(null);

  if (done) {
    return (
      <span className="ny-actions" data-testid="ny-pretend">
        {done} (pretend){' '}
        <button type="button" className="pill-btn" onClick={() => setDone(null)}>
          Undo
        </button>{' '}
        <MockMark />
      </span>
    );
  }

  return (
    <span className="ny-actions ar-fake" data-phase="idle">
      {ACTIONS.filter((a) => !a.kinds || a.kinds.includes(item.kind)).map((a) => (
        <button
          key={a.label}
          type="button"
          className="pill-btn"
          data-testid={`ny-${a.label.toLowerCase()}`}
          onClick={() => setDone(a.done)}
        >
          {a.label}
        </button>
      ))}{' '}
      <MockMark />
    </span>
  );
}

function KindAndMac({ item }: { item: NeedItem }) {
  return (
    <>
      <span className="ny-kind">{KIND_LABEL[item.kind]}</span>
      <span className="ny-mac" data-testid="ny-mac">
        {item.machineLabel}
      </span>
    </>
  );
}

/** Every Mac's items (for the hidden count) and the shown Macs' ones. */
function useShownNeeds({ allMachines, macs, now }: PageProps['ctx'], gates: GatesByRig) {
  const every = useMemo(() => buildNeeds(allMachines, gates, now), [allMachines, gates, now]);
  const real = useMemo(
    () => every.filter((i) => isShown(macs.off, i.machineId)),
    [every, macs.off]
  );

  return { every, real };
}

/** The ask; a reworded reason keeps the sent text on hover. */
function Summary({ item }: { item: NeedItem }) {
  return (
    <p className="ny-summary" title={item.raw}>
      {item.summary}
    </p>
  );
}

function Card({ item, ctx }: { item: NeedItem; ctx: PageProps['ctx'] }) {
  const rigRef = item.rig
    ? ctx.rigs.find((r) => r.machineId === item.machineId && r.name === item.rig)
    : undefined;

  return (
    <li
      className={`ny-card ny-${item.kind}${item.stale ? ' ny-stale' : ''}`}
      data-testid="ny-card"
      data-kind={item.kind}
      data-real={item.real ? 'real' : 'sample'}
      data-id={item.id}
    >
      <div className="ny-top">
        <KindAndMac item={item} />
        <span className="ny-wait" data-testid="ny-wait" title={new Date(item.since).toISOString()}>
          waited {waited(item.waitedMs)}
          {item.stale && ' · stale'}
        </span>
      </div>
      <Summary item={item} />
      <p className="ny-meta">
        asked by <b>{item.from}</b>
        {item.to ? (
          <>
            {' '}
            → <b>{item.to}</b>
          </>
        ) : null}
        {item.rig && (
          <>
            {' '}
            in <b>{item.rig}</b>
          </>
        )}{' '}
        on <b>{item.machineLabel}</b>
        {item.link && (
          <>
            {' · '}
            <a href={item.link} target="_blank" rel="noreferrer" data-testid="ny-gate-link">
              Open the gate in FliStudio ↗
            </a>
          </>
        )}
      </p>
      <div className="ny-row">
        <ItemActions item={item} />
        <span className="ny-jump">
          {item.seatKey && (
            <button
              type="button"
              className="pill-btn"
              data-testid="ny-open-agent"
              onClick={() => ctx.openAgentPage(item.seatKey!)}
            >
              Open agent
            </button>
          )}
          {rigRef && (
            <button
              type="button"
              className="pill-btn"
              data-testid="ny-open-rig"
              onClick={() => {
                ctx.chooseRig(rigRef.key);
                ctx.goTo('flow');
              }}
            >
              Open rig
            </button>
          )}
        </span>
      </div>
    </li>
  );
}

const filterName = (filter: NeedFilter) =>
  filter === 'all' ? null : FILTERS.find((f) => f.key === filter)!.label;

/** The filter's name, when it is one nothing real is collected for yet. */
const uncollectedLabel = (filter: NeedFilter) =>
  filter === 'approval' || filter === 'shipped' || filter === 'progress'
    ? FILTERS.find((f) => f.key === filter)!.label.toLowerCase()
    : null;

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

function Explainer({ someOff }: { someOff: boolean }) {
  return (
    <p className="quiet ar-explainer">
      Everything waiting on David, on {someOff ? 'the machines you’re showing' : 'every machine'},
      in one list. The longest wait is first; anything older than {STALE_DAYS} days is filed under
      Stale at the bottom.
    </p>
  );
}

function NeedsYou({ ctx }: PageProps) {
  const [filter, setFilter] = useState<NeedFilter>('all');
  const [showStale, setShowStale] = useState(false);
  const [showSamples, setShowSamples] = useState(false);
  const { byRig: gates, unread, loaded } = useGates(ctx.allMachines, ctx.getSocket);
  const sweeps = useMemo(() => sweepCount(ctx.machines), [ctx.machines]);
  const { every, real } = useShownNeeds(ctx, gates);
  const sample = useMemo(() => sampleNeeds(ctx.machines, ctx.now), [ctx.machines, ctx.now]);
  const counts = countsByFilter(real);
  // across every filter: a picked filter must not turn what is waiting into "nothing"
  const hidden = onHiddenMacs(every, ctx.macs.off).count;
  const shown = real.filter((i) => matches(i, filter));
  const fresh = shown.filter((i) => !i.stale);
  const stale = shown.filter((i) => i.stale);
  const sampleShown = sample.filter((i) => matches(i, filter));
  // Real items come first; when there are any, the made-up cards are tucked behind a toggle.
  const hasReal = fresh.length + stale.length > 0;
  const asleep = ctx.machines.filter((m) => m.liveness === 'asleep');
  const [levels, setLevels] = useState<Record<string, string>>({});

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
        ]}
      />
      <MockNote>
        Approve, Reply, Snooze, Dismiss and Clear stale are mocks — nothing is sent
      </MockNote>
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
            uncollected: uncollectedLabel(filter),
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
            <FakeControl
              label={`Clear ${stale.length} stale`}
              question={`Close all ${stale.length} items older than ${STALE_DAYS} days?`}
              result={`${stale.length} stale items cleared (pretend)`}
            />{' '}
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

      {sampleShown.length > 0 && hasReal && (
        <p>
          <button
            type="button"
            className="pill-btn"
            data-testid="ny-toggle-sample"
            aria-expanded={showSamples}
            onClick={() => setShowSamples((v) => !v)}
          >
            {showSamples ? 'Hide sample cards' : 'Show sample cards'}
          </button>{' '}
          <span className="quiet">{sampleShown.length} made-up cards, not counted above</span>
        </p>
      )}
      {sampleShown.length > 0 && (!hasReal || showSamples) && (
        <SampleData
          title="Approvals, shipped and progress"
          what="Made up from real machine, rig and seat names: AppyRig does not collect approvals, shipped or progress cards yet. They are not counted above."
        >
          <ul className="ny-list" aria-label="Sample cards" data-testid="ny-sample">
            {sampleShown.map((i) => (
              <Card key={i.id} item={i} ctx={ctx} />
            ))}
          </ul>
        </SampleData>
      )}

      <SampleData
        title="What reaches this inbox"
        what="Subscription levels as OpenRig's For You has them. The choices below are not saved anywhere."
      >
        <ul className="ny-subs" data-testid="ny-subs">
          {SUBSCRIPTION_KINDS.map((s) => (
            <li key={s.kind}>
              <label>
                {s.label}{' '}
                <select
                  value={levels[s.kind] ?? s.level}
                  onChange={(e) => setLevels({ ...levels, [s.kind]: e.target.value })}
                >
                  {['Always', 'Daily digest', 'Off'].map((l) => (
                    <option key={l}>{l}</option>
                  ))}
                </select>
              </label>
            </li>
          ))}
        </ul>
        <MockMark />
      </SampleData>
    </main>
  );
}

export const page: PageDef = {
  key: 'needs-you',
  label: 'Needs You',
  group: 'work',
  component: NeedsYou,
  blurb:
    'Everything waiting on David across all machines, oldest first (real queue items and blocked seats; approvals are sample).',
};
