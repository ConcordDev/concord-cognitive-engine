// The shared realtime path every signed-in lens mounts (hooks/useSocket.ts →
// lib/realtime/event-bus.ts → the Zustand stores) must stay bounded however long a tab
// lives: listeners don't pile up across mount/unmount or reconnects, and thousands of
// socket events leave the stores at their caps. Pins what a 2026-11-28 code read found
// bounded, so a future change that unbounds it turns this red.
import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

type Handler = (...a: unknown[]) => void;
const handlers = new Map<string, Set<Handler>>();
const fakeSocket = {
  connected: true,
  on: (e: string, h: Handler) => { if (!handlers.has(e)) handlers.set(e, new Set()); handlers.get(e)!.add(h); },
  off: (e: string, h?: Handler) => { if (h) handlers.get(e)?.delete(h); else handlers.delete(e); },
  connect: () => {}, disconnect: () => {}, emit: () => {},
  io: { on: () => {}, off: () => {} },
};
const fire = (e: string, data: unknown) => handlers.get(e)?.forEach((h) => h(data));
const socketListenerCount = () => [...handlers.values()].reduce((n, s) => n + s.size, 0);
vi.mock('@/lib/realtime/socket', () => ({ getSocket: () => fakeSocket }));

import { useSocket } from '@/hooks/useSocket';
import { onEvent, getListenerCount, useEvent } from '@/lib/realtime/event-bus';
import { useLatticeStore } from '@/store/lattice';
import { useSystemStore } from '@/store/system';
import { useSovereignStore } from '@/store/sovereign';
import { useUIStore } from '@/store/ui';

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);

describe('the shared realtime path stays bounded', () => {
  it('mounting and unmounting useSocket 200 times adds no socket listeners beyond the one-time forwarders', () => {
    renderHook(() => useSocket(), { wrapper }).unmount(); // registers the global forwarders once
    const baseline = socketListenerCount();
    for (let i = 0; i < 200; i++) renderHook(() => useSocket(), { wrapper }).unmount();
    expect(socketListenerCount()).toBe(baseline);
  });

  it('event-bus subscriptions come back to zero after 200 mount/unmount cycles', () => {
    const before = getListenerCount();
    for (let i = 0; i < 200; i++) renderHook(() => useEvent('dtu:created', () => {})).unmount();
    const off = onEvent('activity:new', () => {}); off();
    expect(getListenerCount()).toBe(before);
  });

  it('5,000 of each routed event leave every store at its cap', () => {
    vi.useFakeTimers();
    const { unmount } = renderHook(() => useSocket(), { wrapper });
    for (let i = 0; i < 5000; i++) {
      fire('dtu:created', { id: `d${i}`, title: 't' });
      fire('system:alert', { id: `a${i}`, message: 'm', type: 'info' });
      fire('dream:captured', { id: `r${i}` });
      fire('meta:committed', { id: `m${i}` });
      fire('activity:new', { id: `e${i}` });
    }
    expect(useLatticeStore.getState().recentDTUs.length).toBeLessThanOrEqual(50);
    expect(useSystemStore.getState().systemAlerts.length).toBeLessThanOrEqual(50);
    expect(useSovereignStore.getState().dreams.length).toBeLessThanOrEqual(50);
    expect(useSovereignStore.getState().recentMetaEvents.length).toBeLessThanOrEqual(30);
    // toasts from system:alert expire on their own timers
    vi.advanceTimersByTime(10_000);
    expect(useUIStore.getState().toasts.length).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    unmount();
    vi.useRealTimers();
  });
});
