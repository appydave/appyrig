import { describe, it, expect } from 'vitest';
import { REDACTED, redactString } from '@collector/redact.js';

describe('audit #13: cookies, more key prefixes, sshpass, hex keys', () => {
  // Made-up values only, split so no real-looking secret sits in the source as one literal.
  const SESSION = 'q7Xv2LmP9' + 'rT4wZ8kN3bC6dF1gH5jK0sA2eU7yI';
  const HEX32 = '9f86d081884c7d65' + '9a2feaa0c55ad015';

  it.each([
    ['Cookie header', `Cookie: appyrig_session=${SESSION}`, SESSION],
    ['Cookie header, every pair', `Cookie: theme=light; sid=Ab3dEf5hIj7lMn9p`, 'Ab3dEf5hIj7lMn9p'],
    ['Set-Cookie header', `Set-Cookie: appyrig_session=${SESSION}; Path=/; HttpOnly`, SESSION],
    ['curl -H Cookie', `curl -H 'Cookie: appyrig_session=${SESSION}' http://hub/x`, SESSION],
    ['curl -b', `curl -b 'appyrig_session=${SESSION}' http://hub/x`, SESSION],
    ['curl --cookie', `curl -s --cookie "sid=${SESSION}" http://hub/x`, SESSION],
    ['curl --cookie=', `curl --cookie=sid=${SESSION} http://hub/x`, SESSION],
    ['curl -b "…", secret in the 2nd pair', `curl -b "a=1; sid=${SESSION}" http://hub/x`, SESSION],
    ["curl -b '…', secret in the 2nd pair", `curl -b 'a=1; sid=${SESSION}' http://hub/x`, SESSION],
    [
      'curl --cookie "…", secret in the 2nd pair',
      `curl --cookie "a=1; sid=${SESSION}" http://hub/x`,
      SESSION,
    ],
    [
      "curl --cookie '…', secret in the 2nd pair",
      `curl --cookie 'a=1; sid=${SESSION}' http://hub/x`,
      SESSION,
    ],
    ['JSON Cookie header', `{"Cookie": "sid=${SESSION}"}`, SESSION],
    ['Python dict Cookie header', `headers = {'Cookie': 'sid=${SESSION}'}`, SESSION],
    ['JSON Set-Cookie header', `{"Set-Cookie": "sid=${SESSION}; Path=/"}`, SESSION],
    [
      'appyrig_session in a cookie jar',
      `hub\tFALSE\t/\tFALSE\t0\tappyrig_session\t${SESSION}`,
      SESSION,
    ],
    ['appyrig_session in JSON', `{"appyrig_session": "${SESSION}"}`, SESSION],
    [
      'appyrig_session in document.cookie',
      `document.cookie = "appyrig_session=${SESSION}"`,
      SESSION,
    ],
  ])('%s: the cookie value goes', (_name, text, leak) => {
    const out = redactString(text);

    expect(out).toContain(REDACTED);
    expect(out).not.toContain(leak);
  });

  it('a cookie keeps its name and a Set-Cookie its attributes', () => {
    expect(redactString(`Set-Cookie: appyrig_session=${SESSION}; Path=/; HttpOnly`)).toBe(
      `Set-Cookie: appyrig_session=${REDACTED}; Path=/; HttpOnly`
    );
    expect(redactString(`Cookie: a=${SESSION}; b=${SESSION}`)).toBe(
      `Cookie: a=${REDACTED}; b=${REDACTED}`
    );
    expect(redactString(`curl -b 'sid=${SESSION}' http://hub/x`)).toBe(
      `curl -b 'sid=${REDACTED}' http://hub/x`
    );
    expect(redactString(`curl -b "a=1; sid=${SESSION}" http://hub/x`)).toBe(
      `curl -b "a=${REDACTED}; sid=${REDACTED}" http://hub/x`
    );
    expect(redactString(`headers = {'Cookie': 'sid=${SESSION}'}`)).toBe(
      `headers = {'Cookie': 'sid=${REDACTED}'}`
    );
  });

  it.each([
    ['glpat-', 'glpat-' + 'xY9zAb3CdE5fGh7IjK1L'],
    ['gldt-', 'gldt-' + 'xY9zAb3CdE5fGh7IjK1L'],
    ['hf_', 'hf_' + 'aBcDeFgHiJkLmNoPqRsTuVwXyZ01234567'],
    ['xapp-', 'xapp-' + '1-A0123BCDEFG-1234567890123-abcdef0123456789'],
    ['xoxe-', 'xoxe-' + '1-My0xNjQ4ZDM2ZjE5YzQ'],
    ['xoxe.xoxp-', 'xoxe.' + 'xoxp-1-Mi0yLTEyMzQ1Njc4OTAx'],
    ['SG.', 'SG.' + 'aBcDeFgHiJkLmNoPqRsTuV.wXyZ0123456789aBcDeFgHiJkLmNoPqRsTuVwXyZ01'],
    ['ya29.', 'ya29.' + 'a0AfH6SMBxYz123AbCdEfGhIjKlMnOp'],
    ['ASIA', 'ASIA' + 'IOSFODNN7EXAMPLE'],
    ['shpat_', 'shpat_' + HEX32],
    ['dop_v1_', 'dop_v1_' + HEX32 + HEX32],
    ['pypi-', 'pypi-' + 'AgEIcHlwaS5vcmc' + 'CJGI3ZTk4NjQ5LWZkMjItNDJkYi1iMmM5LTk2'],
  ])('%s keys never survive', (_name, key) => {
    const out = redactString(`before ${key} after`);

    expect(out).toBe(`before ${REDACTED} after`);
  });

  it.each([
    ['sshpass -p', `sshpass -p 'Pa55w0rdX' ssh me@box`, `sshpass -p '${REDACTED}' ssh me@box`],
    [
      'sshpass -p, unquoted',
      'sshpass -p hunterhunter ssh me@box',
      `sshpass -p ${REDACTED} ssh me@box`,
    ],
    ['sshpass -pGLUED', 'sshpass -pHunter2x ssh me@box', `sshpass -p${REDACTED} ssh me@box`],
    ['sshpass -v -p', 'sshpass -v -p Hunter2x scp a b:', `sshpass -v -p ${REDACTED} scp a b:`],
    [
      'sshpass -p, quoted with spaces',
      `sshpass -p 'my secret pass' ssh me@box`,
      `sshpass -p '${REDACTED}' ssh me@box`,
    ],
    [
      'sshpass -p, double-quoted with spaces',
      'sshpass -p "my secret pass" ssh me@box',
      `sshpass -p "${REDACTED}" ssh me@box`,
    ],
    [
      'sshpass -P prompt -p',
      'sshpass -P prompt -p Pa55 ssh me@box',
      `sshpass -P prompt -p ${REDACTED} ssh me@box`,
    ],
  ])('%s: the password goes', (_name, text, expected) => {
    expect(redactString(text)).toBe(expected);
  });

  it.each([
    ['--license-key flag', `tool --license-key ${HEX32}`, `tool --license-key ${REDACTED}`],
    ['--license-key= flag', `tool --license-key=${HEX32}`, `tool --license-key=${REDACTED}`],
    ['--access-key= flag', `mytool --access-key=${HEX32}`, `mytool --access-key=${REDACTED}`],
    [
      '--signing-secret flag',
      `tool --signing-secret '${HEX32}'`,
      `tool --signing-secret '${REDACTED}'`,
    ],
  ])('32-char hex in a key context goes: %s', (_name, text, expected) => {
    expect(redactString(text)).toBe(expected);
  });

  it('ordinary text keeps its hashes, ids and cookie talk', () => {
    const calm = [
      `md5 ${HEX32}  package.tgz`,
      `trace id ${HEX32} in the log`,
      `checksum: ${HEX32}`,
      'git log --format=%H -n 1 a1b2c3d',
      'the Cookie: header is optional',
      'set the Set-Cookie header with Path=/',
      'curl -b cookies.txt http://hub/x',
      'git checkout -b feature/cookie-fix',
      'sshpass -e ssh me@box',
      'sshpass -p "$PW" ssh me@box',
      'hf_hub_download(repo_id="x")',
      'SG.load() and ya29 notes',
      'see glpat- tokens in the docs',
      'my_hf_model and xapp setup',
      'npm i xapp-react-native-bridge',
      'cd packages/xoxe-config-loader-utils',
      'sshpass -f pwfile ssh -p 2222 me@box',
      '{"Cookie": "cookies.txt"}',
      "sshpass -p '' ssh me@box",
    ];

    for (const text of calm) {
      expect(redactString(text), text).toBe(text);
    }
  });
});
