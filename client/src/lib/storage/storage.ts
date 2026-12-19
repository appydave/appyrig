/**
 * Per-viewer conveniences kept in localStorage (a remembered tab, a collapsed section). Storage can
 * be missing or throw (private window, blocked site data), so every read and write is guarded and
 * the page must render correctly without it. A failed read is the same as "nothing stored".
 */

/** Anything JSON.parse can return. */
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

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
export function readStoredJson(key: string, fallback: Json): Json {
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? JSON.stringify(fallback));
  } catch {
    return fallback;
  }
}

/** Stores a JSON value; silently does nothing when storage is unavailable. */
export function writeStoredJson(key: string, value: Json): void {
  writeStored(key, JSON.stringify(value));
}

/**
 * A plain object from storage, keeping only the entries whose value `isValue` accepts; anything that is
 * not a plain object (an array, null, a number) reads as `{}`.
 */
export function readStoredRecord<T extends Json>(
  key: string,
  isValue: (v: Json) => v is T
): Record<string, T> {
  const v = readStoredJson(key, {});

  if (!v || typeof v !== 'object' || Array.isArray(v)) {
    return {};
  }

  return Object.fromEntries(Object.entries(v).filter((e): e is [string, T] => isValue(e[1])));
}
