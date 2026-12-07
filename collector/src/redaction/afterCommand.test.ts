import { describe, it, expect } from 'vitest';
import { REDACTED, redactString } from '@collector/redact.js';
import { AFTER_COMMAND_RULES, redactAfterCommand } from '@collector/redaction/afterCommand.js';

// The lookbehind rules these replace (C113), kept here as the oracle: same input, same output.
const OLD = [
  /(?<=\bmysql(?:dump|admin|sh)?\b[^\n]*?\s-p)[^\s'"]+/g,
  /(?<=\bcurl\b[^\n]*?\s(?:-[a-zA-Z]*u\s*|--user[\s=]+)["']?[^\s:"']*:)(?![$<])[^\s"']+/g,
];

// A seeded generator, so a failure replays.
function rng(seed: number): () => number {
  let s = seed;

  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;

    return s / 2147483648;
  };
}

// Pieces per rule (mysql, curl), dense enough that thousands of the lines get redacted.
const PIECES = [
  [
    'mysql',
    'mysqldump',
    'mysqlx',
    'xmysql',
    ' ',
    '  ',
    '\n',
    '\t',
    '-p',
    ' -p',
    'a',
    'b1',
    '"',
    "'",
    '.',
  ],
  [
    'curl',
    ' ',
    '\n',
    '\t',
    '-u',
    ' -u ',
    '-su',
    ' --user',
    '=',
    ':',
    'a',
    'b1',
    '$X',
    '<',
    '"',
    "'",
    'x:y',
    // the letters after `-` and the `u` among them (the quadratic shapes the review found)
    'u',
    ' -',
    '-ku',
  ],
];

describe('C113: mysql -p and curl -u in one forward pass', () => {
  it('matches the old lookbehind rules on 30,000 generated lines', () => {
    const next = rng(113);
    const hits = [0, 0];

    for (let n = 0; n < 30000; n++) {
      AFTER_COMMAND_RULES.forEach((rule, r) => {
        const pieces = PIECES[r]!;
        let text = next() < 0.5 ? pieces[0]! : ''; // half start with the command word
        const len = 1 + Math.floor(next() * 20);

        for (let k = 0; k < len; k++) {
          text += pieces[Math.floor(next() * pieces.length)];
        }

        const want = text.replace(OLD[r]!, REDACTED);

        expect(redactAfterCommand(text, rule, REDACTED), JSON.stringify(text)).toBe(want);
        hits[r]! += want === text ? 0 : 1;
      });
    }

    // The check means something only if many lines held a value to take.
    expect(Math.min(...hits)).toBeGreaterThan(1000);
  });

  it.each([
    ['mysql -u root -pS3cret db', `mysql -u root -p${REDACTED} db`],
    ['mysql -pA -pB', `mysql -p${REDACTED} -p${REDACTED}`],
    ['mysql x\n-pS3cret', `mysql x\n-p${REDACTED}`],
    ['echo -pS3cret\nmysql -pT0p', `echo -pS3cret\nmysql -p${REDACTED}`],
    ['curl -u bob:S3cret http://h', `curl -u bob:${REDACTED} http://h`],
    ['curl --user=bob:S3cret http://h', `curl --user=bob:${REDACTED} http://h`],
    ['curl -u bob:$PW http://h', 'curl -u bob:$PW http://h'],
    ['docker run -u 1000:1000 img', 'docker run -u 1000:1000 img'],
  ])('%j', (input, expected) => {
    expect(redactString(input)).toBe(expected);
  });

  // ~16 s on the M2 with the lookbehinds. 50 ms is generous: the pass takes ~1-5 ms.
  it.each([
    ['` -p` x 33k, no mysql', ' -p'.repeat(33_000)],
    ['mysql then ` -p` x 33k', `mysql${' -p'.repeat(33_000)}`],
    ['` -u:` x 25k, no curl', ' -u:'.repeat(25_000)],
    ['curl then ` -u a` x 25k', `curl${' -u a'.repeat(25_000)}`],
    ['mysql on every line', 'mysql x\n'.repeat(12_500)],
    // The first forward rule backtracked on these: ~8 s each at 100 KB (review of #201).
    ['curl --user then 100 KB of `=`', `curl --user${'='.repeat(100_000)}`],
    ['curl - then 100 KB of `u`', `curl -${'u'.repeat(100_000)}`],
  ])('a 100 KB adversarial line (%s) takes well under 50 ms', (_name, line) => {
    const start = performance.now();

    redactString(line);
    expect(performance.now() - start).toBeLessThan(50);
  });
});
