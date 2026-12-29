const rigs = (n: number) => (n === 1 ? 'rig' : 'rigs');

/** In the caption: the lines not drawn, and why. */
export function HiddenLines({ stopped, folded }: { stopped: number; folded: number }) {
  if (!stopped && !folded) {
    return null;
  }

  return (
    <span data-testid="g2-hidden-lines">
      {stopped > 0 && ` · ${stopped} to hidden stopped ${rigs(stopped)}`}
      {folded > 0 && ` · ${folded} to folded Macs`}
    </span>
  );
}
