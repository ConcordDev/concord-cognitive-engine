// Searching your own records: it waits for you to stop typing, and says so when it fails.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';

const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun, api: { get: vi.fn() } }));

import { useFoundWork } from '@/lib/threads';

const quote = { ref: 'trades.quote:1', app: 'trades', name: 'Quote', title: 'Water heater', who: 'Lee', status: 'Draft', href: '/lenses/trades?quote=1' };
beforeEach(() => { lensRun.mockReset(); });
afterEach(cleanup);

describe('useFoundWork', () => {
  it('asks once, for the words left when typing stops', async () => {
    lensRun.mockResolvedValue({ data: { ok: true, result: { found: [quote] } } });
    const { result, rerender } = renderHook(({ text }) => useFoundWork(text, true), { initialProps: { text: 'wa' } });
    expect(result.current.looking).toBe(true);
    rerender({ text: ' water ' });
    await waitFor(() => expect(result.current).toEqual({ found: [quote], looking: false, failed: false }));
    expect(lensRun).toHaveBeenCalledTimes(1);
    expect(lensRun.mock.calls[0][0]).toMatchObject({ domain: 'handoff', action: 'find', input: { text: 'water' } });
  });

  it('asks nothing for one letter or while switched off', async () => {
    const one = renderHook(() => useFoundWork('w', true));
    const off = renderHook(() => useFoundWork('water', false));
    await new Promise((r) => setTimeout(r, 260));
    expect(one.result.current.looking || off.result.current.looking).toBe(false);
    expect(lensRun).not.toHaveBeenCalled();
  });

  it('says the search failed instead of showing nothing found', async () => {
    lensRun.mockResolvedValue({ data: { ok: false, message: 'Sign in first.' } });
    const { result } = renderHook(() => useFoundWork('water', true));
    await waitFor(() => expect(result.current).toEqual({ found: [], looking: false, failed: true }));
  });
});
