import { z } from 'zod';
import type { RigSummary } from '@appydave/shared';
import { errorMessage } from './errors.js';

/**
 * C75: which spec file each running rig was launched from. OpenRig keeps one `bootstrap_runs` row per
 * `rig up` (served read-only at `GET /api/bootstrap`, newest first) with the file's absolute path, so a rig
 * launched with `--name` can be tied to its spec without guessing from names.
 */

const REFRESH_MS = 60_000;

/** One record, read leniently: only the three fields used, and a row without them is skipped. */
const LaunchRow = z.object({
  sourceKind: z.literal('rig_spec'),
  sourceRef: z.string().startsWith('/'),
  rigId: z.string().min(1),
});

/** rig id → the rig.yaml of its newest spec-file launch (the list is newest first). */
function parseLaunchRuns(raw: unknown): Map<string, string> {
  const out = new Map<string, string>();

  for (const row of Array.isArray(raw) ? raw : []) {
    const launch = LaunchRow.safeParse(row);

    if (launch.success && !out.has(launch.data.rigId)) {
      out.set(launch.data.rigId, launch.data.sourceRef);
    }
  }

  return out;
}

/**
 * A rig id never changes its source (a relaunch gets a new id), so the records are re-read only when
 * `/api/ps` lists an id not known yet, at most once a minute. A 404 (an older OpenRig) is "no records",
 * quietly; any other failure is a warning and the last read is kept.
 */
export function createLaunchReader(getJson: (path: string) => Promise<unknown>) {
  let byRigId = new Map<string, string>();
  let paths = new Map<string, string>();
  let at = 0;
  // The last refresh's warnings, repeated on every read until a refresh succeeds (no flicker in between).
  let lastWarnings: string[] = [];

  const refresh = async (): Promise<string[]> => {
    at = Date.now();

    try {
      byRigId = parseLaunchRuns(await getJson('/api/bootstrap'));
    } catch (e) {
      lastWarnings = /HTTP 404/.test(errorMessage(e))
        ? []
        : [`launch records unreadable: ${errorMessage(e)} (matching specs by name)`];

      return lastWarnings;
    }

    lastWarnings = [];

    return lastWarnings;
  };

  return {
    /** Reads the records if a listed rig is new; returns any warnings. Updates `paths()`. */
    async read(rigs: RigSummary[]): Promise<string[]> {
      const stale = rigs.some((r) => !byRigId.has(r.id)) && Date.now() - at >= REFRESH_MS;
      const warnings = stale ? await refresh() : lastWarnings;
      const known = rigs.map((r) => [r.name, byRigId.get(r.id)] as const);

      paths = new Map(known.filter((k): k is [string, string] => k[1] !== undefined));

      return warnings;
    },
    /** Running rig name → spec path, for the rigs of the latest `read`. */
    paths: () => paths,
  };
}
