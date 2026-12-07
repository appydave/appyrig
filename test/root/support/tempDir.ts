import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';

/** C107: a temp dir that is removed when the test that made it finishes, pass or fail. Call it inside a test. */
export function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));

  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));

  return dir;
}
