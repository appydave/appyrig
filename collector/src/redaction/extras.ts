/**
 * Audit #13 (follow-up to C93): secret forms the redactor (../redact.ts) missed. Key prefixes join its
 * pattern list; the label-keeping rules below run before that list, which would otherwise take a
 * cookie's name or a flag along with the value.
 */
import { SESSION_COOKIE } from '@appydave/shared';

export const REDACTED = '<REDACTED>';

export const MORE_PREFIXES: RegExp[] = [
  // Slack refresh tokens (`xoxe-1-…`, `xoxe.xoxp-1-…`: before xoxp- so the whole run goes) and app tokens
  /\bxoxe[.-][A-Za-z0-9.-]{10,}/g,
  /\bxapp-[A-Za-z0-9-]{10,}/g,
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
// attributes: Path=/, Max-Age=…). The names stay readable; a $VARIABLE stays.
const COOKIE_HEADER = /\b(set-)?(cookie\s*:\s*)([^\r\n"'\\]+)/gi;
const COOKIE_PAIR = /(^|;\s*)([^\s=;]+=)([^;\s]+)/g;
// curl -b / --cookie, only when the value holds a pair: without one it names a cookie file.
const CURL_COOKIE = /(\s(?:-b\s*|--cookie(?:\s+|=))["']?)([^\s"'=]+=[^"'\n]*?)(?=["']?(?:\s|$))/g;
// AppyRig's own session cookie (a permanent hub credential) wherever its name sits by a value: a
// cookie jar row (tab), JSON, document.cookie.
const SESSION_VALUE = new RegExp(
  `(\\b${SESSION_COOKIE}["']?(?:\\s*[=:]\\s*["']?|\\t+))([A-Za-z0-9_-]{8,})`,
  'g'
);
// `sshpass -p <password>`: glued or spaced, quoted or not, other flags may come first.
const SSHPASS = /(\bsshpass\s+(?:-[^p\s]\S*\s+)*-p\s*["']?)([^\s"']+)/g;
// A 32+ char hex value after a flag whose name says key, token or secret (`--license-key 9f86…`).
// Bare hex is not touched here: md5s and ids in prose stay.
const HEX_KEY_FLAG =
  /(?<![\w-])(--(?:[a-z0-9]+[-_])*(?:key|token|secret)(?:\s+|=)["']?)([0-9a-fA-F]{32,})(?![0-9A-Za-z])/gi;

const keepLabel = (m: string, label: string, value: string): string =>
  value.startsWith('$') ? m : `${label}${REDACTED}`;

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
        ? line.replace(
            CURL_COOKIE,
            (_m, flag: string, pairs: string) => flag + redactPairs(pairs, false)
          )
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
    .replace(SSHPASS, keepLabel);
}
