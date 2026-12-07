/**
 * C102 benchmark: CPU of one HistoryReader round after a transcript grows by ten lines, at 20k and
 * 200k lines. Generated fixtures only, never a real transcript. Run from collector/:
 *   npx tsx scripts/bench/history-tail.ts
 */
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HistoryReader } from '@collector/adapters/history.js';

const SEAT = 'dev-bench@appyrig-bench';
const at = (i: number) => new Date(Date.UTC(2026, 9, 9) + i * 1000).toISOString();
const say = (text: string) => ({ type: 'text', text });

/** A rough mix of what a seat transcript holds: prompts, replies with tool calls, tool results. */
const SHAPES = [
  (i: number) => ({ type: 'user', message: { content: `prompt ${i}: please check the build` } }),
  (i: number) => ({
    type: 'assistant',
    message: {
      content: [
        say(`Looking at step ${i}. The tests pass on this branch.`),
        { type: 'tool_use', name: 'Bash', input: { command: `npm test -- case-${i}` } },
      ],
    },
  }),
  () => ({
    type: 'user',
    message: { content: [{ type: 'tool_result', content: 'ok '.repeat(40) }] },
  }),
  (i: number) => ({
    type: 'assistant',
    message: { content: [{ type: 'thinking' }, say(`Done ${i}.`)] },
  }),
];

const row = (i: number) => JSON.stringify({ ...SHAPES[i % 4]!(i), timestamp: at(i) });
const rows = (from: number, n: number) => Array.from({ length: n }, (_, k) => row(from + k));

async function cpuMs(fn: () => Promise<unknown>): Promise<number> {
  const c0 = process.cpuUsage();

  await fn();

  const c = process.cpuUsage(c0);

  return (c.user + c.system) / 1000;
}

async function bench(lines: number) {
  const dir = mkdtempSync(join(tmpdir(), 'appyrig-bench-'));

  try {
    const file = join(dir, 'proj', 'seat.jsonl');
    const reader = new HistoryReader('bench', dir);
    const round = () =>
      cpuMs(async () => (await reader.changed(new Set([SEAT]))).forEach((p) => p.markSent()));

    mkdirSync(join(dir, 'proj'));
    writeFileSync(
      file,
      `${[JSON.stringify({ type: 'custom-title', customTitle: SEAT }), ...rows(0, lines)].join('\n')}\n`
    );

    const first = await round();
    const rounds: number[] = [];

    for (let r = 0; r < 5; r++) {
      appendFileSync(file, `${rows(lines + r * 10, 10).join('\n')}\n`);
      rounds.push(await round());
    }

    rounds.sort((a, b) => a - b);
    console.log(
      `${lines.toLocaleString('en')} lines: first read ${first.toFixed(0)} ms CPU, ` +
        `a round after +10 lines (median of 5) ${rounds[2]!.toFixed(1)} ms CPU`
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

await bench(20_000);
await bench(200_000);
