import type { FleetMachine } from '@appydave/shared';
import { findingSubject, type HealthData } from '@client/domain/health/model.js';

type Finding = NonNullable<HealthData['findings']>[number];

/** What OpenRig says about it, and the check it suggests: under the summary, when sent. */
function More({ finding }: { finding: Finding }) {
  return (
    <>
      {finding.explanation && <div className="quiet">{finding.explanation}</div>}
      {finding.suggestedInspection && (
        <div className="quiet" data-testid="hl2-check">
          Suggested check: {finding.suggestedInspection}
        </div>
      )}
    </>
  );
}

/** Its state, when it began and when it was last seen. */
function When({ finding }: { finding: Finding }) {
  return (
    <td className="mono">
      {finding.status && <div>{finding.status}</div>}
      {finding.startedAt && <div>since {finding.startedAt}</div>}
      seen {finding.evaluatedAt ?? '—'}
    </td>
  );
}

function Row({ finding, fm }: { finding: Finding; fm: FleetMachine }) {
  return (
    <tr data-testid="hl2-finding">
      <td className="hl2-sev" data-sev={finding.severity ?? undefined}>
        {finding.severity ?? '—'}
      </td>
      <td className="mono" data-testid="hl2-subject">
        {findingSubject(finding.scope, fm.snapshot)}
      </td>
      <td className="mono">{finding.detector ?? '—'}</td>
      <td>
        {finding.summary ?? finding.id}
        <More finding={finding} />
      </td>
      <When finding={finding} />
    </tr>
  );
}

/** OpenRig's findings on one machine, each naming its seat or rig. */
export function Findings({ findings, fm }: { findings: Finding[]; fm: FleetMachine }) {
  return (
    <table className="x2-table hl2-table" data-testid="hl2-findings">
      <thead>
        <tr>
          <th>severity</th>
          <th>seat or rig</th>
          <th>detector</th>
          <th>what it found</th>
          <th>when</th>
        </tr>
      </thead>
      <tbody>
        {findings.map((f) => (
          <Row key={f.id} finding={f} fm={fm} />
        ))}
      </tbody>
    </table>
  );
}
