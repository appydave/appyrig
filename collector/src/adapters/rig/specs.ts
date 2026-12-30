import { lstat, readdir, readFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { parse } from 'yaml';
import { OpenRig, RIG_SUMMARY_MAX } from '@appydave/shared';
import { redactString } from '@collector/redact.js';
import type { Sources } from '@collector/adapters/types.js';

/**
 * Finds each rig's spec file on this machine, two ways. (1) A scan of the configured spec folders for
 * `rig.yaml` / `rig-<variant>.yaml`, matched on the file's `name:`: this finds every spec, launched or
 * not. (2) C75/C105: OpenRig's launch records (`GET /api/bootstrap`, see narrow/launchRecords.ts) give
 * the file each running rig was launched from; that file is matched by path, and read directly when the
 * scan did not find it (launched from outside the spec folders, or a name the scan's pattern misses).
 * Read-only: files are read, never written. A rig with no match is reported as not found by the caller,
 * never guessed at.
 */

/** `specValid` and, when there is something to say, `specWarnings`, as a rig or spec entry has them. */
export const verdictOf = ({ spec, warnings }: SpecInfo) => ({
  specValid: spec !== null,
  ...(warnings ? { specWarnings: warnings } : {}),
});

export interface SpecInfo {
  /** Absolute path of the rig.yaml. */
  path: string;
  /** The configured spec folder it was found under: the outer limit for anything read about this rig. */
  root: string;
  /** The `summary:` text with whitespace folded; null when the file has none. */
  summary: string | null;
  /**
   * The whole file as OpenRig's RigSpec (`OpenRig.RigSpecSchema`, strict as OpenRig is). null when
   * the file does not validate: OpenRig would refuse it, so none of its fields are trusted, though
   * the rig is still matched on `name:`.
   */
  spec: OpenRig.RigSpec | null;
  /** Keys in the file this mirror does not know (OpenRig.readRigSpec). Absent = none. */
  warnings?: string[];
}

const MAX_DEPTH = 5;

/** Run card R3: `rig.yaml`, or a variant `rig-<v>.yaml` (ylo-thumbs/rig-d10.yaml is rig ylo-d10). */
const SPEC_FILE = /^rig(?:-[A-Za-z0-9._-]+)?\.ya?ml$/;

/** The variant of a spec file: `d10` for rig-d10.yaml, null for rig.yaml. */
export const specVariant = (name: string): string | null =>
  /^rig-([A-Za-z0-9._-]+)\.ya?ml$/.exec(name)?.[1] ?? null;

const SKIP = new Set(['node_modules', '.git', 'dist', 'build']);

export function parseSpec(text: string): {
  name: string;
  summary: string | null;
  spec: OpenRig.RigSpec | null;
  warnings?: string[];
} | null {
  let doc: unknown;

  try {
    doc = parse(text);
  } catch {
    return null;
  }

  if (typeof doc !== 'object' || doc === null) {
    return null;
  }

  const { name, summary } = doc as { name?: unknown; summary?: unknown };

  if (typeof name !== 'string' || !name.trim()) {
    return null;
  }

  const folded =
    typeof summary === 'string' ? redactString(summary.replace(/\s+/g, ' ').trim()) : '';
  const { spec, warnings } = OpenRig.readRigSpec(OpenRig.RigDocumentSchema.parse(doc));

  return {
    name: name.trim(),
    summary: folded ? folded.slice(0, RIG_SUMMARY_MAX) : null,
    spec,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

async function walk(dir: string, depth: number, out: string[]): Promise<void> {
  let entries;

  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return; // a configured folder that is missing on this machine is simply empty
  }

  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.isFile() && SPEC_FILE.test(e.name)) {
      out.push(join(dir, e.name));
    } else if (e.isDirectory() && depth < MAX_DEPTH && !SKIP.has(e.name)) {
      await walk(join(dir, e.name), depth + 1, out);
    }
  }
}

/** rig name → spec. Folders are searched in order, so the first folder listed wins a name clash. */
export async function scanSpecs(folders: string[]): Promise<Map<string, SpecInfo>> {
  const found = new Map<string, SpecInfo>();

  for (const folder of folders) {
    const files: string[] = [];

    await walk(folder, 0, files);
    for (const path of files) {
      try {
        const spec = parseSpec(await readFile(path, 'utf8'));

        if (spec && !found.has(spec.name)) {
          const { name, ...info } = spec;

          found.set(name, { ...info, path, root: folder });
        }
      } catch {
        // unreadable file: skip it
      }
    }
  }

  return found;
}

/**
 * C75: the scan, also keyed by each rig's RUNNING name. OpenRig records the file a rig was launched
 * from, so a rig launched with `rig up --name` (running name != the spec's `name:`) finds its spec by
 * that path; a rig with no recorded path, or one whose file is not in the scan, keeps matching on name.
 */
export function withRunningNames(
  specs: Map<string, SpecInfo> | null,
  launchPaths: Map<string, string> | undefined
): Map<string, SpecInfo> | null {
  if (!specs) {
    return null;
  }

  const byPath = new Map([...specs.values()].map((spec) => [spec.path, spec]));
  const out = new Map(specs);

  for (const [rig, path] of launchPaths ?? []) {
    const spec = byPath.get(path);

    if (spec) {
      out.set(rig, spec);
    }
  }

  return out;
}

/** Most bytes of a launch-recorded spec file read directly. */
const LAUNCH_SPEC_MAX = 256 * 1024;

/**
 * C105: one spec file read by its path, as OpenRig recorded it at launch. Its own folder is the outer
 * limit for anything read about the rig (an AgentSpec `path:` ref outside it is refused). null when the
 * file is gone, not a regular file, too big or not a spec.
 */
async function readSpecFile(path: string): Promise<SpecInfo | null> {
  if (!isAbsolute(path)) {
    return null;
  }

  try {
    const st = await lstat(path);

    if (!st.isFile() || st.size > LAUNCH_SPEC_MAX) {
      return null;
    }

    const spec = parseSpec(await readFile(path, 'utf8'));

    return spec ? { path, root: dirname(path), summary: spec.summary, spec: spec.spec } : null;
  } catch {
    return null;
  }
}

/** C105: `read(path)` remembered for `ttlMs`; `keep(paths)` forgets every other path. */
function cachedReads<T>(read: (path: string) => Promise<T>, ttlMs: number, now: () => number) {
  const cache = new Map<string, { at: number; value: T }>();

  return {
    async get(path: string): Promise<T> {
      const hit = cache.get(path);

      if (hit && now() - hit.at < ttlMs) {
        return hit.value;
      }

      const value = await read(path);

      cache.set(path, { at: now(), value });

      return value;
    },
    keep(paths: Set<string>): void {
      [...cache.keys()].filter((p) => !paths.has(p)).forEach((p) => cache.delete(p));
    },
  };
}

/**
 * C105: the scan plus, for each running rig whose launch file the scan did not find, that file read
 * directly and keyed by the running name. Each file is read at most once per `ttlMs`, and forgotten
 * once no running rig points at it.
 */
export function createLaunchSpecs(
  ttlMs = 60_000,
  now: () => number = Date.now,
  read: (path: string) => Promise<SpecInfo | null> = readSpecFile
) {
  const files = cachedReads(read, ttlMs, now);

  return async (
    scan: Map<string, SpecInfo>,
    launchPaths: Map<string, string> | undefined
  ): Promise<Map<string, SpecInfo>> => {
    const scanned = new Set([...scan.values()].map((spec) => spec.path));
    const missed = [...(launchPaths ?? [])].filter(([, path]) => !scanned.has(path));
    const out = new Map(scan);

    for (const [rig, path] of missed) {
      const spec = await files.get(path);

      if (spec) {
        out.set(rig, spec);
      }
    }

    files.keep(new Set(missed.map(([, path]) => path)));

    return out;
  };
}

/** What the spec scan finds on this machine, also keyed by running names (empty without a spec source). */
export async function runningSpecs(sources: Sources): Promise<Map<string, SpecInfo>> {
  return (
    withRunningNames(sources.specs ? await sources.specs() : null, sources.launchPaths?.()) ??
    new Map()
  );
}

/** A scan reused for `ttlMs`, so a push every few seconds does not walk the disk each time. */
export function createSpecIndex(
  folders: string[],
  ttlMs = 60_000,
  now: () => number = Date.now
): () => Promise<Map<string, SpecInfo>> {
  let cache: { at: number; value: Map<string, SpecInfo> } | null = null;

  return async () => {
    if (cache && now() - cache.at < ttlMs) {
      return cache.value;
    }

    cache = { at: now(), value: await scanSpecs(folders) };

    return cache.value;
  };
}
