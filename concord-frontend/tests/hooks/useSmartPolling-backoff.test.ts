import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useSmartPolling } from '@/hooks/useSmartPolling';
import { setGuestMode } from '@/lib/guest-bridge';

const setVisibility = (v: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
  document.dispatchEvent(new Event('visibilitychange'));
};

describe('useSmartPolling: refusal backoff and guests', () => {
  beforeEach(() => { vi.useFakeTimers(); setVisibility('visible'); setGuestMode(false); });
  afterEach(() => { vi.useRealTimers(); setGuestMode(false); });

  it('a callback answering 401 is asked again at 2x, 4x, 8x the interval; a success resets it', async () => {
    let status = 401;
    const cb = vi.fn(async () => status);
    renderHook(() => useSmartPolling(cb, 1000, { jitter: 0 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(cb).toHaveBeenCalledTimes(1); // immediate poll
    await vi.advanceTimersByTimeAsync(1000);
    expect(cb).toHaveBeenCalledTimes(2); // first scheduled poll was armed before the refusal came back
    await vi.advanceTimersByTimeAsync(3999);
    expect(cb).toHaveBeenCalledTimes(2); // two refusals: next waits 4000
    await vi.advanceTimersByTimeAsync(1);
    expect(cb).toHaveBeenCalledTimes(3);
    status = 200;
    await vi.advanceTimersByTimeAsync(8000);
    expect(cb).toHaveBeenCalledTimes(4); // third refusal → 8000; this poll succeeds
    await vi.advanceTimersByTimeAsync(1000);
    expect(cb).toHaveBeenCalledTimes(5); // back to the base interval
  });

  it('authRequired: a guest is not polled; signing in resumes on the next tick', async () => {
    setGuestMode(true);
    const cb = vi.fn(async () => 200);
    renderHook(() => useSmartPolling(cb, 1000, { jitter: 0, authRequired: true }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(cb).not.toHaveBeenCalled();
    setGuestMode(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('a hidden tab is not polled; becoming visible polls once at once', async () => {
    const cb = vi.fn(async () => 200);
    renderHook(() => useSmartPolling(cb, 1000, { jitter: 0 }));
    await vi.advanceTimersByTimeAsync(0);
    setVisibility('hidden');
    const before = cb.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(cb.mock.calls.length).toBe(before);
    setVisibility('visible');
    await vi.advanceTimersByTimeAsync(0);
    expect(cb.mock.calls.length).toBe(before + 1);
  });

  it('holds at most one pending timer however long it runs', async () => {
    const spy = vi.spyOn(globalThis, 'setTimeout');
    const clear = vi.spyOn(globalThis, 'clearTimeout');
    const cb = vi.fn(async () => 200);
    const { unmount } = renderHook(() => useSmartPolling(cb, 1000, { jitter: 0 }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    spy.mockRestore(); clear.mockRestore();
  });
});
