import { z } from 'zod';
import {
  ACCOUNT_READ_BACK_MS,
  ACCOUNT_READ_EVERY_MS,
  ACCOUNT_ROWS_MAX,
  AccountReadingSchema,
  compactReadings,
  type AccountReading,
  type AccountReadingsPush,
} from '@appydave/shared';
import { isNotFound, type DaemonGet } from '@collector/adapters/daemondata/reads/get.js';
import { SentMarks } from '@collector/adapters/narrow/sentMarks.js';

/**
 * This Mac's weekly usage readings from its own OpenRig, for the hub's account check. Read every
 * ACCOUNT_READ_EVERY_MS and sent once per read. A read that does not work is sent as `failed`, so it
 * is never taken for "no agents". Opens no login, token or credentials file. Read-only.
 */

const LIMIT = 100_000;

const Reply = z.looseObject({ rows: z.array(z.unknown()) });

const Weekly = z.looseObject({
  window: z.literal('weekly'),
  resetsAt: z.string(),
  windowUsedPercent: z.number(),
  seatSession: z.unknown(),
  sampledAt: z.unknown(),
});

type Read = Pick<AccountReadingsPush, 'status' | 'rows' | 'readAt'>;

/** The weekly rows with a reset and a percentage. Throws when the reply cannot be trusted. */
function weeklyRows(reply: unknown): AccountReading[] {
  const { rows } = Reply.parse(reply);

  if (rows.length >= LIMIT) {
    throw new Error('the reply was cut at the row limit');
  }

  const weekly = rows.flatMap((r) => Weekly.safeParse(r).data ?? []);
  const read = weekly.flatMap(
    (r) =>
      AccountReadingSchema.safeParse({
        seat: r.seatSession,
        resetsAt: r.resetsAt,
        percent: r.windowUsedPercent,
        sampledAt: r.sampledAt,
      }).data ?? []
  );

  if (weekly.length > 0 && read.length === 0) {
    throw new Error('no weekly row could be read');
  }

  return read;
}

export interface PendingAccountReadings {
  push: AccountReadingsPush;
  markSent(): void;
  /** The size guard refused this push; it is not recorded as sent. Called before markSent. */
  markSkipped?(push: AccountReadingsPush): void;
}

export class AccountReadingsReader {
  private readonly sent = new SentMarks<'readings'>();
  private last: Read | null = null;

  constructor(
    private readonly machineId: string,
    private readonly get: DaemonGet,
    private readonly now: () => Date = () => new Date()
  ) {}

  /** A reconnect: the hub may have restarted, so the latest read goes again. */
  reset(): void {
    this.sent.clear();
  }

  private async read(at: Date): Promise<Read> {
    const readAt = at.toISOString();
    const since = at.getTime() - ACCOUNT_READ_BACK_MS;
    const query = `lane=provider_window&since=${encodeURIComponent(new Date(since).toISOString())}&limit=${LIMIT}`;

    try {
      const rows = compactReadings(
        weeklyRows(await this.get(`/api/telemetry/usage/series?${query}`)),
        since
      );

      return rows.length > ACCOUNT_ROWS_MAX
        ? { status: 'failed', rows: [], readAt }
        : { status: 'ok', rows, readAt };
    } catch (e) {
      return { status: isNotFound(e) ? 'unsupported' : 'failed', rows: [], readAt };
    }
  }

  async next(): Promise<PendingAccountReadings | null> {
    const at = this.now();

    if (!this.last || at.getTime() - Date.parse(this.last.readAt) >= ACCOUNT_READ_EVERY_MS) {
      this.last = await this.read(at);
    }

    if (this.sent.settled('readings', this.last.readAt)) {
      return null;
    }

    const push = { machineId: this.machineId, collectedAt: this.now().toISOString(), ...this.last };

    return { push, ...this.sent.batchOne('readings', this.last.readAt) };
  }
}
