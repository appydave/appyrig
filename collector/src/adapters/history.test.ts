import { describe, expect, it, onTestFinished } from 'vitest';
import { SeatHistorySchema } from '@appydave/shared';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  HistoryReader,
  lastEventMs,
  parseTranscript,
  seatOfFirstLine,
  seatOfHead,
  TITLE_HEAD_LINES,
  toolSummary,
  TranscriptIndex,
} from './history.js';

// C106: a temp dir is removed when the test that made it finishes, pass or fail. `made` keeps every one this
// file created, so the last test can prove none is left (197 appyrig-hist-* dirs, 1 GiB, piled up on the M2).
const made: string[] = [];
const tempDir = (prefix: string) => {
  const d = mkdtempSync(join(tmpdir(), prefix));

  made.push(d);
  onTestFinished(() => rmSync(d, { recursive: true, force: true }));

  return d;
};

const title = (t: string) =>
  JSON.stringify({ type: 'custom-title', customTitle: t, sessionId: 's' });
const line = (o: object) => JSON.stringify(o);

const TRANSCRIPT = [
  title('dev-hub@appyrig-build'),
  line({ type: 'mode', mode: 'x' }),
  line({
    type: 'user',
    timestamp: '2026-10-09T13:50:00.000Z',
    message: { content: '<pasted_content id="a">QA brief: test the hub</pasted_content>' },
  }),
  line({
    type: 'assistant',
    timestamp: '2026-10-09T13:50:05.000Z',
    message: {
      content: [
        { type: 'thinking', thinking: 'secret thoughts' },
        {
          type: 'text',
          text: 'Starting on the hub. key ANTHROPIC_API_KEY=sk-abcdefghijklmnopqrstu',
        },
        { type: 'tool_use', name: 'Bash', input: { command: 'npm test -w server' } },
      ],
    },
  }),
  line({
    type: 'user',
    timestamp: '2026-10-09T13:50:09.000Z',
    message: { content: [{ type: 'tool_result', content: 'lots of output' }] },
  }),
].join('\n');

describe('seat history adapter', () => {
  it('a transcript belongs to a seat only when its first line is an OpenRig seat title', () => {
    expect(seatOfFirstLine(title('dev-hub@appyrig-build'))).toBe('dev-hub@appyrig-build');
    expect(seatOfFirstLine(title('my own session'))).toBeNull();
    expect(seatOfFirstLine(line({ type: 'user' }))).toBeNull();
    expect(seatOfFirstLine('not json')).toBeNull();
  });

  it('keeps prompts, replies and tool calls; drops thinking and tool results; redacts', () => {
    const ev = parseTranscript(TRANSCRIPT);

    expect(ev.map((e) => e.kind)).toEqual(['prompt', 'reply', 'tool']);
    expect(ev[0]!.text).toBe('QA brief: test the hub');
    expect(ev[1]!.text).toContain('<REDACTED>');
    expect(ev[1]!.text).not.toContain('sk-abc');
    expect(ev[2]!.text).toBe('Bash: npm test -w server');
    expect(JSON.stringify(ev)).not.toContain('secret thoughts');
    expect(JSON.stringify(ev)).not.toContain('lots of output');
  });

  it('tool summaries name the tool and what it acted on', () => {
    expect(toolSummary('Read', { file_path: '/a/b.ts' })).toBe('Read: /a/b.ts');
    expect(toolSummary('TodoWrite', { todos: [] })).toBe('TodoWrite');
  });

  it('a malformed block is skipped, not the whole line, and never the whole file', () => {
    const at = (n: number) => `2026-10-09T14:00:0${n}.000Z`;
    const bad = [
      null,
      'text',
      7,
      [],
      { type: 'text', text: 5 },
      { type: 7, text: 'x' },
      { name: 'n' },
    ];
    const ev = parseTranscript(
      [
        line({
          type: 'assistant',
          timestamp: at(1),
          message: {
            content: [
              { type: 'text', text: 'first' },
              ...bad,
              { type: 'text', text: 'second' },
              { type: 'tool_use', name: 'Bash', input: { command: 'ls' } },
            ],
          },
        }),
        line({
          type: 'user',
          timestamp: at(2),
          message: {
            content: [{ type: 'text', text: 'one' }, ...bad, { type: 'text', text: 'two' }],
          },
        }),
      ].join('\n')
    );

    expect(ev.map((e) => `${e.kind}:${e.text}`)).toEqual([
      'reply:first',
      'reply:second',
      'tool:Bash: ls',
      'prompt:one',
      'prompt:two',
    ]);
  });

  it('a row with an odd field keeps its good fields; a row that is not an object is skipped', () => {
    const ok = {
      type: 'user',
      timestamp: '2026-10-09T14:00:00.000Z',
      message: { content: 'hello' },
    };
    const lines = [
      line({ ...ok, timestamp: 2026 }),
      line({ ...ok, timestamp: 'yesterday' }),
      line({ ...ok, message: 'hello' }),
      line({ ...ok, message: { content: { nope: 1 } } }),
      line({ ...ok, type: 5 }),
      '"timestamp"',
      '[{"timestamp":"2026-10-09T14:00:00.000Z"}]',
      line({ ...ok, extra: { anything: [1, 2] } }),
    ];

    expect(parseTranscript(lines.join('\n')).map((e) => e.text)).toEqual(['hello']);
  });

  it('a seat title must be a title row with a string seat name', () => {
    expect(seatOfFirstLine('null')).toBeNull();
    expect(seatOfFirstLine('[]')).toBeNull();
    expect(seatOfFirstLine(line({ type: 'custom-title', customTitle: 7 }))).toBeNull();
    expect(seatOfFirstLine(line({ type: 'custom-title' }))).toBeNull();
    expect(seatOfFirstLine(line({ type: 'custom-title', customTitle: ['a@b'] }))).toBeNull();
    expect(seatOfFirstLine(line({ type: 'title', customTitle: 'a@b' }))).toBeNull();
  });

  it('a tool summary takes the first non-empty string field, whatever else the input holds', () => {
    expect(toolSummary('Bash', { command: 'ls', file_path: '/a' })).toBe('Bash: ls');
    expect(toolSummary('Read', { command: '', file_path: 7, path: '/p', url: 'u' })).toBe(
      'Read: /p'
    );
    expect(toolSummary('Grep', { query: 'q', pattern: 'p' })).toBe('Grep: p');
    expect(toolSummary('Task', { description: 'd', prompt: 'x' })).toBe('Task: d');
    expect(toolSummary('Agent', { prompt: 'x' })).toBe('Agent: x');
    expect(toolSummary('Fetch', { url: 'https://x' })).toBe('Fetch: https://x');
    expect(toolSummary('Q', { query: 'z' })).toBe('Q: z');

    for (const input of [undefined, null, 'ls', 7, [], { command: 5 }]) {
      expect(toolSummary('T', input)).toBe('T');
    }
  });

  it('reads only known seats, and resends a seat only after its transcript changes', async () => {
    const dir = tempDir('appyrig-hist-');

    mkdirSync(join(dir, 'proj'));
    writeFileSync(join(dir, 'proj', 'a.jsonl'), TRANSCRIPT);
    writeFileSync(join(dir, 'proj', 'mine.jsonl'), `${title('my own session')}\n`);

    const reader = new HistoryReader('m2', dir, () => new Date('2026-10-10T00:00:00.000Z'));

    expect(await reader.changed(new Set())).toEqual([]);

    const first = await reader.changed(new Set(['dev-hub@appyrig-build']));

    expect(first.map((p) => p.history.seat)).toEqual(['dev-hub@appyrig-build']);
    expect(first[0]!.history.events).toHaveLength(3);
    // audit #14: what the hub's strict ingest schema takes (collectorIngest.ts, FLEET_EVENTS.HISTORY).
    expect(SeatHistorySchema.safeParse(first[0]!.history).error).toBeUndefined();
    first[0]!.markSent();
    expect(await reader.changed(new Set(['dev-hub@appyrig-build']))).toEqual([]);

    writeFileSync(
      join(dir, 'proj', 'a.jsonl'),
      `${TRANSCRIPT}\n${line({ type: 'assistant', timestamp: '2026-10-09T14:00:00.000Z', message: { content: [{ type: 'text', text: 'done' }] } })}`
    );

    const again = await reader.changed(new Set(['dev-hub@appyrig-build']));

    expect(again[0]!.history.events.at(-1)!.text).toBe('done');
  });
});

describe('an unreadable transcript never publishes part of a history', () => {
  const SEAT = 'dev-hub@appyrig-build';
  const said = (at: string, text: string) =>
    line({ type: 'assistant', timestamp: at, message: { content: [{ type: 'text', text }] } });
  const transcript = (text: string, at: string) => `${title(SEAT)}\n${said(at, text)}`;

  function twoTranscripts() {
    const dir = tempDir('appyrig-hist-');
    const one = join(dir, 'proj', 'one.jsonl');
    const two = join(dir, 'proj', 'two.jsonl');

    mkdirSync(join(dir, 'proj'));
    writeFileSync(one, transcript('from one', '2026-10-09T13:00:00.000Z'));
    writeFileSync(two, transcript('from two', '2026-10-09T14:00:00.000Z'));

    return { reader: new HistoryReader('m2', dir), one, two, seats: new Set([SEAT]) };
  }

  const textsOf = (p: { history: { events: { text: string }[] } }) =>
    p.history.events.map((e) => e.text);

  it('holds the push, and sends the whole history once the file reads again', async () => {
    const { reader, one, two, seats } = twoTranscripts();
    const [first] = await reader.changed(seats);

    first!.markSent();
    appendFileSync(one, `\n${said('2026-10-09T15:00:00.000Z', 'one more')}`);
    chmodSync(two, 0o000);

    expect(await reader.changed(seats)).toEqual([]);

    chmodSync(two, 0o644);

    const [retried] = await reader.changed(seats);

    expect(textsOf(retried!)).toEqual(['from one', 'from two', 'one more']);
    expect(retried!.history.truncated).toBe(false);
  });

  it('holds the push when the unreadable file has also grown since the last scan', async () => {
    const { reader, one, two, seats } = twoTranscripts();
    const [first] = await reader.changed(seats);

    first!.markSent();
    appendFileSync(one, `\n${said('2026-10-09T15:00:00.000Z', 'one more')}`);
    appendFileSync(two, `\n${said('2026-10-09T16:00:00.000Z', 'two more')}`);
    chmodSync(two, 0o000);

    expect(await reader.changed(seats)).toEqual([]);

    chmodSync(two, 0o644);

    const [retried] = await reader.changed(seats);

    expect(textsOf(retried!)).toEqual(['from one', 'from two', 'one more', 'two more']);
  });

  it('a transcript too big to spread into one call is read, not treated as unreadable', async () => {
    const { reader, one, seats } = twoTranscripts();
    const events = Array.from({ length: 200_000 }, () =>
      said('2026-10-09T15:00:00.000Z', 'x')
    ).join('\n');

    appendFileSync(one, `\n${events}`);

    const [pushed] = await reader.changed(seats);

    expect(pushed!.history.truncated).toBe(true);
    // C68: the work is fixed by what this pins: V8 refuses a spread of 125,000+ (Node 24), so 200,000
    // lines must be parsed, ~1.3 s alone and over 10 s with the suites run 3 at once. CPU only, no
    // real-time wait, so it gets the time that work needs. See PR #181 / backlog C68.
    // C102 made later rounds read only appended lines; this is a first read, so its cost (and timeout) stay.
  }, 60_000);
});

describe('seat title beyond line 1 (QA D2: M4 ylo-lead / ylo-copy)', () => {
  const lastPrompt = line({ type: 'last-prompt', leafUuid: 'x', sessionId: 's' });

  it('finds the title after a last-prompt row', () => {
    expect(seatOfHead(`${lastPrompt}\n${title('ylo-lead@ylo-thumbs')}\n`, true)).toBe(
      'ylo-lead@ylo-thumbs'
    );
  });

  it('only within the first lines, and never from a cut-off last line', () => {
    const filler = Array.from({ length: TITLE_HEAD_LINES }, () => lastPrompt).join('\n');

    expect(seatOfHead(`${filler}\n${title('late@x')}\n`, true)).toBeNull();
    expect(seatOfHead(`${lastPrompt}\n${title('cut@x')}`, false)).toBeNull();
    // a person's own session titled without @ is never a seat
    expect(seatOfHead(`${title('my notes')}\n`, true)).toBeNull();
  });

  it('the index matches a last-prompt-first transcript, and an untitled file once its title lands', async () => {
    const dir = tempDir('appyrig-ti-');

    mkdirSync(join(dir, '-p'));
    writeFileSync(join(dir, '-p', 'a.jsonl'), `${lastPrompt}\n${title('ylo-copy@ylo-thumbs')}\n`);

    const late = join(dir, '-p', 'b.jsonl');

    writeFileSync(late, `${lastPrompt}\n`);

    const index = new TranscriptIndex(dir);
    const seats = new Set(['ylo-copy@ylo-thumbs', 'ylo-lead@ylo-thumbs']);
    let found = await index.scan(seats);

    expect([...found.keys()]).toEqual(['ylo-copy@ylo-thumbs']);
    appendFileSync(late, `${title('ylo-lead@ylo-thumbs')}\n`);
    found = await index.scan(seats);
    expect([...found.keys()].sort()).toEqual(['ylo-copy@ylo-thumbs', 'ylo-lead@ylo-thumbs']);
  });
});

describe('F3 (truth #6): agent activity is the newest transcript event, not the file mtime', () => {
  it('reads the newest event timestamp; rows without one (a rename) do not move it', () => {
    const renamed = `${TRANSCRIPT}\n${title('dev-hub@appyrig-build')}`;

    expect(lastEventMs(renamed)).toBe(Date.parse('2026-10-09T13:50:09.000Z'));
    expect(lastEventMs(title('x@y'))).toBeNull();
  });

  it("a seat's agent activity follows new events; a transcript rewritten without one keeps it", async () => {
    const dir = tempDir('appyrig-act-');

    mkdirSync(join(dir, 'proj'));

    const file = join(dir, 'proj', 'a.jsonl');

    writeFileSync(file, TRANSCRIPT);

    const reader = new HistoryReader('m2', dir);
    const seats = new Set(['dev-hub@appyrig-build', 'dev-qa@appyrig-build']);

    expect(reader.agentActivity()).toBeNull(); // before the first scan
    await reader.changed(new Set()); // a scan before any seat is known (QA F3 MEDIUM)
    expect(reader.agentActivity()).toBeNull();
    await reader.changed(seats);
    expect(reader.agentActivity()!.get('dev-hub@appyrig-build')).toBe(
      Date.parse('2026-10-09T13:50:09.000Z')
    );
    expect(reader.agentActivity()!.has('dev-qa@appyrig-build')).toBe(false); // no transcript
    appendFileSync(file, `\n${title('dev-hub@appyrig-build')}`); // a rename: mtime moves
    await reader.changed(seats);
    expect(reader.agentActivity()!.get('dev-hub@appyrig-build')).toBe(
      Date.parse('2026-10-09T13:50:09.000Z')
    );
    appendFileSync(
      file,
      `\n${line({ type: 'assistant', timestamp: '2026-10-12T08:00:00.000Z', message: { content: [] } })}`
    );
    await reader.changed(seats);
    expect(reader.agentActivity()!.get('dev-hub@appyrig-build')).toBe(
      Date.parse('2026-10-12T08:00:00.000Z')
    );
  });
});

// Runs last in this file (tests in a file run in order), after every other test has finished.
describe('C106: this file leaves no temp dir behind', () => {
  it('every appyrig-hist-/-ti-/-act- dir the tests above made is gone', () => {
    expect(made.length).toBeGreaterThanOrEqual(6);
    expect(made.filter((d) => existsSync(d))).toEqual([]);
  });
});
