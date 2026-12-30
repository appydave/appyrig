import { FakeControl } from '@client/kit/index.js';
import { useNavGroups } from '@client/shell/NavContext.js';
import type { PageDef, PageProps } from '@client/app/types.js';

/**
 * The About page: what AppyRig is, where things are, and what is real versus a mock. Uses the kit (one FakeControl) so later waves have an example.
 */
function AboutPage({ ctx }: PageProps) {
  const navGroups = useNavGroups();
  const rig = ctx.allMachines.flatMap((m) =>
    m.snapshot.rigs.map((r) => ({ name: r.name, machine: m.machine.label }))
  )[0];

  return (
    <main className="view ar-about" data-testid="ar-about">
      <h2>About</h2>
      <p>
        AppyRig is a read-only view of David&rsquo;s OpenRig fleet across the M2, the M4 and Roamy:
        the rigs, the seats and what they are doing. It reads the hub&rsquo;s collected data and
        never changes a rig. The screens of the old V1 are kept in <b>⋯ → V1 archive</b>.
      </p>
      <h3>Where things are</h3>
      <ul className="ar-about-groups">
        {navGroups.map((g) => (
          <li key={g.key}>
            <b>{g.label}:</b>{' '}
            {g.pages.map((p, i) => (
              <span key={p.key}>
                {i > 0 && ' · '}
                <span>{p.label}</span>
              </span>
            ))}
          </li>
        ))}
      </ul>
      <h3>What is real, what is a mock</h3>
      <p>
        What you read comes from your Macs. Where AppyRig does not collect something, the page says
        &ldquo;not collected&rdquo;. A control AppyRig does not have yet is shown as a mock: it
        walks through confirm, progress and result, and changes nothing.
      </p>
      <p>
        <FakeControl
          label={rig ? `Restore ${rig.name}` : 'Restore rig'}
          question={rig ? `Restore ${rig.name} on ${rig.machine}?` : 'Restore this rig?'}
          result={rig ? `${rig.name} restored (pretend)` : 'Restored (pretend)'}
        />
      </p>
    </main>
  );
}

export const page: PageDef = {
  key: 'about',
  label: 'About',
  group: 'hood',
  component: AboutPage,
  blurb: 'What AppyRig is, where things are, what is real and what is still a mock.',
};
