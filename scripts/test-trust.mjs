#!/usr/bin/env node
/**
 * G00b: tests you can trust. Fails on the ways a test stops proving anything:
 *   skip      a skipped, conditional, todo or focused test (skip, skipIf, runIf, todo, fixme, only)
 *   ci        a test that reads CI, so it behaves differently there
 *   snapshot  a switch that rewrites the expected value, so every change passes
 *   env       an assertion that runs only when an environment variable is set
 *   sleep     a wall-clock sleep in a browser test
 *   sleep-unit  a promise that sleeps (or waitForTimeout) in a unit test
 *   retry     a retry (`.retry(`, a `{ retry: n }` test option, `retry`/`retries` in a vitest or playwright config)
 *   empty     the scan found no test files at all, so "ok" would mean nothing
 * Scans *.test.* and *.spec.* files. `--root <dir>` points it at another tree (test/root/test-trust.test.ts
 * uses that to prove it fails). Each message says what to do instead.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const rootArg = process.argv.indexOf('--root');
const root = resolve(rootArg > 0 ? process.argv[rootArg + 1] : join(import.meta.dirname, '..'));
const DIRS = ['client/src', 'server/src', 'collector/src', 'shared/src', 'e2e', 'test'];
// Read by regex for docs/gates.md (scripts/gates-doc): keep this one plain literal list, nothing
// appended with .concat or spread, or the extra entries are left out of the doc without an error.
const SKIP_DIRS = new Set(['node_modules', 'dist', 'fixtures', 'test-results']);
const TEST_FILE = /\.(test|spec)\.(ts|tsx|mjs|js)$/;

const RULES = [
  {
    id: 'skip',
    re: /\b(?:it|test|describe|suite)(?:\.concurrent)?\.(?:skip|skipIf|runIf|todo|fixme|only|fails)\b|\b(?:xit|xtest|xdescribe)\s*\(|\b(?:ctx|context|task)\.skip\s*\(/,
    why: 'a skipped, conditional or focused test proves nothing where it does not run. Make it run everywhere: put what it needs in test/fixtures, or delete the test.',
  },
  {
    id: 'ci',
    re: /process\.env\.CI\b|env\.CI\b/,
    why: 'a test that reads CI behaves differently in CI. Remove the branch so the same test runs on every machine.',
  },
  {
    id: 'snapshot',
    re: /UPDATE_SNAPSHOTS|UPDATE_FIXTURES|REGENERATE|updateSnapshots\s*:\s*['"](?:all|changed)['"]/,
    why: 'a switch that rewrites the expected value makes any change pass. The test only compares; put the rewrite in a script (npm run snapshots:update).',
  },
  {
    id: 'env',
    // if (env) expect / if (!env) return / env && expect / env ? expect
    re: /\bif\s*\(\s*!*\s*process\.env\.\w+[^)]*\)\s*\{?\s*(?:await\s+)?(?:expect\b|return\b)|process\.env\.\w+\s*(?:&&|\?)\s*(?:await\s+)?expect\b/,
    why: 'an assertion (or an early return before it) that depends on an environment variable does not run when it is not set. Set the value in the test and assert unconditionally.',
  },
  {
    id: 'sleep',
    re: /\bwaitForTimeout\s*\(|(?<![.\w])setTimeout\s*\(/,
    why: 'a fixed sleep (waitForTimeout or a setTimeout promise) is slow when the page is ready and flaky when it is not. Wait on a locator expectation, expect.poll, or run page.clock forward.',
    only: /(^|\/)e2e\//,
  },
  {
    id: 'sleep-unit',
    // new Promise((r) => setTimeout(r, ms)) / (resolve) => { setTimeout(() => resolve(), ms) } (the promise's own resolver is the timer's callback), or setTimeout imported from timers/promises (any rename; a namespace or default import too).
    re: /\bwaitForTimeout\s*\(|\bimport\s*(?:\{[^}]*\bsetTimeout\b[^}]*\}|\*\s*as\s+\w+|\w+)\s*from\s*['"](?:node:)?timers\/promises['"]|new Promise(?:<[^>]*>)?\(\s*\(?\s*(\w+)\s*\)?\s*=>\s*\{?\s*setTimeout\(\s*(?:\1\b|\(\)\s*=>\s*\1\s*\()/,
    why: 'a promise that sleeps is slow when the code is ready and flaky when it is not. Wait for the thing itself: vi.waitFor / expect.poll / await screen.findBy... for a result, `await act(async () => {})` to flush effects, or fake timers (vi.useFakeTimers + advanceTimersByTimeAsync) for time. Limit: this is a pattern match on the promise-sleep shape, so a sleep written through some other helper (your own `sleep(50)`, a delay from a library) gets past it; do not write those either. An import of setTimeout from timers/promises is flagged on the import line, whatever it is renamed to. NOT detected (a unit test must not sleep by any of them either): `export { setTimeout } from node:timers/promises`, `import { promises } from node:timers` then `promises.setTimeout`, `import D, { setTimeout }` or `import D, * as x` from timers/promises, and a dynamic `await import(node:timers/promises)`.',
    not: /(^|\/)e2e\//,
  },
  {
    id: 'retry',
    re: /\.retry\s*\(|\{\s*retry\s*:/,
    why: 'a retried test hides flakiness: it passes on the second try. Fix the race or the shared state instead.',
  },
];

// Configs where a retry setting turns a flaky test green.
const CONFIG_FILE = /^(?:vitest|playwright)(?:\.[\w-]+)*\.config\.(?:ts|mts|js|mjs|cjs)$/;
const RETRY_CONFIG = /\b(?:retry|retries)\s*:\s*(?:[^\s0]|0\d)/;
const RETRY_WHY =
  'a retried test hides flakiness: it passes on the second try. Fix the race or the shared state instead.';
const WORKSPACES = ['', 'client', 'server', 'collector', 'shared'];

function* walk(dir) {
  let names;

  try {
    names = readdirSync(dir);
  } catch {
    return;
  }

  for (const name of names) {
    if (SKIP_DIRS.has(name)) {
      continue;
    }

    const p = join(dir, name);

    if (statSync(p).isDirectory()) {
      yield* walk(p);
    } else if (TEST_FILE.test(name)) {
      yield p;
    }
  }
}

const hits = [];
let scanned = 0;

for (const d of DIRS) {
  for (const file of walk(join(root, d))) {
    const rel = relative(root, file);
    scanned++;
    const text = readFileSync(file, 'utf8');

    for (const rule of RULES) {
      if ((rule.only && !rule.only.test(rel)) || rule.not?.test(rel)) {
        continue;
      }

      const g = new RegExp(rule.re.source, 'g');

      for (const m of text.matchAll(g)) {
        const line = text.slice(0, m.index).split('\n').length;

        hits.push(`${rel}:${line} [${rule.id}] ${m[0].trim()}`);
      }
    }
  }
}

// A retry setting in a vitest or playwright config (root or workspace).
for (const ws of WORKSPACES) {
  let names = [];

  try {
    names = readdirSync(join(root, ws));
  } catch {
    // no such workspace in a --root tree
  }

  for (const name of names.filter((n) => CONFIG_FILE.test(n))) {
    const rel = join(ws, name);
    const text = readFileSync(join(root, rel), 'utf8');

    for (const m of text.matchAll(new RegExp(RETRY_CONFIG.source, 'g'))) {
      hits.push(`${rel}:${text.slice(0, m.index).split('\n').length} [retry] ${m[0].trim()}`);
    }
  }
}

// test/root has its own vitest config.
try {
  const text = readFileSync(join(root, 'test/root/vitest.config.ts'), 'utf8');

  for (const m of text.matchAll(new RegExp(RETRY_CONFIG.source, 'g'))) {
    hits.push(
      `test/root/vitest.config.ts:${text.slice(0, m.index).split('\n').length} [retry] ${m[0].trim()}`
    );
  }
} catch {
  // absent in a --root tree
}

// A rewrite flag on a test command in the root or any workspace package.json.
for (const ws of WORKSPACES) {
  const rel = join(ws, 'package.json');

  try {
    const scripts = JSON.parse(readFileSync(join(root, rel), 'utf8')).scripts ?? {};

    for (const [name, cmd] of Object.entries(scripts)) {
      if (/\b(?:vitest|playwright)\b.*(?:\s-u\b|--update)/.test(cmd)) {
        hits.push(`${rel} scripts.${name} [snapshot] ${cmd}`);
      }
    }
  } catch {
    // no package.json here in a --root tree
  }
}

// A scan that found nothing proves nothing: a moved folder or a wrong --root must not print "ok".
if (scanned === 0) {
  hits.push(`${root} [empty] scanned 0 test files under ${DIRS.join(', ')}`);
}

if (hits.length) {
  const whys = RULES.filter((r) => hits.some((h) => h.includes(`[${r.id}]`))).map(
    (r) => `[${r.id}] ${r.why}`
  );

  if (hits.some((h) => h.includes('[empty]'))) {
    whys.push(
      '[empty] the gate found no test files, so it checked nothing. Check --root and the folders it scans.'
    );
  }

  console.error(
    `test-trust FAILED: ${hits.length} finding(s)\n${hits.join('\n')}\n\n${whys.join('\n')}`
  );
  process.exit(1);
}

console.log(
  `test-trust ok: ${scanned} test files, none skipped, CI-only, retried, snapshot-rewriting, env-gated or sleeping`
);
