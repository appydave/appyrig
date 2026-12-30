import { describe, expect, it } from 'vitest';
import { ATTENTION_ITEMS_MAX, AttentionPushSchema } from '@appydave/shared';
import { parseAttention } from './parse.js';
import { AttentionReader } from './reader.js';

/** Made-up replies in the shape of OpenRig 0.8.6's GET /api/attention. */
const ask = {
  id: 'queue:qitem-made-up-1',
  kind: 'action',
  recipient: 'human@kernel',
  asker: 'lead@made-up',
  summary: 'Pick the colour of the made-up shed',
  unblocks: 'Painting the made-up shed',
  urgency: 'urgent',
  at: '2026-10-11T12:00:00.000Z',
  scope: 'instance',
  about: ['qitem-made-up-2'],
  answer: { verb: 'resolve', actorSession: 'human@kernel' },
  humanQuestions: [
    {
      id: 'q1',
      question: 'Which colour?',
      options: [
        { id: 'a', label: 'Green', recommended: true },
        { id: 'b', label: 'Blue' },
      ],
    },
  ],
};
const update = {
  id: 'health:made-up',
  kind: 'update',
  summary: 'A made-up seat is slow',
  urgency: 'warning',
  unblocks: null,
  at: null,
};
const reply = (items: unknown[], sources: unknown[] = []) => ({
  scope: 'instance',
  items,
  sources,
});

describe('reading the attention list', () => {
  it('carries the question, its options and the recommended one, and nothing that answers', () => {
    const { items, total, notes } = parseAttention(reply([ask, update]));

    expect(total).toBe(2);
    expect(notes).toEqual([]);
    expect(items[0]).toMatchObject({
      id: 'queue:qitem-made-up-1',
      asker: 'lead@made-up',
      about: ['qitem-made-up-2'],
      questions: [
        {
          question: 'Which colour?',
          options: [
            { label: 'Green', recommended: true },
            { label: 'Blue', recommended: false },
          ],
        },
      ],
    });
    expect(Object.keys(items[0]!)).not.toContain('answer');
    expect(items[1]).toMatchObject({ kind: 'update', asker: null, about: [], questions: [] });
  });

  it('redacts the text', () => {
    const secret = 'ghp_' + 'a1B2c3D4e5F6g7H8';
    const { items } = parseAttention(reply([{ ...ask, summary: `use ${secret}` }]));

    expect(items[0]!.summary).not.toContain(secret);
  });

  it('drops a bad item alone and says so, and names what OpenRig could not read', () => {
    const { items, total, notes } = parseAttention(
      reply([ask, { id: 'x' }], [{ source: 'health', state: 'unavailable', detail: 'made up' }])
    );

    expect(items).toHaveLength(1);
    expect(total).toBe(2);
    expect(notes.map((n) => n.source)).toEqual(['appyrig', 'health']);
  });

  it('throws on a changed shape, never an empty list', () => {
    expect(() => parseAttention({ entries: [] })).toThrow('expected');
    expect(() => parseAttention(reply([{ id: 'x' }]))).toThrow('items[0]');
    expect(parseAttention(reply([])).items).toEqual([]);
  });

  it('reads a reply that carries only what it must', () => {
    const bare = { id: 'health:bare', kind: 'update', summary: 'A made-up note' };
    const asked = { ...ask, humanQuestions: [{ question: 'No options here' }] };
    const got = parseAttention({
      items: [bare, asked],
      sources: [{ source: 'proof', state: 'partial' }, { state: 'unnamed' }],
    });

    expect(got.items[0]).toMatchObject({ urgency: '', at: null, about: [], questions: [] });
    expect(got.items[1]!.questions).toEqual([]);
    expect(got.notes).toEqual([{ source: 'proof', state: 'partial', detail: '' }]);
    expect(parseAttention({ items: [bare] }).notes).toEqual([]);
  });

  it('cuts to what the hub takes and says how many are missing', () => {
    const many = Array.from({ length: ATTENTION_ITEMS_MAX + 3 }, (_, i) => ({
      ...update,
      id: `health:${i}`,
    }));
    const got = parseAttention(reply(many));

    expect(got.items).toHaveLength(ATTENTION_ITEMS_MAX);
    expect(got.total).toBe(ATTENTION_ITEMS_MAX + 3);
    expect(got.notes[0]!.detail).toContain('3 item(s) over the limit');
  });
});

describe('the attention channel reader', () => {
  const daemon = (items: () => unknown[]) => async (path: string) =>
    path === '/healthz' ? { selfHostId: 'host-made-up' } : reply(items());

  it('sends what the hub accepts, and again only when it changes', async () => {
    let items: unknown[] = [ask];
    const reader = new AttentionReader(
      'm2',
      daemon(() => items)
    );
    const first = (await reader.next())!;

    expect(AttentionPushSchema.safeParse(first.push).success).toBe(true);
    expect(first.push.hostId).toBe('host-made-up');
    first.markSent();
    expect(await reader.next()).toBeNull();
    items = [ask, update];
    expect((await reader.next())!.push.total).toBe(2);
    reader.reset();
    items = [ask];
    expect(await reader.next()).not.toBeNull();
  });

  it('sends with no host id when OpenRig names none', async () => {
    const reader = new AttentionReader('m2', async (path) =>
      path === '/healthz' ? {} : reply([ask])
    );

    expect((await reader.next())!.push.hostId).toBeNull();
  });

  it('says unsupported for a 404, and sends nothing on any other failure', async () => {
    const old = new AttentionReader('m2', async (p) => {
      throw new Error(`GET ${p} -> HTTP 404`);
    });
    const down = new AttentionReader('m2', async () => {
      throw new Error('GET /api/attention -> HTTP 503');
    });

    expect((await old.next())!.push).toMatchObject({ status: 'unsupported', hostId: null });
    await expect(down.next()).rejects.toThrow('503');
  });
});
