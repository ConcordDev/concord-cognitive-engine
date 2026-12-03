import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { AxiosRequestConfig, AxiosResponse } from 'axios';

/**
 * CB-1594: a guest page firing a background write on mount must not pop
 * the signup modal by itself, and the refused write must not surface the
 * "Concord did not respond. This is not a local API" toast.
 */

const opener = vi.fn();
vi.mock('@/lib/guest-bridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/guest-bridge')>();
  return { ...actual, openGuestAuth: (returnTo?: string) => opener(returnTo) };
});

import { api, GuestActionBlocked } from '@/lib/api/client';
import { setGuestMode, hasUserActivation } from '@/lib/guest-bridge';
import { useUIStore } from '@/store/ui';

function okAdapter(config: AxiosRequestConfig): Promise<AxiosResponse> {
  return Promise.resolve({ data: { ok: true }, status: 200, statusText: 'OK', headers: {}, config } as AxiosResponse);
}

function setActivation(isActive: boolean | undefined) {
  Object.defineProperty(navigator, 'userActivation', {
    configurable: true,
    value: isActive === undefined ? undefined : { isActive, hasBeenActive: isActive },
  });
}

describe('guest backstop without a user gesture', () => {
  beforeEach(() => {
    opener.mockClear();
    setGuestMode(true);
    useUIStore.setState({ toasts: [] } as never);
  });
  afterEach(() => {
    setGuestMode(false);
    setActivation(undefined);
  });

  it('hasUserActivation follows navigator.userActivation, defaults to true', () => {
    setActivation(undefined);
    expect(hasUserActivation()).toBe(true);
    setActivation(false);
    expect(hasUserActivation()).toBe(false);
    setActivation(true);
    expect(hasUserActivation()).toBe(true);
  });

  it('a background guest POST is refused without opening the modal or a network-error toast', async () => {
    setActivation(false);
    await expect(api.post('/api/some/write', { a: 1 }, { adapter: okAdapter })).rejects.toBeInstanceOf(GuestActionBlocked);
    expect(opener).not.toHaveBeenCalled();
    const msgs = (useUIStore.getState().toasts || []).map((t: { message: string }) => t.message);
    expect(msgs.join(' ')).not.toMatch(/did not respond|local API/i);
  });

  it('a clicked guest POST still opens the signup modal', async () => {
    setActivation(true);
    await expect(api.post('/api/some/write', { a: 1 }, { adapter: okAdapter })).rejects.toBeInstanceOf(GuestActionBlocked);
    expect(opener).toHaveBeenCalledTimes(1);
    const msgs = (useUIStore.getState().toasts || []).map((t: { message: string }) => t.message);
    expect(msgs.join(' ')).not.toMatch(/did not respond|local API/i);
  });
});
