import { describe, expect, it } from 'vitest';
import { flowItem } from '@client/test/queueFixtures.js';
import { isSweep } from '@client/domain/fleet/views/core/queue.js';

const item = (tags: string[]) => flowItem('q', { from: 'a', to: 'b', min: 0, tags });

describe('isSweep (one home for the five views that skip the sweeper)', () => {
  it('is true for any tag that starts with stuck-sweep', () => {
    expect(isSweep(item(['stuck-sweep']))).toBe(true);
    expect(isSweep(item(['mission:x', 'stuck-sweep-2026']))).toBe(true);
  });

  it('is false for no tags, other tags, or stuck-sweep only mid-tag', () => {
    expect(isSweep(item([]))).toBe(false);
    expect(isSweep(item(['mission:x']))).toBe(false);
    expect(isSweep(item(['not-stuck-sweep']))).toBe(false);
  });
});
