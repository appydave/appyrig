/** "3d 4h", "2h 10m", "5m": how long, in the two largest units. */
export function waited(ms: number): string {
  const m = Math.floor(ms / 60_000);

  if (m < 1) {
    return 'just now';
  }

  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);

  if (d > 0) {
    return `${d}d ${h}h`;
  }

  if (h > 0) {
    return `${h}h ${m % 60}m`;
  }

  return `${m}m`;
}
