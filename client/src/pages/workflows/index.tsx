import { onShown } from '@client/domain/fleet/macs/macs.js';
import {
  Coverage,
  Loading,
  agoFrom,
  pick,
  useMachineLabel,
  useVerb,
  type WorkflowListOutput,
  type WorkflowSpec,
} from '@client/kit/data/index.js';
import { FakeControl } from '@client/kit/index.js';
import type { PageDef, PageProps } from '@client/app/types.js';

function SpecList({ specs, label }: { specs: WorkflowSpec[]; label: (id: string) => string }) {
  return (
    <ul className="wf-specs" data-testid="wf-specs">
      {specs.map((s) => (
        <li key={`${s.machine}:${s.name}`} data-testid="wf-spec">
          <b>{s.name}</b>{' '}
          <span className="quiet">
            {s.version ? `v${s.version} · ` : ''}
            {s.isBuiltIn ? 'built in · ' : ''}
            {label(s.machine)}
          </span>
          <br />
          {s.purpose ?? 'No purpose given.'}
          <br />
          <span className="quiet">
            {s.targetRig ? `target rig ${s.targetRig} · ` : ''}
            {s.terminalTurnRule ? `ends by: ${s.terminalTurnRule}` : ''}
          </span>{' '}
          <FakeControl
            label="Instantiate"
            question={`Start a ${s.name} run?`}
            result={`${s.name} run started (pretend)`}
          />
        </li>
      ))}
    </ul>
  );
}

function shownWorkflows(value: WorkflowListOutput, off: ReadonlySet<string>) {
  return {
    machines: onShown(value.machines, off),
    specs: onShown(value.specs, off),
    instances: onShown(value.instances, off),
  };
}

function Workflows({ ctx }: PageProps) {
  const label = useMachineLabel(ctx.allMachines);
  const s = useVerb<WorkflowListOutput>(ctx.getSocket, 'workflow.list', {});
  const src = pick(s, (v) => v.machines, label);

  const live = src.kind === 'live' ? shownWorkflows(src.value, ctx.macs.off) : null;
  const specsRead = live?.machines.some((m) => m.status === 'ok' && m.specsRead) ?? false;
  const instancesRead = live?.machines.some((m) => m.status === 'ok' && m.instancesRead) ?? false;
  // Per machine: a machine whose list was not read is never described as having none.
  const okMachines = live?.machines.filter((m) => m.status === 'ok') ?? [];
  const specsUnread = okMachines.filter((m) => !m.specsRead);
  const runsUnread = okMachines.filter((m) => !m.instancesRead);
  const noRun = okMachines.filter(
    (m) => m.instancesRead && !live!.instances.some((i) => i.machine === m.machine)
  );

  return (
    <main className="view ar-workflows" data-testid="ar-workflows">
      <h2>Workflows</h2>
      <p className="quiet">
        Fixed step-by-step recipes OpenRig can run across seats, and the runs themselves. Read-only:
        AppyRig does not start or steer a workflow.
      </p>
      {src.kind === 'loading' && <Loading what="the workflows" />}
      <Coverage src={src} />

      <h3>Specs</h3>
      {live && specsRead ? (
        <>
          <SpecList specs={live.specs} label={label} />
          {specsUnread.length > 0 && (
            <p className="quiet" data-testid="wf-specs-unread">
              Specs not read on {specsUnread.map((m) => label(m.machine)).join(', ')}: that is not
              the same as having none.
            </p>
          )}
        </>
      ) : src.kind === 'loading' ? null : (
        <p className="quiet" data-testid="wf-specs-none">
          Specs: not read from any machine. That is not the same as having none.
        </p>
      )}

      <h3>Runs</h3>
      {live && instancesRead && live.instances.length > 0 && (
        <table className="wf-table" data-testid="wf-instances">
          <thead>
            <tr>
              <th>Run</th>
              <th>Workflow</th>
              <th>Status</th>
              <th>Step</th>
              <th>Hops</th>
              <th>Started</th>
              <th>Machine</th>
            </tr>
          </thead>
          <tbody>
            {live.instances.map((i) => (
              <tr key={`${i.machine}:${i.instanceId}`}>
                <td>
                  <code>{i.instanceId}</code>
                </td>
                <td>{i.workflowName ?? '?'}</td>
                <td>{i.status ?? 'unknown'}</td>
                <td>{i.currentStepId ?? '-'}</td>
                <td>{i.hopCount ?? '-'}</td>
                <td>{agoFrom(i.createdAt, ctx.now)}</td>
                <td>{label(i.machine)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {live && noRun.length > 0 && (
        <p data-testid="wf-no-runs">
          No workflow has been run on {noRun.map((m) => label(m.machine)).join(', ')} (its run list
          was read and is empty).
        </p>
      )}
      {live && runsUnread.length > 0 && (
        <p className="quiet" data-testid="wf-unread">
          Run list not read on {runsUnread.map((m) => label(m.machine)).join(', ')}: that is not the
          same as no runs.
        </p>
      )}

      <p className="quiet" data-testid="wf-trail-none">
        A run&apos;s step trace: not collected.
      </p>
    </main>
  );
}

export const page: PageDef = {
  key: 'workflows',
  label: 'Workflows',
  group: 'agents',
  component: Workflows,
  blurb: 'Built-in workflow specs and runs.',
};
