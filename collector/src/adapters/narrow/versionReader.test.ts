import { afterEach, describe, expect, it, vi } from 'vitest';
import { createVersionReader } from './versionReader.js';

/** A read the test resolves by hand, counting how often it was started. */
const manualRead = () => {
  const pending: ((out: string) => void)[] = [];
  const read = vi.fn(() => new Promise<string>((resolve) => pending.push(resolve)));

  return { read, resolve: (out: string) => pending.shift()!(out) };
};

const flush = () => new Promise((r) => setImmediate(r));

describe('C105: createVersionReader never makes the caller wait', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns null at once while the first read is still running', async () => {
    const m = manualRead();
    const version = createVersionReader(m.read);

    await expect(version()).resolves.toBeNull();
    expect(m.read).toHaveBeenCalledTimes(1);

    m.resolve('0.7.7\n');
    await flush();

    await expect(version()).resolves.toBe('0.7.7');
  });

  it('returns the last value at once when the cache is stale, and refreshes once in the background', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });

    const m = manualRead();
    const version = createVersionReader(m.read, 1000);

    await version();
    m.resolve('0.7.7');
    await flush();

    vi.setSystemTime(Date.now() + 2000);

    // The refresh hangs: every caller still gets the old value, and only one read is started.
    await expect(version()).resolves.toBe('0.7.7');
    await expect(version()).resolves.toBe('0.7.7');
    expect(m.read).toHaveBeenCalledTimes(2);

    m.resolve('0.7.8');
    await flush();

    await expect(version()).resolves.toBe('0.7.8');
  });

  it('keeps the last good value when a refresh fails', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });

    const read = vi.fn().mockResolvedValueOnce('0.7.7').mockRejectedValueOnce(new Error('gone'));
    const version = createVersionReader(read, 1000);

    await version();
    await flush();
    vi.setSystemTime(Date.now() + 2000);
    await version();
    await flush();

    await expect(version()).resolves.toBe('0.7.7');
  });
});
