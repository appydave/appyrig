import { describe, expect, it } from 'vitest';
import { SentMarks } from './sentMarks.js';
import { RigSpecsReader } from '@collector/adapters/rig/rigspecs.js';

/** Audit #9: what each reader records about a payload the pusher's size guard refused. */

const key = (k: string) => k;

describe('SentMarks', () => {
  it('a refused payload is not recorded as sent; the others in its batch are', () => {
    const m = new SentMarks<string>();
    const b = m.pending(
      new Map([
        ['a', 'a1'],
        ['b', 'b1'],
      ]),
      key
    );

    b.markSkipped('a');
    b.markSent();
    expect(m.sentSig('a')).toBeUndefined(); // before the fix: 'a1', a payload the hub never got
    expect(m.sentSig('b')).toBe('b1');
  });

  it('unchanged refused content is not offered again (no resend every tick); changed content is', () => {
    const m = new SentMarks<string>();
    const b = m.pending(new Map([['a', 'big']]), key);

    b.markSkipped('a');
    b.markSent();
    expect(m.settled('a', 'big')).toBe(true);
    expect(m.settled('a', 'smaller')).toBe(false);
  });

  it('what the hub accepted before a refusal stays its record; a later accept clears the refusal', () => {
    const m = new SentMarks<string>();

    m.pending(new Map([['a', 'v1']]), key).markSent();

    const refused = m.pending(new Map([['a', 'v2-big']]), key);

    refused.markSkipped('a');
    refused.markSent();
    expect(m.sentSig('a')).toBe('v1');
    expect(m.settled('a', 'v1')).toBe(true); // back to what the hub holds: nothing to send

    m.pending(new Map([['a', 'v3']]), key).markSent();
    expect(m.settled('a', 'v2-big')).toBe(false);
  });

  it('a reconnect forgets both: a refusal is worth one more try', () => {
    const m = new SentMarks<string>();
    const b = m.pending(new Map([['a', 'big']]), key);

    b.markSkipped('a');
    b.markSent();
    m.clear();
    expect(m.settled('a', 'big')).toBe(false);
  });
});

describe('a one-push reader (rig specs) with a refused push', () => {
  it('is not offered again unchanged, and is again after a reset', async () => {
    const r = new RigSpecsReader('m2', () => new Date(0));
    const first = await r.next(new Map());

    first!.markSkipped!(first!.push);
    first!.markSent();
    expect(await r.next(new Map())).toBeNull();
    r.reset();
    expect(await r.next(new Map())).not.toBeNull();
  });
});
