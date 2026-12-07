/**
 * Audit #13 (follow-up to C93): secret forms the redactor (../redact.ts) missed. Key prefixes join its
 * pattern list; the label-keeping rules below run before that list, which would otherwise take a
 * cookie's name or a flag along with the value.
 */
import { SESSION_COOKIE } from '@appydave/shared';

export const REDACTED = '<REDACTED>';

export const MORE_PREFIXES: RegExp[] = [
  // Slack refresh tokens (`xoxe-1-…`, `xoxe.xoxp-1-…`: before xoxp- so the whole run goes) and app
  // tokens (`xapp-1-…`). The digit after the prefix keeps kebab-case names (`xapp-react-native`) out.
  /\bxoxe(?:\.xox[a-z])?-\d-[A-Za-z0-9-]{10,}/g,
  /\bxapp-\d-[A-Za-z0-9-]{10,}/g,
  // GitLab personal, deploy, runner and pipeline-trigger tokens
  /\bgl(?:pat|dt|rt|ptt)-[A-Za-z0-9_-]{20,}/g,
  // Hugging Face, SendGrid, Google OAuth access tokens
  /\bhf_[A-Za-z0-9]{30,}/g,
  /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g,
  /\bya29\.[A-Za-z0-9_-]{20,}/g,
  // Shopify, DigitalOcean, PyPI
  /\bshp(?:at|ss|ca|pa)_[a-fA-F0-9]{32}\b/g,
  /\bdo[por]_v1_[a-f0-9]{64}\b/g,
  /\bpypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{20,}/g,
];

// A Cookie header's every name=value pair goes; a Set-Cookie header's first pair only (the rest are
// attributes: Path=/, Max-Age=…). The names stay readable; a $VARIABLE stays. The header name may be
// a quoted JSON or dict key (`{"Cookie": "sid=…"}`, `{'Set-Cookie': '…'}`).
const COOKIE_HEADER = /\b(set-)?(cookie["']?\s*:\s*["']?)([^\r\n"'\\]+)/gi;
const COOKIE_PAIR = /(^|;\s*)([^\s=;]+=)([^;\s]+)/g;
// curl -b / --cookie, only when the value holds a pair: without one it names a cookie file. A quoted
// value runs to its closing quote (`-b "a=1; sid=…"` holds two pairs), an unquoted one to a space.
// Each quoted run is one greedy class with no overlap, so an unclosed quote costs one pass, not n².
const CURL_COOKIE = /(\s(?:-b\s*|--cookie(?:\s+|=)))(?:"([^"\n]*)|'([^'\n]*)|([^\s"']+))/g;
const HOLDS_PAIR = /^[^\s=;]+=/;
// AppyRig's own session cookie (a permanent hub credential) wherever its name sits by a value: a
// cookie jar row (tab), JSON, document.cookie.
const SESSION_VALUE = new RegExp(
  `(\\b${SESSION_COOKIE}["']?(?:\\s*[=:]\\s*["']?|\\t+))([A-Za-z0-9_-]{8,})`,
  'g'
);
// `sshpass -p <password>`: glued or spaced, quoted or not (a quoted one runs to its closing quote,
// spaces and all), other flags may come first, with or without an argument (`-P prompt`). A flag
// starts with '-' and an argument cannot, so the flag loop has one way to match.
const SSHPASS =
  /(\bsshpass\s+(?:-[^p\s]\S*\s+(?:[^-\s]\S*\s+)?)*-p\s*)(?:"([^"\n]*)|'([^'\n]*)|([^\s"']+))/g;
// A 32+ char hex value after a flag whose name says key, token or secret (`--license-key 9f86…`).
// Bare hex is not touched here: md5s and ids in prose stay.
const HEX_KEY_FLAG =
  /(?<![\w-])(--(?:[a-z0-9]+[-_])*(?:key|token|secret)(?:\s+|=)["']?)([0-9a-fA-F]{32,})(?![0-9A-Za-z])/gi;

const keepLabel = (m: string, label: string, value: string): string =>
  value.startsWith('$') ? m : `${label}${REDACTED}`;

// The value of a `(label)(?:"dq|'sq|bare)` match: the quote stays, the closing one (if any) follows
// the match untouched. Takes the three groups; returns [opening quote, value].
const quoted = ([dq, sq, bare]: (string | undefined)[]): [string, string] =>
  dq !== undefined ? ['"', dq] : sq !== undefined ? ["'", sq] : ['', bare!];

function redactPairs(pairs: string, firstOnly: boolean): string {
  let n = 0;

  return pairs.replace(COOKIE_PAIR, (m: string, ...g: string[]) =>
    (firstOnly && n++ > 0) || g[2]!.startsWith('$') ? m : `${g[0]}${g[1]}${REDACTED}`
  );
}

// `git checkout -b x` is not a cookie: -b counts only on a curl line.
const redactCurlCookies = (text: string): string =>
  text
    .split('\n')
    .map((line) =>
      /\bcurl\b/.test(line)
        ? line.replace(CURL_COOKIE, (m: string, flag: string, ...g: (string | undefined)[]) => {
            const [q, pairs] = quoted(g);

            return HOLDS_PAIR.test(pairs) ? flag + q + redactPairs(pairs, false) : m;
          })
        : line
    )
    .join('\n');

export function redactLabelled(input: string): string {
  const out = input.replace(COOKIE_HEADER, (_m: string, ...g: (string | undefined)[]) => {
    const set = g[0] ?? '';

    return `${set}${g[1]}${redactPairs(g[2]!, set !== '')}`;
  });

  return redactCurlCookies(out)
    .replace(SESSION_VALUE, `$1${REDACTED}`)
    .replace(HEX_KEY_FLAG, `$1${REDACTED}`)
    .replace(SSHPASS, (m: string, label: string, ...g: (string | undefined)[]) => {
      const [q, pw] = quoted(g);

      return pw === '' ? m : keepLabel(m, label + q, pw);
    });
}
