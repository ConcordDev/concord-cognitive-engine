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

  it('hasUserActivation needs a gesture on this page, then follows navigator.userActivation', () => {
    window.history.replaceState(null, '', '/hub-fresh');
    setActivation(true);
    expect(hasUserActivation()).toBe(false); // no gesture on this page yet
    window.dispatchEvent(new Event('pointerdown'));
    setActivation(undefined);
    expect(hasUserActivation()).toBe(true);
    setActivation(false);
    expect(hasUserActivation()).toBe(false);
    setActivation(true);
    expect(hasUserActivation()).toBe(true);
  });

  it('the click that navigated here does not count as an action on the new page', async () => {
    window.history.replaceState(null, '', '/');
    window.dispatchEvent(new Event('pointerdown')); // the click on "Enter"
    await new Promise((r) => setTimeout(r, 5));
    window.history.pushState(null, '', '/hub-after-enter'); // client-side navigation
    setActivation(true); // the browser still holds that click as transient activation
    expect(hasUserActivation()).toBe(false);
    await expect(api.post('/api/lens/run', { domain: 'chem', action: 'live_arxiv' }, { adapter: okAdapter })).rejects.toBeInstanceOf(GuestActionBlocked);
    expect(opener).not.toHaveBeenCalled();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); // now they act here
    expect(hasUserActivation()).toBe(true);
  });

  it('a background POST during shell navigation stays blocked without hijacking the route', async () => {
    setActivation(true);
    const nav = document.createElement('nav');
    nav.dataset.appNavigation = '';
    const link = nav.appendChild(document.createElement('a'));
    document.body.appendChild(nav);
    try {
      for (const event of [new Event('pointerdown'), new KeyboardEvent('keydown', { key: 'Enter' })]) {
        window.dispatchEvent(new Event('pointerdown'));
        expect(hasUserActivation()).toBe(true);
        link.dispatchEvent(event);
        await expect(api.post('/api/some/write', {}, { adapter: okAdapter })).rejects.toBeInstanceOf(GuestActionBlocked);
        expect(opener).not.toHaveBeenCalled();
      }
    } finally {
      nav.remove();
    }
  });

  it('a background guest POST is refused without opening the modal or a network-error toast', async () => {
    setActivation(false);
    await expect(api.post('/api/some/write', { a: 1 }, { adapter: okAdapter })).rejects.toBeInstanceOf(GuestActionBlocked);
    expect(opener).not.toHaveBeenCalled();
    const msgs = (useUIStore.getState().toasts || []).map((t: { message: string }) => t.message);
    expect(msgs.join(' ')).not.toMatch(/did not respond|local API/i);
  });

  it('a clicked guest POST still opens the signup modal', async () => {
    window.dispatchEvent(new Event('pointerdown'));
    setActivation(true);
    await expect(api.post('/api/some/write', { a: 1 }, { adapter: okAdapter })).rejects.toBeInstanceOf(GuestActionBlocked);
    expect(opener).toHaveBeenCalledTimes(1);
    const msgs = (useUIStore.getState().toasts || []).map((t: { message: string }) => t.message);
    expect(msgs.join(' ')).not.toMatch(/did not respond|local API/i);
  });
});
