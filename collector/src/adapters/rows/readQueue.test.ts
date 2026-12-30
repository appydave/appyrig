import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MachineSnapshotSchema } from '@appydave/shared';
import { buildSnapshot } from '@collector/builder.js';
import { createSources } from '@collector/adapters/sources.js';

/** The two queue reads against a made-up `rig` program and a daemon with no rigs. */

const dir = mkdtempSync(join(tmpdir(), 'appyrig-queue-'));
const calls = join(dir, 'calls');
const daemon = createServer((_req, res) => res.end('[]'));
let daemonUrl = '';

const row = (id: string, state: string, minute: number) => ({
  qitemId: id,
  tsCreated: new Date(Date.UTC(2026, 9, 11, 0, minute)).toISOString(),
  tsUpdated: new Date(Date.UTC(2026, 9, 11, 0, minute)).toISOString(),
  state,
  body: 'made-up words',
});

/** A `rig` that records its arguments and answers the open read with `openReply`. */
function fakeRig(name: string, openReply: string): string {
  const bin = join(dir, name);

  writeFileSync(
    bin,
    [
      '#!/bin/sh',
      `echo "$*" >> '${calls}'`,
      'case "$*" in',
      `  *--state*) ${openReply} ;;`,
      `  queue*) echo '${JSON.stringify([row('closed', 'done', 9)])}' ;;`,
      '  *) echo 0.8.6 ;;',
      'esac',
    ].join('\n')
  );
  chmodSync(bin, 0o755);

  return bin;
}

const build = (rigBin: string) =>
  buildSnapshot(createSources({ daemonUrl, rigBin, tmuxBin: 'false', viewerBin: 'false' }), {
    machine: { id: 'm2', label: 'M2', hostname: null },
    version: 'test',
    pid: null,
  });

beforeAll(async () => {
  await new Promise<void>((done) => daemon.listen(0, '127.0.0.1', done));
  daemonUrl = `http://127.0.0.1:${(daemon.address() as AddressInfo).port}`;
});
afterAll(() => {
  daemon.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('the queue is read twice: history, and the open rows by themselves', () => {
  it('sends an open row the history read never had, in a snapshot the hub accepts', async () => {
    const snap = await build(
      fakeRig('rig-ok', `echo '${JSON.stringify([row('parked', 'blocked', 1)])}'`)
    );

    expect(snap.queue.map((q) => q.id)).toEqual(['closed', 'parked']);
    expect(snap.queueInfo).toEqual({ closedSince: null, openLeftOut: 0, badRows: 0 });
    expect(MachineSnapshotSchema.safeParse(snap).success).toBe(true);
    expect(readFileSync(calls, 'utf8')).toContain('--state pending,in-progress,blocked');
    expect(readFileSync(calls, 'utf8')).toContain('--limit 5000');
  });

  it('keeps the history and says so when the open read fails', async () => {
    const snap = await build(fakeRig('rig-fails', 'echo nope >&2; exit 1'));

    expect(snap.queue.map((q) => q.id)).toEqual(['closed']);
    expect(snap.queueInfo!.openLeftOut).toBeNull();
    expect(snap.sources.daemon.error).toContain('open requests not read');
  });
});
