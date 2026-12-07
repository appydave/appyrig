/**
 * C107, audit #34: vitest globalSetup, shared by the server, collector and test/root configs. The run
 * gets a temp folder of its own: TMPDIR points at it before any test worker starts, so os.tmpdir() in
 * a test, and in every child process that inherits the environment, lands there. At the end of the run
 * the folder must be empty: anything left is a temp dir some test made and never removed, and the run
 * fails naming it. The check sees the whole run at once, so it does not depend on which file or test
 * runs last. Only this run's own folder is removed; nothing else in the real temp folder is touched.
 * A throw during teardown is only logged by vitest, so the guard also sets the exit code.
 */
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/**
 * Not test leftovers: tool caches (tsx, node's compile cache) and the provenance check's fixed-name
 * fallback report folder (scripts/provenance/check.ts), each one folder that is reused, never piled up.
 */
const EXPECTED = /^(tsx-\d+|node-compile-cache|appyrig-provenance)$/;

/** Where a suite has a helper that removes its temp dirs, the leak message names it. */
const HOW_TO_CLEAN = { 'test/root': 'test/root/support/tempDir.ts' };

/** The suite's name for the message: its root under the repo (test/root's config is rooted at the repo). */
const suiteOf = (project) => relative(ROOT, project?.config?.root ?? ROOT) || 'test/root';

/** @public vitest calls this (globalSetup) */
export default function setup(project) {
  const suite = suiteOf(project);
  const previous = process.env.TMPDIR;
  const own = mkdtempSync(join(tmpdir(), `appyrig-${suite.replace(/\W+/g, '-')}-tests-`));

  process.env.TMPDIR = own;

  return () => {
    const left = readdirSync(own).filter((name) => !EXPECTED.test(name));

    if (previous === undefined) {
      delete process.env.TMPDIR;
    } else {
      process.env.TMPDIR = previous;
    }

    rmSync(own, { recursive: true, force: true });

    if (left.length) {
      process.exitCode = 1;
      throw new Error(
        `${suite} left ${left.length} temp dir(s) behind: ${left.sort().join(', ')}. ` +
          `Remove each one when its test finishes (${HOW_TO_CLEAN[suite] ?? 'an afterEach rmSync'}).`
      );
    }
  };
}
