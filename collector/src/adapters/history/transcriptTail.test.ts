import { describe, expect, it, onTestFinished } from 'vitest';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HISTORY_MAX_EVENTS, type SeatHistoryEvent } from '@appydave/shared';
import { HistoryReader, parseTranscript } from '@collector/adapters/history.js';
import { type FileEvents, TranscriptTails } from './transcriptTail.js';

// C106: every temp dir made here is removed, and the last test proves it.
const made: string[] = [];
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), 'appyrig-tail-'));

  made.push(d);
  onTestFinished(() => rmSync(d, { recursive: true, force: true }));

  return d;
};

const SEAT = 'dev-hub@appyrig-build';
const title = JSON.stringify({ type: 'custom-title', customTitle: SEAT });
const at = (i: number) => new Date(Date.UTC(2026, 9, 9) + (i % 7) * 60_000).toISOString(); // ties on purpose
const said = (i: number) =>
  JSON.stringify({
    type: 'assistant',
    timestamp: at(i),
    message: { content: [{ type: 'text', text: `reply ${i}` }] },
  });
const rows = (from: number, n: number) => Array.from({ length: n }, (_, k) => said(from + k));

/** What a push carries: a stable sort by time, the last `cap`, and whether any were dropped. */
const pushed = (events: SeatHistoryEvent[], total: number, cap: number) => {
  const sorted = [...events].sort((a, b) => a.at.localeCompare(b.at));

  return { events: sorted.slice(-cap), truncated: total > cap };
};

const viaTail = (got: FileEvents, cap: number) => pushed(got.events, got.total, cap);
const viaFullRead = (path: string, cap: number) => {
  const all = parseTranscript(readFileSync(path, 'utf8'));

  return pushed(all, all.length, cap);
};

describe('C102: a transcript is read once, then only its new lines, with the same result as a full read', () => {
  // A cap of 5 makes the bounded memory (newestInOrder) drop events in these small files.
  const CAP = 5;

  function setUp() {
    const path = join(tempDir(), 'seat.jsonl');

    writeFileSync(path, `${[title, ...rows(0, 20)].join('\n')}\n`);

    const tails = new TranscriptTails(parseTranscript, CAP);
    const same = async () =>
      expect(viaTail(await tails.read(path), CAP)).toEqual(viaFullRead(path, CAP));

    return { path, tails, same };
  }

  it('a sequence of appends is read incrementally and matches a full re-read each time', async () => {
    const { path, tails, same } = setUp();

    await same();
    for (let r = 0; r < 8; r++) {
      appendFileSync(path, `${rows(100 + r * 3, 3).join('\n')}\n`);
      await same();
    }

    await same(); // unchanged round
    expect(tails.fullReads).toBe(1);
  });

  it('a partial last line is not remembered, and counts once its newline lands', async () => {
    const { path, tails, same } = setUp();
    // Later than every other row, so it is in the last CAP and a lost row would show.
    const late = (text: string) =>
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-10-10T00:00:00.000Z',
        message: { content: [{ type: 'text', text }] },
      });
    const next = late('the partial row');

    await same();
    appendFileSync(path, next.slice(0, 30)); // cut mid-row: not JSON yet
    await same();
    appendFileSync(path, next.slice(30)); // whole row, still no newline: a full read parses it too
    await same();
    appendFileSync(path, `\n${late('after it')}\n`);
    await same();
    expect(tails.fullReads).toBe(1);
  });

  it('a truncated file is read whole again', async () => {
    const { path, tails, same } = setUp();

    await same();
    truncateSync(path, 0);
    writeFileSync(path, `${[title, said(900)].join('\n')}\n`);
    await same();
    expect(tails.fullReads).toBe(2);
  });

  it('a replaced file (another inode) is read whole again, even when it is larger', async () => {
    const { path, tails, same } = setUp();

    await same();

    // The new file starts with the old one's bytes, so only the inode tells it was replaced.
    const fresh = `${path}.new`;

    writeFileSync(fresh, `${readFileSync(path, 'utf8')}${rows(700, 40).join('\n')}\n`);
    renameSync(fresh, path);
    await same();
    expect(tails.fullReads).toBe(2);
  });

  it('a file rewritten in place and grown is read whole again', async () => {
    const { path, tails, same } = setUp();

    await same();
    // Same inode, larger, different bytes before the old offset (a resume or rename rewrite).
    writeFileSync(path, `${[title, ...rows(300, 30)].join('\n')}\n`);
    await same();
    expect(tails.fullReads).toBe(2);
  });

  it('memory follows the listed files: a forgotten file is read whole next time', async () => {
    const { path, tails, same } = setUp();

    await same();
    tails.keepOnly(new Set([path]));
    await same();
    expect(tails.fullReads).toBe(1);
    tails.keepOnly(new Set());
    await same();
    expect(tails.fullReads).toBe(2);
  });
});

describe('C102: HistoryReader sends the same history as a fresh reader (a full read) after appends', () => {
  it('several transcripts of one seat, past the push cap, appended over several rounds', async () => {
    const dir = tempDir();
    const one = join(dir, 'proj', 'one.jsonl');
    const two = join(dir, 'proj', 'two.jsonl');
    const seats = new Set([SEAT]);
    const now = () => new Date('2026-10-10T00:00:00.000Z');

    mkdirSync(join(dir, 'proj'));
    writeFileSync(one, `${[title, ...rows(0, 2000)].join('\n')}\n`);
    writeFileSync(two, `${[title, ...rows(5000, 10)].join('\n')}`); // no final newline

    const reader = new HistoryReader('m2', dir, now);
    const history = async (r: HistoryReader) => (await r.changed(seats))[0]?.history;

    expect(await history(reader)).toEqual(await history(new HistoryReader('m2', dir, now)));
    for (let r = 0; r < 4; r++) {
      appendFileSync(one, `${rows(3000 + r * 50, 50).join('\n')}\n`);
      appendFileSync(two, `\n${rows(6000 + r * 5, 5).join('\n')}`);

      const got = await history(reader);

      expect(got!.truncated).toBe(true);
      expect(got).toEqual(await history(new HistoryReader('m2', dir, now)));
    }
  });

  it('a transcript over 3,000 events (so its kept events are pruned) pushes what a full read gives', async () => {
    const dir = tempDir();
    const one = join(dir, 'proj', 'one.jsonl');
    const seats = new Set([SEAT]);
    const now = () => new Date('2026-10-10T00:00:00.000Z');
    const cap = HISTORY_MAX_EVENTS;

    mkdirSync(join(dir, 'proj'));
    // Over 2 × the cap, so the first read already prunes this file's kept events to the cap.
    writeFileSync(one, `${[title, ...rows(0, 2 * cap + 500)].join('\n')}\n`);

    const reader = new HistoryReader('m2', dir, now);
    const history = async () => (await reader.changed(seats))[0]?.history;
    const check = async () => {
      const got = await history();

      expect(got!.events.length).toBe(cap);
      expect({ events: got!.events, truncated: got!.truncated }).toEqual(viaFullRead(one, cap));
    };

    await check();
    for (let r = 0; r < 3; r++) {
      appendFileSync(one, `${rows(10_000 + r * 700, 700).join('\n')}\n`);
      await check();
    }
  });

  it('a transcript no longer listed is forgotten: listed again, it is read whole', async () => {
    const dir = tempDir();
    const one = join(dir, 'proj', 'one.jsonl');
    const two = join(dir, 'proj', 'two.jsonl');
    const seats = new Set([SEAT]);
    const now = () => new Date('2026-10-10T00:00:00.000Z');

    mkdirSync(join(dir, 'proj'));
    writeFileSync(one, `${[title, ...rows(0, 40)].join('\n')}\n`);
    writeFileSync(two, `${[title, ...rows(100, 10)].join('\n')}\n`);

    const reader = new HistoryReader('m2', dir, now);
    // Its count of whole-file reads is the only outside sign of what the reader remembers.
    const { tails } = reader;
    const history = async () => (await reader.changed(seats))[0]?.history;

    await history();
    expect(tails.fullReads).toBe(2);

    // Not a .jsonl any more, so not listed: its state must go. Same inode and bytes once renamed back,
    // so only a forgotten file is read whole again.
    renameSync(one, `${one}.off`);
    await history();
    expect(tails.fullReads).toBe(2);
    renameSync(`${one}.off`, one);
    expect(await history()).toEqual(
      (await new HistoryReader('m2', dir, now).changed(seats))[0]?.history
    );
    expect(tails.fullReads).toBe(3);
  });
});

describe('C106: this file leaves no temp dir behind', () => {
  it('every appyrig-tail- dir the tests above made is gone', () => {
    expect(made.length).toBeGreaterThan(0);
    expect(made.filter((d) => existsSync(d))).toEqual([]);
  });
});
