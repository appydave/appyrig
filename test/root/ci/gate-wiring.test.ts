import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Audit #33: a gate that nothing calls protects nothing. These pins fail if CI stops running the
 * parent-cycles gate, or if husky stops calling the pre-push hook (the hook's own check list is
 * pinned in test/root/hooks/pre-push.test.ts).
 */

const ROOT = join(import.meta.dirname, '..', '..', '..');
const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8');

describe('Feature: CI still runs the parent-cycles gate', () => {
  const scripts = JSON.parse(read('package.json')).scripts as Record<string, string>;

  it('Scenario: given ci.yml, then a step runs npm run arch:parent-cycles', () => {
    expect(read('.github/workflows/ci.yml')).toMatch(/^\s*run:\s*npm run arch:parent-cycles\s*$/m);
  });

  it('Scenario: given the arch:parent-cycles script, then it runs a gate file that exists', () => {
    const [, file] = /^node (\S+\.mjs)\s*$/.exec(scripts['arch:parent-cycles'] ?? '') ?? [];

    expect(file, 'arch:parent-cycles must be `node <gate>.mjs` with no flags').toBeDefined();
    expect(existsSync(join(ROOT, file!))).toBe(true);
  });
});

describe('Feature: husky still calls the pre-push hook', () => {
  it('Scenario: given the package prepare script, then it installs husky', () => {
    const scripts = JSON.parse(read('package.json')).scripts as Record<string, string>;

    expect(scripts.prepare).toBe('husky');
  });

  it('Scenario: given .husky/pre-push, then it runs lint/hooks/pre-push.mjs', () => {
    expect(read('.husky/pre-push')).toMatch(/^node lint\/hooks\/pre-push\.mjs\s*$/m);
    expect(existsSync(join(ROOT, 'lint/hooks/pre-push.mjs'))).toBe(true);
  });
});
