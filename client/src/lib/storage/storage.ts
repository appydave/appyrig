/**
 * Per-viewer conveniences kept in localStorage (a remembered tab, a collapsed section). Storage can
 * be missing or throw (private window, blocked site data), so every read and write is guarded and
 * the page must render correctly without it. A failed read is the same as "nothing stored".
 */

/** The stored string, or null when nothing is stored or storage is unavailable. */
export function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Stores a string; silently does nothing when storage is unavailable. */
export function writeStored(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // per-viewer convenience only
  }
}

/** The stored JSON value, or `fallback` when nothing is stored, it does not parse, or storage is unavailable. */
export function readStoredJson(key: string, fallback: unknown): unknown {
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? JSON.stringify(fallback));
  } catch {
    return fallback;
  }
}

/** Stores a JSON value; silently does nothing when storage is unavailable. */
export function writeStoredJson(key: string, value: unknown): void {
  writeStored(key, JSON.stringify(value));
}

/** A plain object (not an array, not null) from storage; anything else reads as `{}`. */
export function readStoredRecord<T extends object>(key: string): T {
  const v = readStoredJson(key, {});

  return (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as T;
}
