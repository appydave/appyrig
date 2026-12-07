import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import setup from '@root/scripts/vitest/tmp-guard.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8');

// Audit #34: the temp-folder leak check (C107) ran for test/root only; collector and server could leak unnoticed.
describe('Feature: every node test suite fails on a temp dir it leaves behind', () => {
  it.each(['test/root', 'collector', 'server'])(
    'Scenario: given the %s vitest config, then its globalSetup runs the temp guard',
    (suite) => {
      expect(read(`${suite}/vitest.config.ts`)).toMatch(
        /globalSetup:\s*\[[^\]]*scripts\/vitest\/tmp-guard\.mjs/
      );
    }
  );

  describe('the guard itself', () => {
    const outer = process.env.TMPDIR;
    const exitCode = process.exitCode;

    afterEach(() => {
      process.env.TMPDIR = outer;
      process.exitCode = exitCode;
    });

    it('Scenario: given a run that leaves a dir, then teardown names it with the suite and fails the run', () => {
      const teardown = setup({ config: { root: join(ROOT, 'collector') } });

      mkdirSync(join(process.env.TMPDIR!, 'left-behind-xyz'));
      expect(teardown).toThrow(
        /^collector left 1 temp dir\(s\) behind: left-behind-xyz\. .*\(an afterEach rmSync\)\.$/
      );
      expect(process.exitCode).toBe(1);
      expect(process.env.TMPDIR).toBe(outer);
    });

    it('Scenario: given a run that cleans up, then teardown passes', () => {
      const teardown = setup({ config: { root: join(ROOT, 'server') } });

      mkdirSync(join(process.env.TMPDIR!, 'node-compile-cache'));
      expect(teardown).not.toThrow();
      expect(process.env.TMPDIR).toBe(outer);
    });
  });
});
