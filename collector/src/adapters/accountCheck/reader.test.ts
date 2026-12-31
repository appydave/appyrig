import { describe, expect, it } from 'vitest';
import { AccountReadingsPushSchema } from '@appydave/shared';
import { AccountReadingsReader } from './reader.js';

/** Made-up rows in the shape of OpenRig's GET /api/telemetry/usage/series. */
const START = Date.parse('2026-12-31T12:00:00Z');
const MIN = 60_000;

const WEEKLY_ROW = {
  id: 'made-up-id',
  lane: 'provider_window',
  seatSession: 'seat-one@made-up',
  window: 'weekly',
  resetsAt: '2027-01-04T20:00:00.000Z',
  windowUsedPercent: 39,
  sampledAt: '2026-12-31T11:00:00.000Z',
  source: 'made-up',
};

/** The row with some fields changed, or missing as OpenRig says it: null. */
const row = (over: { [K in keyof typeof WEEKLY_ROW]?: (typeof WEEKLY_ROW)[K] | null } = {}) => ({
  ...WEEKLY_ROW,
  ...over,
});

function make(get: (path: string) => Promise<unknown>) {
  let now = START;
  const asked: string[] = [];
  const reader = new AccountReadingsReader(
    'm2',
    async (path) => {
      asked.push(path);

      return get(path);
    },
    () => new Date(now)
  );

  return { reader, asked, wait: (mins: number) => (now += mins * MIN) };
}

const failing = (message: string) => async () => {
  throw new Error(message);
};

describe('the account readings reader', () => {
  it('asks for the last 9 h 5 min and sends only usable weekly rows, in the shape the hub takes', async () => {
    const { reader, asked } = make(async () => ({
      rows: [
        row(),
        row({ window: 'five_hour' }),
        row({ resetsAt: null }),
        row({ windowUsedPercent: null }),
        row({ seatSession: null }),
      ],
    }));
    const { push } = (await reader.next())!;

    expect(asked).toEqual([
      '/api/telemetry/usage/series?lane=provider_window&since=2026-12-31T02%3A55%3A00.000Z&limit=100000',
    ]);
    expect(AccountReadingsPushSchema.parse(push)).toEqual(push);
    expect(push.status).toBe('ok');
    expect(push.rows).toEqual([
      {
        seat: 'seat-one@made-up',
        resetsAt: '2027-01-04T20:00:00.000Z',
        percent: 39,
        sampledAt: '2026-12-31T11:00:00.000Z',
      },
    ]);
  });

  it('sends each read once, reads again after 5 minutes, and resends after a reconnect', async () => {
    const { reader, asked, wait } = make(async () => ({ rows: [row()] }));
    const first = (await reader.next())!;

    first.markSent();
    wait(4);
    expect(await reader.next()).toBeNull();
    expect(asked).toHaveLength(1);
    reader.reset();

    const again = (await reader.next())!;

    expect(again.push.readAt).toBe(first.push.readAt);
    expect(again.push.collectedAt).toBe('2026-12-31T12:04:00.000Z');
    expect(asked).toHaveLength(1);
    again.markSent();
    wait(1);
    expect((await reader.next())!.push.readAt).toBe('2026-12-31T12:05:00.000Z');
    expect(asked).toHaveLength(2);
  });

  it('stamps the push after the read, so a Mac that slept mid-read sends it as old', async () => {
    const mac = make(async () => {
      mac.wait(8 * 60);

      return { rows: [row()] };
    });
    const { push } = (await mac.reader.next())!;

    expect(Date.parse(push.collectedAt) - Date.parse(push.readAt)).toBe(8 * 60 * MIN);
  });

  it('says unsupported for a 404', async () => {
    const { push } = (await make(failing('GET /x -> HTTP 404')).reader.next())!;

    expect(push).toMatchObject({ status: 'unsupported', rows: [] });
  });

  it.each([
    ['a timeout', failing('The operation was aborted due to timeout')],
    ['a server error', failing('GET /x -> HTTP 503')],
    ['a reply with no rows', async () => ({ entries: [] })],
    ['a reply that is not an object', async () => 'nonsense'],
    ['weekly rows none of which can be read', async () => ({ rows: [row({ sampledAt: 'no' })] })],
    ['a reply cut at the limit', async () => ({ rows: Array(100_000).fill(row()) })],
  ])('says the read failed for %s, and never throws', async (_name, get) => {
    const { push } = (await make(get).reader.next())!;

    expect(push).toMatchObject({ status: 'failed', rows: [] });
    expect(AccountReadingsPushSchema.safeParse(push).success).toBe(true);
  });

  it('says ok with no rows when OpenRig has none', async () => {
    const { push } = (await make(async () => ({ rows: [] })).reader.next())!;

    expect(push).toMatchObject({ status: 'ok', rows: [] });
  });
});
