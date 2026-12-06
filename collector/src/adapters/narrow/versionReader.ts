/**
 * C77: the `rig` binary's version, re-read every `ttlMs` so an upgrade shows without a collector restart.
 * A failed read keeps the last good value and is retried after a short hold: a machine with no `rig` at
 * all must not spawn a process on every push.
 */

const VERSION_TTL_MS = 60_000;
/** A failed `rig --version` is retried after this, not held for the full TTL. */
const VERSION_FAIL_HOLD_MS = 10_000;

export function createVersionReader(
  readOutput: () => Promise<string>,
  ttlMs: number = VERSION_TTL_MS
): () => Promise<string | null> {
  let cache: { at: number; value: string | null; ok: boolean } | null = null;

  const attempt = async (): Promise<string | null> => {
    try {
      return (await readOutput()).trim().split(/\s+/)[0] || null;
    } catch {
      return null;
    }
  };

  return async () => {
    if (cache && Date.now() - cache.at < (cache.ok ? ttlMs : VERSION_FAIL_HOLD_MS)) {
      return cache.value;
    }

    const value = await attempt();

    cache = { at: Date.now(), value: value ?? cache?.value ?? null, ok: value !== null };

    return cache.value;
  };
}
