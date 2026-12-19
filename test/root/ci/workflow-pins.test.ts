import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Audit #39: a floating action tag (`@v4`) can be moved to new code, and a workflow with no
 * `permissions:` block gets the repository's default token. Every `uses:` is pinned to a full
 * commit SHA (the tag kept as a trailing comment), and every workflow sets a top-level
 * `permissions:` of read-only contents. A job that needs more adds its own block, and says why here.
 */

const DIR = join(import.meta.dirname, '..', '..', '..', '.github', 'workflows');
const files = readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f));

describe('Feature: workflows are pinned and least-privilege', () => {
  it('Scenario: given the workflows folder, then it has workflows to check', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(files)('Scenario: given %s, then every remote action is pinned to a full SHA', (file) => {
    const uses = readFileSync(join(DIR, file), 'utf8')
      .split('\n')
      .map((text, i) => ({ text, line: i + 1 }))
      .filter(({ text }) => /^\s*(?:-\s+)?uses:/.test(text) && !/uses:\s*\.\//.test(text));
    const unpinned = uses
      .filter(({ text }) => !/uses:\s*[\w./-]+@[0-9a-f]{40}\s+#\s*\S+/.test(text))
      .map(({ text, line }) => `${file}:${line} ${text.trim()}`);

    expect(uses.length).toBeGreaterThan(0);
    expect(unpinned, 'pin to a commit SHA and keep the tag as a trailing comment').toEqual([]);
  });

  it.each(files)(
    'Scenario: given %s, then it sets top-level permissions: contents: read',
    (file) => {
      expect(readFileSync(join(DIR, file), 'utf8')).toMatch(
        /^permissions:\s*\n\s+contents:\s*read\s*$/m
      );
    }
  );
});
