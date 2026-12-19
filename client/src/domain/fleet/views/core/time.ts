/** An open item older than this is stale: left behind, not a queue building up. */
const MS_PER_SECOND = 1000;

const SECONDS_PER_MINUTE = 60;

const MINUTES_PER_HOUR = 60;

const HOURS_PER_DAY = 24;

/** An age reads in hours up to this many, then in days. */
const HOURS_BEFORE_DAYS = 48;

export const MS_PER_MINUTE = SECONDS_PER_MINUTE * MS_PER_SECOND;

const STALE_HOURS = 2;

/** How long an open item can sit before it counts as left behind rather than waiting. */
export const STALE_MS = STALE_HOURS * MINUTES_PER_HOUR * MS_PER_MINUTE;

export const ms = (iso: string) => Date.parse(iso);

/** "in 2h 10m" / "now" for a reset time. */
export function resetsIn(iso: string | null, now: number): string | null {
  if (!iso) {
    return null;
  }

  const m = Math.round((ms(iso) - now) / MS_PER_MINUTE);

  if (m <= 0) {
    return 'now';
  }

  const h = Math.floor(m / MINUTES_PER_HOUR);
  const d = Math.floor(h / HOURS_PER_DAY);

  if (d >= 1) {
    return `in ${d}d ${h % HOURS_PER_DAY}h`;
  }

  return h ? `in ${h}h ${m % MINUTES_PER_HOUR}m` : `in ${m}m`;
}

/** "4s", "3m", "2h", "5d". Negative ages (clock skew) read as 0s. */
export function ago(ms: number): string {
  const s = Math.max(0, Math.floor(ms / MS_PER_SECOND));

  if (s < SECONDS_PER_MINUTE) {
    return `${s}s`;
  }

  const m = Math.floor(s / SECONDS_PER_MINUTE);

  if (m < MINUTES_PER_HOUR) {
    return `${m}m`;
  }

  const h = Math.floor(m / MINUTES_PER_HOUR);

  if (h < HOURS_BEFORE_DAYS) {
    return `${h}h`;
  }

  return `${Math.floor(h / HOURS_PER_DAY)}d`;
}

const SECONDS_BEFORE_MINUTES = 90;
const MINUTES_BEFORE_HOURS = 90;

/**
 * Rounded age in words: "45s" / "5 min" / "2 h" (pass " s" as `secondsUnit` for "45 s"). Unlike
 * `ago` it rounds, switches to minutes at 90 s and to hours at 90 min, never reads in days, and does
 * not clamp a negative age. Used by the machine-health "last reading" line and the schema "read" line.
 */
export function agoRounded(ms: number, secondsUnit: 's' | ' s' = 's'): string {
  const s = Math.round(ms / MS_PER_SECOND);

  if (s < SECONDS_BEFORE_MINUTES) {
    return `${s}${secondsUnit}`;
  }

  const m = Math.round(s / SECONDS_PER_MINUTE);

  return m < MINUTES_BEFORE_HOURS ? `${m} min` : `${Math.round(m / MINUTES_PER_HOUR)} h`;
}

/** "12 min" / "3 h" / "2 d" between two times; reads in hours up to 48 h, then days. Never negative. */
export function agoBetween(now: number, then: number): string {
  const m = Math.max(0, Math.round((now - then) / MS_PER_MINUTE));

  return m < MINUTES_PER_HOUR
    ? `${m} min`
    : m < HOURS_BEFORE_DAYS * MINUTES_PER_HOUR
      ? `${Math.round(m / MINUTES_PER_HOUR)} h`
      : `${Math.round(m / (HOURS_PER_DAY * MINUTES_PER_HOUR))} d`;
}
