/**
 * Audit #9: what the hub holds, per key, kept honest when the pusher's size guard refuses a payload.
 *
 * `sent` holds the content signature the hub accepted; `skipped` the one the size guard refused,
 * which never left this machine. A refused payload is therefore never recorded as sent. It is not
 * offered again while its content is unchanged (it would only be refused again, every tick), and it
 * is offered again as soon as its content changes, or after a reconnect clears both records.
 */
export class SentMarks<K> {
  private readonly sent = new Map<K, string>();
  private readonly skipped = new Map<K, string>();

  /** True when this content needs no send: the hub holds it, or the size guard already refused it. */
  settled(key: K, sig: string): boolean {
    return this.sent.get(key) === sig || this.skipped.get(key) === sig;
  }

  /** The hub's content for a key, if it accepted any (or undefined). */
  sentSig(key: K): string | undefined {
    return this.sent.get(key);
  }

  /** A reconnect: the hub may have restarted, and a guard refusal is worth one more try. */
  clear(): void {
    this.sent.clear();
    this.skipped.clear();
  }

  /**
   * The marks for one batch: the keys and signatures it offered, and each push's key. markSkipped
   * comes before markSent; onSent runs with markSent (a reader's own bookkeeping).
   */
  pending<P>(
    sigs: ReadonlyMap<K, string>,
    keyOf: (push: P) => K,
    onSent?: () => void
  ): { markSkipped(push: P): void; markSent(): void } {
    const refused = new Set<K>();

    return {
      markSkipped: (push) => {
        const key = keyOf(push);
        const sig = sigs.get(key);

        refused.add(key);
        if (sig !== undefined) {
          this.skipped.set(key, sig);
        }
      },
      markSent: () => {
        sigs.forEach((sig, key) => {
          if (!refused.has(key)) {
            this.sent.set(key, sig);
            this.skipped.delete(key);
          }
        });
        onSent?.();
      },
    };
  }

  /** batch() for a reader that hands over one push: its marks, with markSkipped taking the push. */
  batchOne(key: K, sig: string): { markSkipped(push?: unknown): void; markSent(): void } {
    return this.pending<unknown>(new Map([[key, sig]]), () => key);
  }
}
