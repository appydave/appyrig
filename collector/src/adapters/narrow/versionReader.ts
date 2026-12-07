/**
 * C77: the `rig` binary's version, re-read every `ttlMs` so an upgrade shows without a collector restart.
 * A failed read keeps the last good value and is retried after a short hold: a machine with no `rig` at
 * all must not spawn a process on every push.
 *
 * C105: the read runs in the background and the caller never waits on it. A call returns the last value
 * known (null before the first read has finished) and, when that value is stale, starts one refresh;
 * the next call after it finishes sees the new value. A `rig` that hangs delays nothing but itself.
 */

const VERSION_TTL_MS = 60_000;
/** A failed `rig --version` is retried after this, not held for the full TTL. */
const VERSION_FAIL_HOLD_MS = 10_000;

export function createVersionReader(
  readOutput: () => Promise<string>,
  ttlMs: number = VERSION_TTL_MS
): () => Promise<string | null> {
  let cache: { at: number; value: string | null; ok: boolean } | null = null;
  let inFlight = false;

  const attempt = async (): Promise<string | null> => {
    try {
      return (await readOutput()).trim().split(/\s+/)[0] || null;
    } catch {
      return null;
    }
  };

  const refresh = (): void => {
    inFlight = true;
    void attempt().then((value) => {
      cache = { at: Date.now(), value: value ?? cache?.value ?? null, ok: value !== null };
      inFlight = false;
    });
  };

  return async () => {
    const fresh = cache && Date.now() - cache.at < (cache.ok ? ttlMs : VERSION_FAIL_HOLD_MS);

    if (!fresh && !inFlight) {
      refresh();
    }

    return cache?.value ?? null;
  };
}
