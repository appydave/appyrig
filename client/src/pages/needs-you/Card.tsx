import { KIND_LABEL, type NeedItem } from '@client/domain/needs-you/model.js';
import { waited } from '@client/domain/needs-you/waited.js';
import type { PageProps } from '@client/app/types.js';

/** The questions the asker gave, their options and the one they recommend. Read-only: no answer here. */
function Questions({ item }: { item: NeedItem }) {
  return (item.questions ?? []).map((q) => (
    <div key={q.question} className="ny-question" data-testid="ny-question">
      <p>{q.question}</p>
      <ul>
        {q.options.map((o) => (
          <li key={o.label}>
            {o.label}
            {o.recommended && <b data-testid="ny-recommended"> (recommended)</b>}
          </li>
        ))}
      </ul>
    </div>
  ));
}

function Who({ item }: { item: NeedItem }) {
  return (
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
  );
}

function Jumps({ item, ctx }: { item: NeedItem; ctx: PageProps['ctx'] }) {
  const rigRef = item.rig
    ? ctx.rigs.find((r) => r.machineId === item.machineId && r.name === item.rig)
    : undefined;

  return (
    <div className="ny-row">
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
  );
}

/** How long it has waited; empty when the list gave no time, rather than "just now". */
function Wait({ item }: { item: NeedItem }) {
  if (item.since === null) {
    return <span className="ny-wait" data-testid="ny-wait" />;
  }

  return (
    <span className="ny-wait" data-testid="ny-wait" title={new Date(item.since).toISOString()}>
      {item.kind === 'update' ? `${waited(item.waitedMs)} ago` : `waited ${waited(item.waitedMs)}`}
      {item.stale && ' · stale'}
    </span>
  );
}

export function Card({ item, ctx }: { item: NeedItem; ctx: PageProps['ctx'] }) {
  return (
    <li
      className={`ny-card ny-${item.kind}${item.stale ? ' ny-stale' : ''}`}
      data-testid="ny-card"
      data-kind={item.kind}
      data-id={item.id}
      data-attention={item.attentionId}
    >
      <div className="ny-top">
        <span className="ny-kind">{KIND_LABEL[item.kind]}</span>
        <span className="ny-mac" data-testid="ny-mac">
          {item.machineLabel}
        </span>
        <Wait item={item} />
      </div>
      {/* a reworded reason keeps the sent text on hover */}
      <p className="ny-summary" title={item.raw}>
        {item.summary}
      </p>
      <Questions item={item} />
      {item.unblocks && (
        <p className="ny-meta" data-testid="ny-unblocks">
          Unblocks: {item.unblocks}
        </p>
      )}
      <Who item={item} />
      <Jumps item={item} ctx={ctx} />
    </li>
  );
}
