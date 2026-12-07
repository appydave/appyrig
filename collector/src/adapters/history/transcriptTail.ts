import type { Stats } from 'node:fs';
import { type FileHandle, open } from 'node:fs/promises';
import type { SeatHistoryEvent } from '@appydave/shared';

/**
 * C102 · the collector read every changed seat transcript whole each round: ~1.5 s of CPU for a
 * 200,000-line file to take in ten new lines. This reads a transcript once, then only what was appended.
 */

const byTime = (a: SeatHistoryEvent, b: SeatHistoryEvent) => a.at.localeCompare(b.at);

/**
 * C102: the `n` events that would be last after a stable sort by time, kept in their original order.
 * An event dropped here can never be in a seat's last `n`: at least `n` events of its
 * own file already sort after it, and appending more only adds to them.
 */
export function newestInOrder(events: SeatHistoryEvent[], n: number): SeatHistoryEvent[] {
  if (events.length <= n) {
    return events;
  }

  const order = events.map((_, i) => i).sort((i, j) => byTime(events[i]!, events[j]!) || i - j);
  const keep = new Set(order.slice(-n));

  return events.filter((_, i) => keep.has(i));
}

/** Bytes compared at the head and just before the read offset, to notice a file rewritten in place. */
const FINGERPRINT_BYTES = 1024;

/** C102: what is remembered of one transcript between rounds. */
interface TailState {
  dev: number;
  ino: number;
  /** Bytes read so far: up to and including the last newline. Past it is a partial line. */
  offset: number;
  head: Buffer;
  /** The FINGERPRINT_BYTES (or fewer) bytes ending at `offset`. */
  before: Buffer;
  /** Events of the complete lines, bounded by newestInOrder. */
  kept: SeatHistoryEvent[];
  /** How many events the complete lines held in all. */
  total: number;
}

/** A transcript's events as a full read would give them, minus older ones no push can carry (C102). */
export interface FileEvents {
  /** In file order; may leave out events that cannot be in the last HISTORY_MAX_EVENTS. */
  events: SeatHistoryEvent[];
  /** How many events a full read of the file holds. */
  total: number;
}

async function readAt(fh: FileHandle, from: number, to: number): Promise<Buffer> {
  const buf = Buffer.alloc(Math.max(0, to - from));
  let got = 0;

  while (got < buf.length) {
    const { bytesRead } = await fh.read(buf, got, buf.length - got, from + got);

    if (bytesRead === 0) {
      break;
    }

    got += bytesRead;
  }

  return buf.subarray(0, got);
}

/**
 * C102: reads each transcript once, then only the lines appended since. Per file it remembers the
 * byte offset after the last complete line, the file's inode, its first bytes and the bytes before
 * that offset. It reads the whole file again when the file shrank, was replaced (another inode) or
 * was rewritten in place (those bytes differ). A partial last line is never remembered: it is
 * parsed again each round until its newline lands, exactly as a full read would see it.
 */
export class TranscriptTails {
  private readonly state = new Map<string, TailState>();

  /** `parse` turns complete JSONL lines into events; `cap` is how many events a push can carry. */
  constructor(
    private readonly parse: (text: string) => SeatHistoryEvent[],
    private readonly cap: number
  ) {}

  /** Full reads done (first sight, or a fallback): for tests. */
  fullReads = 0;

  async read(path: string): Promise<FileEvents> {
    const fh = await open(path, 'r');

    try {
      const st = await fh.stat();
      const known = this.state.get(path);
      const chunk = (await appended(fh, st, known)) ?? (await this.whole(fh, st));
      const next = this.remember(st, chunk, known);

      this.state.set(path, next);

      // A partial last line is parsed every round until its newline lands, and never remembered.
      const tail = this.parse(chunk.buf.toString('utf8', next.offset - chunk.from));

      return { events: next.kept.concat(tail), total: next.total + tail.length };
    } finally {
      await fh.close();
    }
  }

  /** Forget every file not in `paths`, so memory follows the transcripts still listed. */
  keepOnly(paths: Set<string>): void {
    for (const p of this.state.keys()) {
      if (!paths.has(p)) {
        this.state.delete(p);
      }
    }
  }

  /** Parses the chunk's complete lines into the state kept for the next round. */
  private remember(st: Stats, chunk: Chunk, known: TailState | undefined): TailState {
    const end = chunk.buf.lastIndexOf(0x0a) + 1;
    const added = this.parse(chunk.buf.toString('utf8', 0, end));
    const kept = chunk.kept.concat(added);

    return {
      dev: st.dev,
      ino: st.ino,
      offset: chunk.from + end,
      head: chunk.from === 0 ? Buffer.from(chunk.buf.subarray(0, FINGERPRINT_BYTES)) : known!.head,
      before: bytesBefore(chunk, end, known),
      // Pruned at twice the cap, so the sort runs once per HISTORY_MAX_EVENTS new events, not every round.
      kept: kept.length > 2 * this.cap ? newestInOrder(kept, this.cap) : kept,
      total: chunk.total + added.length,
    };
  }

  private async whole(fh: FileHandle, st: Stats): Promise<Chunk> {
    this.fullReads++;

    return { from: 0, buf: await readAt(fh, 0, st.size), kept: [], total: 0 };
  }
}

/** Bytes read from `from` to the end of the file, and what was remembered of the bytes before. */
interface Chunk {
  from: number;
  buf: Buffer;
  kept: SeatHistoryEvent[];
  total: number;
}

const sameFile = (known: TailState, st: Stats) =>
  known.dev === st.dev && known.ino === st.ino && st.size >= known.offset;

/** The bytes appended since `known`, or null when the file must be read whole. */
async function appended(
  fh: FileHandle,
  st: Stats,
  known: TailState | undefined
): Promise<Chunk | null> {
  if (!known || !sameFile(known, st)) {
    return null; // first sight, replaced, or shrank
  }

  const head = await readAt(fh, 0, known.head.length);
  const buf = await readAt(fh, known.offset - known.before.length, st.size);
  const intact =
    head.equals(known.head) && buf.subarray(0, known.before.length).equals(known.before);

  // Rewritten in place: the bytes already read are not what they were.
  return intact
    ? {
        from: known.offset,
        buf: buf.subarray(known.before.length),
        kept: known.kept,
        total: known.total,
      }
    : null;
}

/** The FINGERPRINT_BYTES ending at `end` of the chunk, reaching back into what was read before. */
function bytesBefore(chunk: Chunk, end: number, known: TailState | undefined): Buffer {
  const own = chunk.buf.subarray(0, end);

  if (end >= FINGERPRINT_BYTES || chunk.from === 0 || !known) {
    return Buffer.from(own.subarray(-FINGERPRINT_BYTES));
  }

  return Buffer.from(Buffer.concat([known.before, own]).subarray(-FINGERPRINT_BYTES));
}
