// FIX-forecast-004 — removing an alert subscription deleted it on a
// single click with no confirmation (the hand-walk removed the walker's
// own test subscription instantly). Removal is now the fleet two-step
// StickyDeleteConfirm: first click arms, only the confirm click calls
// unsubscribeAlert, and cancel disarms without calling anything.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';

vi.mock('@/hooks/useSocket', () => ({
  useSocket: () => ({
    socket: null, isConnected: true, status: 'connected',
    connect: vi.fn(), disconnect: vi.fn(), emit: vi.fn(), on: vi.fn(), off: vi.fn(),
  }),
}));

const addToastMock = vi.fn();
vi.mock('@/store/ui', () => ({
  useUIStore: (selector?: (s: Record<string, unknown>) => unknown) => {
    const state = { addToast: addToastMock, removeToast: vi.fn(), toasts: [] };
    return typeof selector === 'function' ? selector(state) : state;
  },
}));

type LensRunResult = { data: { ok: boolean; result: unknown; error?: string | null } };
const lensRunMock = vi.fn<(...args: unknown[]) => Promise<LensRunResult>>();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import { AlertSubscriptions } from '@/components/forecast/AlertSubscriptions';

const WORLD = 'concordia-hub';
const SUB = {
  id: 'fas_1', worldId: WORLD, kind: 'severe_event' as const,
  minConfidence: 0.6, weatherKinds: [] as string[],
  createdAt: 1700000000, lastFiredAt: null as number | null,
};

function unsubscribeCalls() {
  return lensRunMock.mock.calls.filter(
    (c) => c[0] === 'forecast' && c[1] === 'unsubscribeAlert',
  );
}

describe('AlertSubscriptions — remove confirmation (FIX-forecast-004)', () => {
  beforeEach(() => {
    lensRunMock.mockClear();
    addToastMock.mockClear();
    lensRunMock.mockImplementation(async (...args: unknown[]) => {
      const [domain, action] = args as [string, string];
      if (domain === 'forecast' && action === 'listAlerts') {
        return { data: { ok: true, result: { ok: true, subscriptions: [SUB], count: 1 } } };
      }
      if (domain === 'forecast' && action === 'unsubscribeAlert') {
        return { data: { ok: true, result: { ok: true } } };
      }
      return { data: { ok: true, result: null } };
    });
  });

  it('one click on remove does NOT unsubscribe — it arms a confirm', async () => {
    render(<AlertSubscriptions worldId={WORLD} />);
    const arm = await screen.findByRole('button', { name: /Remove .* subscription/ });
    await act(async () => { fireEvent.click(arm); });
    expect(unsubscribeCalls()).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Confirm remove subscription' })).toBeInTheDocument();
    // The subscription is still listed while merely armed.
    expect(screen.getByText(/Your subscriptions \(1\)/i)).toBeInTheDocument();
  });

  it('cancel disarms without unsubscribing', async () => {
    render(<AlertSubscriptions worldId={WORLD} />);
    const arm = await screen.findByRole('button', { name: /Remove .* subscription/ });
    await act(async () => { fireEvent.click(arm); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel remove' })); });
    expect(unsubscribeCalls()).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Confirm remove subscription' })).not.toBeInTheDocument();
  });

  it('arm + confirm unsubscribes exactly once, with the subscription id', async () => {
    render(<AlertSubscriptions worldId={WORLD} />);
    const arm = await screen.findByRole('button', { name: /Remove .* subscription/ });
    await act(async () => { fireEvent.click(arm); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Confirm remove subscription' })); });
    await waitFor(() => expect(unsubscribeCalls()).toHaveLength(1));
    expect(unsubscribeCalls()[0][2]).toEqual({ subscriptionId: 'fas_1' });
  });
});
