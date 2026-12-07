/**
 * C113: values redacted only when a command word sits earlier on the same line (`mysql … -pSECRET`,
 * `curl … -u user:SECRET`). These used to be one regex each with a lookbehind of the form
 * `(?<=\bmysql\b[^\n]*?\s-p)`: for every candidate position V8 scanned back to the line start, so a
 * 100 KB line of ` -p` cost seconds and stalled a collector round. Here the command word is found
 * once per line and the flag scan runs forward from it: one pass, the same matches.
 *
 * Same rule as the lookbehind: the flag's leading whitespace must start on the command's own line
 * (it may be that line's newline); the flag and value then read forward as before.
 */
interface AfterCommandRule {
  /** The command word, global. */
  command: RegExp;
  /**
   * The flag then the value, global; the `value` group is the value. Must start with `\s`, and must
   * not backtrack: a run the engine can split two ways (`[\s=]+` then `[^\s:"']*`) is quadratic on a
   * long line with no colon, the very stall C113 removes. Such runs are taken whole with `(?=(…))\N`.
   */
  flag: RegExp;
}

export const AFTER_COMMAND_RULES: AfterCommandRule[] = [
  // mysql -pPASSWORD (the password glued to -p; a bare -p prompts and holds nothing)
  { command: /\bmysql(?:dump|admin|sh)?\b/g, flag: /\s-p(?<value>[^\s'"]+)/g },
  // curl -u user:password (the user stays). Only on a curl line: `docker run -u 1000:1000` is a uid.
  // Was `\s(?:-[a-zA-Z]*u\s*|--user[\s=]+)["']?[^\s:"']*:`, same matches: the letters after `-` are
  // taken whole and must hold a `u`; spaces or a quote may follow only when the last letter is that
  // `u` (`-u bob:`, `-ku 'bob:`); otherwise the user runs straight on from the letters (`-ubob:`).
  // `--user`'s run of spaces and `=` is taken whole too.
  {
    command: /\bcurl\b/g,
    flag: /\s(?:-(?=[a-zA-Z]*u)(?=([a-zA-Z]*))\1(?:(?<=u)\s*["']?)?|--user(?=([\s=]+))\2["']?)[^\s:"']*:(?![$<])(?<value>[^\s"']+)/g,
  },
];

/** Takes every flag value whose leading whitespace sits in [from, lineEnd]; returns where the last ended. */
function takeValues(
  text: string,
  flag: RegExp,
  range: { from: number; lineEnd: number; spans: [number, number][] }
): number {
  let done = range.from;

  for (let i = range.from; i <= range.lineEnd; i++) {
    flag.lastIndex = i;

    const m = WHITESPACE.test(text[i] ?? '') ? flag.exec(text) : null;

    if (m) {
      done = i + m[0].length;
      range.spans.push([done - m.groups!.value!.length, done]);
      i = done - 1;
    }
  }

  return done;
}

function splice(text: string, spans: [number, number][], mark: string): string {
  let out = '';
  let at = 0;

  for (const [s, e] of spans) {
    out += text.slice(at, s) + mark;
    at = e;
  }

  return out + text.slice(at);
}

const WHITESPACE = /\s/;

/** Each value the rule finds is replaced by `mark` (redact.ts passes REDACTED; this module imports nothing). */
export function redactAfterCommand(text: string, rule: AfterCommandRule, mark: string): string {
  const spans: [number, number][] = [];
  const command = new RegExp(rule.command.source, rule.command.flags);
  // Sticky: tried only at the whitespace on the command's line, never scanning on past it.
  const flag = new RegExp(rule.flag.source, `${rule.flag.flags.replace('g', '')}y`);
  let done = 0; // the end of the last value taken: matches never overlap, as in a global replace

  for (let c = command.exec(text); c; c = command.exec(text)) {
    const nl = text.indexOf('\n', c.index + c[0].length);
    const lineEnd = nl === -1 ? text.length - 1 : nl;

    done = takeValues(text, flag, {
      from: Math.max(c.index + c[0].length, done),
      lineEnd,
      spans,
    });
    // One command word per line counts; the next that matters is on a later line.
    command.lastIndex = nl === -1 ? text.length + 1 : nl + 1;
  }

  return splice(text, spans, mark);
}
