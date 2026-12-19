import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FleetSocket } from '@client/domain/fleet/useFleet.js';

const callVerb = vi.fn();

vi.mock('@client/domain/fleet/coreCall.js', () => ({
  callVerb: (...a: unknown[]) => callVerb(...a),
}));

const { useRead, useVerb } = await import('./index.js');
const socket = {} as FleetSocket;
const getSocket = () => socket;

beforeEach(() => callVerb.mockReset());

describe('useVerb (a thin view over useRead: one call path)', () => {
  it('loading, then ok with the value', async () => {
    callVerb.mockResolvedValue({ ok: true, value: { n: 1 } });

    const { result } = renderHook(() => useVerb(getSocket, 'x.y', { a: 1 }));

    expect(result.current).toEqual({ phase: 'loading' });
    await waitFor(() => expect(result.current).toEqual({ phase: 'ok', value: { n: 1 } }));
    expect(callVerb).toHaveBeenCalledWith(socket, 'x.y', { a: 1 });
  });

  it("a refusal is a state carrying the hub's message", async () => {
    callVerb.mockResolvedValue({ ok: false, error: { code: 'nope', message: 'refused: nope' } });

    const { result } = renderHook(() => useVerb(getSocket, 'x.y', {}));

    await waitFor(() =>
      expect(result.current).toEqual({ phase: 'refused', message: 'refused: nope' })
    );
  });

  it('a null verb asks nothing and stays loading', () => {
    const { result } = renderHook(() => useVerb(getSocket, null, {}));

    expect(result.current).toEqual({ phase: 'loading' });
    expect(callVerb).not.toHaveBeenCalled();
  });
});

describe('useRead', () => {
  it('a null input asks nothing and reads na', () => {
    const { result } = renderHook(() => useRead(getSocket, 'x.y', null));

    expect(result.current).toEqual({ state: 'na' });
    expect(callVerb).not.toHaveBeenCalled();
  });
});
