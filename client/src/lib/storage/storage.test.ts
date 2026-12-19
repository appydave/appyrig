import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type Json,
  readStored,
  readStoredJson,
  readStoredRecord,
  writeStored,
  writeStoredJson,
} from './storage.js';

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe('storage helpers', () => {
  it('round-trips a string and reads null for a missing key', () => {
    expect(readStored('k')).toBeNull();
    writeStored('k', 'on');
    expect(readStored('k')).toBe('on');
  });

  it('reads and writes never throw when storage does (private window)', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readStored('k')).toBeNull();
    expect(readStoredJson('k', ['x'])).toEqual(['x']);
    expect(() => writeStored('k', 'v')).not.toThrow();
    expect(() => writeStoredJson('k', [1])).not.toThrow();
  });

  it('JSON: missing and unparsable fall back; a stored value comes back', () => {
    expect(readStoredJson('j', [])).toEqual([]);
    window.localStorage.setItem('j', '{nope');
    expect(readStoredJson('j', [])).toEqual([]);
    writeStoredJson('j', ['a', 'b']);
    expect(readStoredJson('j', [])).toEqual(['a', 'b']);
  });

  it('readStoredRecord keeps plain objects (entries the guard accepts) and reads anything else as {}', () => {
    const isOn = (v: Json): v is 'on' => v === 'on';

    expect(readStoredRecord('r', isOn)).toEqual({});
    writeStoredJson('r', { a: 'on', b: 'junk' });
    expect(readStoredRecord('r', isOn)).toEqual({ a: 'on' });
    writeStoredJson('r', ['x']);
    expect(readStoredRecord('r', isOn)).toEqual({});
    writeStoredJson('r', null);
    expect(readStoredRecord('r', isOn)).toEqual({});
    writeStoredJson('r', 5);
    expect(readStoredRecord('r', isOn)).toEqual({});
  });
});
