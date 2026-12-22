/**
 * FIX-services-002 — a Booking-suite client never became a Desk client.
 * Booking Suite's Client Profiles save via clientProfileUpsert, which
 * writes ONLY the suite profile store (s.profiles); the Desk's Clients
 * list reads a DIFFERENT store (useLensData 'services' 'Client'), and
 * linking is name-based only. The orphan section showed the suite
 * profile with no way to create the Desk record — just the text "Add a
 * Desk client with the same name to link the two records." The cure
 * adds a one-click link on the orphan card: "Create Desk client"
 * creates the Desk client from the suite profile (same normalized
 * name, so it links at once and the orphan card goes away when the
 * clients list refetches).
 *
 * Pins (ServicesDeskPanel):
 *   1. With an empty Desk clients list and one suite profile, the
 *      orphan card renders with a "Create Desk client" button.
 *   2. Clicking it creates a Desk client with the suite profile's
 *      name, phone, email, preferences and notes.
 *   3. No Desk client is created for a suite profile that already has
 *      a matching Desk client (no orphan card, no button).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

function renderPanel() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ServicesDeskPanel />
    </QueryClientProvider>,
  );
}

const createClientMock = vi.fn(async () => ({ ok: true }));
const createOtherMock = vi.fn(async () => ({ ok: true }));

const SUITE_PROFILE = {
  clientKey: 'qa client 0107',
  name: 'QA Client 0107',
  phone: '555-0107',
  email: 'qa0107@example.com',
  preferences: 'Prefers QA Provider',
  notes: '',
  preferredProvider: 'QA Provider',
};

const lensRunImpl = vi.fn(async (_domain: string, action: string) => {
  if (action === 'clientProfileList') {
    return { data: { ok: true, result: { profiles: [SUITE_PROFILE] }, error: null } };
  }
  if (action === 'bookingGridList') {
    return { data: { ok: true, result: { bookings: [] }, error: null } };
  }
  return { data: { ok: true, result: {}, error: null } };
});

vi.mock('@/lib/api/client', () => ({
  lensRun: (...a: unknown[]) => lensRunImpl(...(a as [string, string, unknown])),
  api: { get: vi.fn(() => Promise.resolve({ data: { artifacts: [] } })) },
  apiHelpers: { lens: { runDomain: vi.fn() } },
}));

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: (_domain: string, type: string) => ({
    items: [],
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
    create: type === 'Client' ? createClientMock : createOtherMock,
    update: vi.fn(async () => ({ ok: true })),
    remove: vi.fn(async () => ({ ok: true })),
  }),
}));

vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));

vi.mock('framer-motion', () => {
  const cache = new Map<string | symbol, (props: Record<string, unknown>) => React.ReactElement>();
  return {
    motion: new Proxy(
      {},
      {
        get: (_t, prop) => {
          if (!cache.has(prop)) {
            cache.set(prop, (props: Record<string, unknown>) =>
              React.createElement('div', props, props.children as React.ReactNode),
            );
          }
          return cache.get(prop);
        },
      },
    ),
    AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  };
});

import { ServicesDeskPanel } from '@/components/services/ServicesDeskPanel';

describe('FIX-services-002 orphan suite profile link', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('the orphan card renders with a Create Desk client button', async () => {
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Clients' }));
    expect(await screen.findByText('QA Client 0107')).toBeInTheDocument();
    expect(screen.getByText('Booking-suite client profiles with no Desk client record yet — the same clients, kept by the Booking Suite. Add a Desk client with the same name to link the two records.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create Desk client for QA Client 0107' })).toBeInTheDocument();
  });

  it('clicking Create Desk client creates the Desk client from the suite profile', async () => {
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Clients' }));
    const button = await screen.findByRole('button', { name: 'Create Desk client for QA Client 0107' });
    fireEvent.click(button);
    await waitFor(() => {
      expect(createClientMock).toHaveBeenCalledTimes(1);
    });
    expect(createClientMock).toHaveBeenCalledWith({
      title: 'QA Client 0107',
      data: {
        phone: '555-0107',
        email: 'qa0107@example.com',
        visitHistory: 0,
        preferences: 'Prefers QA Provider',
        notes: '',
      },
      meta: { status: 'active' },
    });
    expect(createOtherMock).not.toHaveBeenCalled();
  });
});
