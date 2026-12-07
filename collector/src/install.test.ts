import { describe, expect, it, onTestFinished } from 'vitest';
import { execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  chmodSync,
  symlinkSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// C106: a temp dir is removed when the test that made it finishes, pass or fail.
const tempDir = (prefix: string) => {
  const d = mkdtempSync(join(tmpdir(), prefix));

  onTestFinished(() => rmSync(d, { recursive: true, force: true }));

  return d;
};

const hasRig = (() => {
  try {
    execFileSync('/bin/sh', ['-c', 'command -v rig'], { stdio: 'ignore' });

    return true;
  } catch {
    return false;
  }
})();

// plutil is a macOS tool: the plist is only read by launchd, so it is linted only where plutil exists.
const hasPlutil = (() => {
  try {
    execFileSync('/bin/sh', ['-c', 'command -v plutil'], { stdio: 'ignore' });

    return true;
  } catch {
    return false;
  }
})();

/** Install script, written to a temp plist dir and never loaded (--no-load). */
const SCRIPTS = resolve(import.meta.dirname, '../scripts');

function install(extra: string[] = [], env?: NodeJS.ProcessEnv) {
  const dir = tempDir('appyrig-install-');
  const token = join(dir, 'token');

  writeFileSync(token, 'hubtoken-0123456789abcdef\n');
  chmodSync(token, 0o600);

  const out = execFileSync(
    join(SCRIPTS, 'install.sh'),
    [
      '--hub',
      'http://100.126.70.25:7191',
      '--token-file',
      token,
      '--machine-id',
      'm2',
      '--plist-dir',
      dir,
      '--no-load',
      ...extra,
    ],
    { encoding: 'utf8', env }
  );

  return { dir, token, out };
}

describe('launchd install script', () => {
  it('writes a valid plist with absolute paths, a PATH, RunAtLoad and KeepAlive', () => {
    const { dir, token } = install(['--label', 'com.appydave.appyrig.collector.unittest']);
    const plist = join(dir, 'com.appydave.appyrig.collector.unittest.plist');

    if (hasPlutil) {
      execFileSync('plutil', ['-lint', plist]);
    } else {
      expect(readFileSync(plist, 'utf8')).toMatch(/^<\?xml[^>]*\?>\s*<!DOCTYPE plist/);
    }

    const xml = readFileSync(plist, 'utf8');

    expect(xml).toContain('<key>RunAtLoad</key><true/>');
    // launchd sets no locale; tmux mangles control characters without a UTF-8 one
    expect(xml).toContain('<key>LC_ALL</key><string>en_US.UTF-8</string>');
    expect(xml).toContain('<key>KeepAlive</key><true/>');
    expect(xml).toContain('http://100.126.70.25:7191');
    expect(xml).toContain(token);
    expect(xml).toMatch(/<key>PATH<\/key><string>[^<]*\/(bin|usr\/bin)/);
    expect(xml).toMatch(/<key>APPYRIG_TMUX_BIN<\/key><string>\//);
    // rig is optional (a machine without OpenRig, like the M4): absolute when on PATH, else bare.
    expect(xml).toMatch(
      hasRig ? /<key>APPYRIG_RIG_BIN<\/key><string>\// : /<key>APPYRIG_RIG_BIN<\/key><string>rig</
    );
    expect(xml).toMatch(
      /<string>\/[^<]*\/node<\/string>\s*<string>\/[^<]*\/dist\/main\.js<\/string>/
    );
    expect(xml).toContain('appyrig-collector-unittest.log');
    // the token value itself never lands in the plist, only its path
    expect(xml).not.toContain('hubtoken-0123456789abcdef');
  });

  it('the default label is the real one and keeps the real log name', () => {
    const { dir } = install();
    const xml = readFileSync(join(dir, 'com.appydave.appyrig.collector.plist'), 'utf8');

    expect(xml).toContain('<key>Label</key><string>com.appydave.appyrig.collector</string>');
    expect(xml).toContain('Logs/appyrig-collector.log');
  });

  it('keeps the ~/.local/node-current link unresolved in ProgramArguments and PATH', () => {
    const home = tempDir('appyrig-install-home-');
    const real = join(home, '.nvm', 'v1');
    const link = join(home, '.local', 'node-current', 'bin');

    mkdirSync(join(home, '.local'), { recursive: true });
    mkdirSync(join(real, 'bin'), { recursive: true });
    symlinkSync(real, join(home, '.local', 'node-current'));
    writeFileSync(join(link, 'node'), '#!/bin/sh\n', { mode: 0o755 });
    chmodSync(join(link, 'node'), 0o755);

    const { dir } = install([], { ...process.env, HOME: home });
    const xml = readFileSync(join(dir, 'com.appydave.appyrig.collector.plist'), 'utf8');

    expect(xml).toContain(`<string>${link}/node</string>`);
    expect(xml).toMatch(new RegExp(`<key>PATH</key><string>${link}:`));
    expect(xml).not.toContain(join(real, 'bin'));
  });

  it('refuses a missing token file and a missing hub', () => {
    const run = (args: string[]) => () =>
      execFileSync(join(SCRIPTS, 'install.sh'), [...args, '--no-load'], { stdio: 'pipe' });

    expect(run(['--hub', 'http://x:1', '--token-file', '/nonexistent/token'])).toThrow();
    expect(run(['--token-file', '/nonexistent/token'])).toThrow();
  });
});
