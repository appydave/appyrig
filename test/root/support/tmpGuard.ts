/**
 * C107: vitest globalSetup for test/root. The run gets a temp folder of its own: TMPDIR points at it
 * before any test worker starts, so os.tmpdir() in a test, and in every child process that inherits
 * the environment, lands there. At the end of the run the folder must be empty: anything left is a
 * temp dir some test made and never removed, and the run fails naming it. The check sees the whole
 * run at once, so it does not depend on which file or test runs last.
 * Only this run's own folder is removed; nothing else in the real temp folder is touched.
 * A throw during teardown is only logged by vitest, so the guard also sets the exit code.
 */
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Not test leftovers: tool caches (tsx, node's compile cache) and the provenance check's fixed-name
 * fallback report folder (scripts/provenance/check.ts), each one folder that is reused, never piled up.
 */
const EXPECTED = /^(tsx-\d+|node-compile-cache|appyrig-provenance)$/;

/** @public vitest calls this (globalSetup) */
export default function setup(): () => void {
  const previous = process.env.TMPDIR;
  const own = mkdtempSync(join(tmpdir(), 'appyrig-root-tests-'));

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
        `test/root left ${left.length} temp dir(s) behind: ${left.sort().join(', ')}. ` +
          'Remove each one when its test finishes (test/root/support/tempDir.ts).'
      );
    }
  };
}
