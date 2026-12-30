/** "▲ 2": seats blocked, or that asked you something. On a rig's box and on the open rig. */
export function NeedsMeFlag({ count }: { count: number }) {
  if (count === 0) {
    return null;
  }

  return (
    <span
      className="g2-flag"
      data-flag="needsMe"
      title="Needs you: blocked, or asked you something"
    >
      ▲ {count}
    </span>
  );
}
