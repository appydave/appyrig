import { z } from 'zod';
import type { AttentionPush } from '@appydave/shared';
import { isNotFound, type DaemonGet } from '@collector/adapters/daemondata/reads/get.js';
import { SentMarks } from '@collector/adapters/narrow/sentMarks.js';
import { parseAttention, type AttentionBody } from './parse.js';

/** Sends OpenRig's needs-you list when it changed since the hub last accepted it. Read-only. */

const Health = z.looseObject({ selfHostId: z.string().min(1) });

export interface PendingAttention {
  push: AttentionPush;
  markSent(): void;
  /** The size guard refused this push; it is not recorded as sent. Called before markSent. */
  markSkipped?(push: AttentionPush): void;
}

export class AttentionReader {
  private readonly sent = new SentMarks<'attention'>();
  private hostId: string | null = null;

  constructor(
    private readonly machineId: string,
    private readonly get: DaemonGet,
    private readonly now: () => Date = () => new Date()
  ) {}

  reset(): void {
    this.sent.clear();
  }

  /** OpenRig's id for this host, asked until it answers once; null never stops a push. */
  private async host(): Promise<string | null> {
    try {
      this.hostId ??= Health.safeParse(await this.get('/healthz')).data?.selfHostId ?? null;
    } catch {
      // asked again next time
    }

    return this.hostId;
  }

  /** The list, or `unsupported` for a 404. Any other failure throws: nothing is sent. */
  private async read(): Promise<AttentionBody & Pick<AttentionPush, 'status'>> {
    try {
      return { status: 'ok', ...parseAttention(await this.get('/api/attention')) };
    } catch (e) {
      if (!isNotFound(e)) {
        throw e;
      }

      return { status: 'unsupported', items: [], total: 0, notes: [] };
    }
  }

  async next(): Promise<PendingAttention | null> {
    const body = await this.read();
    const sig = JSON.stringify(body);

    if (this.sent.settled('attention', sig)) {
      return null;
    }

    const push: AttentionPush = {
      machineId: this.machineId,
      collectedAt: this.now().toISOString(),
      hostId: await this.host(),
      ...body,
    };

    return { push, ...this.sent.batchOne('attention', sig) };
  }
}
