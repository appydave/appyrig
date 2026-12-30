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

const closed = `echo '${JSON.stringify([row('closed', 'done', 9)])}'`;
const CUT_LINE = 'this page stops at --limit 5000 and more rows match';

/** A `rig` that records its arguments and answers each read with the given shell. */
function fakeRig(name: string, openReply: string, closedReply = closed): string {
  const bin = join(dir, name);

  writeFileSync(
    bin,
    [
      '#!/bin/sh',
      `echo "$*" >> '${calls}'`,
      'case "$*" in',
      `  *--updated-since*) ${closedReply} ;;`,
      `  *--state*) ${openReply} ;;`,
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
    expect(snap.queueInfo).toMatchObject({ openLeftOut: 0, badRows: 0 });
    expect(snap.queueInfo!.readCut).toBeUndefined();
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

  it('keeps an open row from the history read when the open read fails', async () => {
    const history = `echo '${JSON.stringify([row('parked', 'blocked', 1), row('closed', 'done', 9)])}'`;
    const snap = await build(fakeRig('rig-fails-open', 'exit 1', history));

    expect(snap.queue.map((q) => q.id).sort()).toEqual(['closed', 'parked']);
    expect(snap.queueInfo!.openLeftOut).toBeNull();
  });

  it('keeps an old row that was open in the history read and gone from the open read', async () => {
    const newer = Array.from({ length: 500 }, (_, i) => ({
      ...row(`done-${i}`, 'done', 9),
      tsUpdated: new Date(Date.now() - i * 1000).toISOString(),
    }));
    const file = join(dir, 'history.json');

    writeFileSync(file, JSON.stringify([...newer, row('just-closed', 'in-progress', 1)]));

    const snap = await build(fakeRig('rig-closed-between', "echo '[]'", `cat '${file}'`));

    expect(snap.queue.map((q) => q.id)).toContain('just-closed');
    expect(snap.queue).toHaveLength(501);
  });

  const daysBack = (iso: string) => Math.round((Date.now() - Date.parse(iso)) / 86_400_000);

  it('asks for rows of every state updated lately, and claims no history before that', async () => {
    writeFileSync(calls, '');

    const snap = await build(fakeRig('rig-wide', "echo '[]'"));
    const asked = readFileSync(calls, 'utf8');

    expect(asked.split('\n').find((l) => l.includes('--updated-since'))).not.toContain('--state');
    expect(daysBack(snap.queueInfo!.closedSince!)).toBe(30);
    expect(MachineSnapshotSchema.safeParse(snap).success).toBe(true);
  });

  it('narrows the window when OpenRig says the page was cut', async () => {
    const onlyOnce = join(dir, 'cut-once');
    const cutOnce = `test -f '${onlyOnce}' || { touch '${onlyOnce}'; echo '${CUT_LINE}' >&2; }; ${closed}`;

    writeFileSync(calls, '');

    const snap = await build(fakeRig('rig-narrow', "echo '[]'", cutOnce));
    const reads = readFileSync(calls, 'utf8')
      .split('\n')
      .filter((l) => l.includes('--updated-since'));

    expect(reads).toHaveLength(2);
    expect(daysBack(snap.queueInfo!.closedSince!)).toBe(7);
    expect(snap.queueInfo!.readCut).toBeUndefined();
  });

  it('says a read is still cut, and claims history only from what it reached', async () => {
    const recent = new Date(Date.now() - 3_600_000).toISOString();
    const later = new Date(Date.now() - 60_000).toISOString();
    // the page is newest created first: history is whole only from the oldest creation it reached
    const rows = [
      { ...row('newer', 'done', 8), tsCreated: later, tsUpdated: later },
      { ...row('closed', 'done', 9), tsCreated: recent, tsUpdated: recent },
    ];
    const cut = `echo '${CUT_LINE}' >&2; echo '${JSON.stringify(rows)}'`;
    const snap = await build(fakeRig('rig-cut', "echo '[]'", cut));

    expect(snap.queueInfo).toMatchObject({ readCut: true, closedSince: recent });
    expect(MachineSnapshotSchema.safeParse(snap).success).toBe(true);
  });
});
