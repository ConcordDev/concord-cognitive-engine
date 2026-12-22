/// <reference types="@testing-library/jest-dom/vitest" />
// Pin for services-007 (Pair 3, Review 5 filing): the reminder
// generator read the Desk book only. A confirmed suite booking
// (Booking Grid / self-booking) ~1.5 hours out was invisible to it,
// so it returned 0 and the panel blamed the window ("none are due in
// that window") while the booking sat inside it. The dashboard stats
// already union both books; runReport's reminderGenerate payload now
// does too. This pin captures the dispatched payload: the suite
// booking must ride it, with its date+time combined.
//
// Run: ./node_modules/.bin/vitest run tests/services-reminders-both-books-007.test.tsx

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, act } from '@testing-library/react';
import React from 'react';

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: [], total: 0, isLoading: false, isError: false, error: null,
    isSeeding: false, refetch: vi.fn(),
    create: vi.fn(() => Promise.resolve({})),
    update: vi.fn(() => Promise.resolve({})),
    remove: vi.fn(() => Promise.resolve({})),
    createMut: { isPending: false }, updateMut: { isPending: false }, deleteMut: { isPending: false },
  }),
}));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({
  useRunArtifact: () => ({ mutateAsync: vi.fn(() => Promise.resolve({ ok: true, result: {} })), isPending: false }),
  useCreateArtifact: () => ({ mutateAsync: vi.fn(() => Promise.resolve({})), isPending: false }),
  useUpdateArtifact: () => ({ mutateAsync: vi.fn(() => Promise.resolve({})), isPending: false }),
}));

// A suite booking ~90 minutes from now, status booked — squarely
// inside the generator's 24h window.
const soon = new Date(Date.now() + 90 * 60000);
const pad = (n: number) => String(n).padStart(2, '0');
const SUITE_BOOKING = {
  id: 'bk_soon', client: 'Early Bird', service: 'Sunrise Cut', staff: 'Ana',
  date: `${soon.getFullYear()}-${pad(soon.getMonth() + 1)}-${pad(soon.getDate())}`,
  time: `${pad(soon.getHours())}:${pad(soon.getMinutes())}`,
  duration: 60, price: 50, status: 'booked', source: 'self-booking',
};
const lensRunImpl = vi.fn(async (_domain: string, action: string) => {
  if (action === 'bookingGridList') return { data: { ok: true, result: { bookings: [SUITE_BOOKING] }, error: null } };
  if (action === 'clientProfileList') return { data: { ok: true, result: { profiles: [] }, error: null } };
  return { data: { ok: true, result: { reminders: [], count: 0 }, error: null } };
});
vi.mock('@/lib/api/client', () => ({
  api: {
    get: vi.fn(() => Promise.resolve({ data: null })),
    post: vi.fn(() => Promise.resolve({ data: {} })),
    delete: vi.fn(() => Promise.resolve({ data: {} })),
    put: vi.fn(() => Promise.resolve({ data: {} })),
  },
  apiHelpers: { lens: { runDomain: vi.fn(() => Promise.resolve({ data: { ok: true, result: {} } })) } },
  lensRun: (...a: unknown[]) => lensRunImpl(...(a as [string, string])),
  isForbidden: () => false,
}));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensIdentity', () => ({ useLensIdentity: () => {} }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { username: 'tester' } }) }));
vi.mock('@/hooks/useRealtimeLens', () => ({
  useRealtimeLens: () => ({ latestData: null, alerts: [], insights: [], isLive: false, lastUpdated: null }),
}));
vi.mock('@/components/lens/RecentMineCard', () => ({ RecentMineCard: () => null }));
vi.mock('@/components/lens/AutoActionStrip', () => ({ AutoActionStrip: () => null }));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/components/lens/ManifestActionBar', () => ({ ManifestActionBar: () => null }));
vi.mock('@/components/lens/DraftedTextarea', () => ({ DraftedTextarea: () => null }));
vi.mock('@/components/lens/LiveIndicator', () => ({ LiveIndicator: () => null }));
vi.mock('@/components/lens/DTUExportButton', () => ({ DTUExportButton: () => null }));
vi.mock('@/components/lens/RealtimeDataPanel', () => ({ RealtimeDataPanel: () => null }));
vi.mock('@/components/services/ServicesFeed', () => ({ ServicesFeed: () => null }));
vi.mock('@/components/services/RevenueRetentionPanel', () => ({ RevenueRetentionPanel: () => null }));
vi.mock('@/components/services/BookingSuite', () => ({ BookingSuite: () => null }));
vi.mock('@/components/services/BookingActionDock', () => ({ BookingActionDock: () => null, EndOfDayClose: () => null }));
vi.mock('framer-motion', () => ({
  motion: new Proxy({}, { get: () => (props: Record<string, unknown>) => React.createElement('div', props, props.children as React.ReactNode) }),
  AnimatePresence: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
  useReducedMotion: () => false,
}));

import { ServicesWorkspace as ServicesLensPage } from '@/components/services/ServicesWorkspace';

beforeEach(() => { lensRunImpl.mockClear(); });

describe('services-007 — reminderGenerate reads both books', () => {
  it('the suite booking inside the window rides the generator payload', async () => {
    const { getAllByText, getByText } = render(<ServicesLensPage />);
    await act(async () => { fireEvent.click(getAllByText('Appointments')[0]); });
    await act(async () => { fireEvent.click(getByText(/Generate Reminders/)); });
    const call = lensRunImpl.mock.calls.find(c => c[1] === 'reminderGenerate');
    expect(call).toBeTruthy();
    const payload = (call![2] as { artifact: { data: { appointments: { client: string; date: string }[] } } }).artifact.data;
    const row = payload.appointments.find(a => a.client === 'Early Bird');
    expect(row).toBeTruthy();
    expect(row!.date).toBe(`${SUITE_BOOKING.date}T${SUITE_BOOKING.time}`);
  });
});

describe('services-007 — the generated headline reports created, not matched', () => {
  // B3's 2026-12-07 FAILING verdict (dossier L7730), reproduced by B8 on
  // live main 2026-12-09: a self-booking's auto-reminder already covers
  // it, so generation matches 1 but creates 0 — yet the panel reported
  // "1 Reminders Generated" on both runs. The server returns both numbers
  // (count = matched in the window, created = actually written, deduped);
  // the headline must be created. Red-first: before the fix the panel
  // shows count (1) and no already-scheduled note.
  const genResult = (created: number) => async (_domain: string, action: string) => {
    if (action === 'bookingGridList') return { data: { ok: true, result: { bookings: [SUITE_BOOKING] }, error: null } };
    if (action === 'clientProfileList') return { data: { ok: true, result: { profiles: [] }, error: null } };
    if (action === 'reminderGenerate') return { data: { ok: true, result: { reminders: [{ client: 'Early Bird', service: 'Sunrise Cut', date: `${SUITE_BOOKING.date}T${SUITE_BOOKING.time}` }], count: 1, created }, error: null } };
    return { data: { ok: true, result: { reminders: [], count: 0 }, error: null } };
  };

  it('a run that creates nothing reports 0, with the already-scheduled note', async () => {
    lensRunImpl.mockImplementation(genResult(0));
    const { getAllByText, getByText } = render(<ServicesLensPage />);
    await act(async () => { fireEvent.click(getAllByText('Appointments')[0]); });
    await act(async () => { fireEvent.click(getByText(/Generate Reminders/)); });
    const label = getByText('Reminders Generated');
    const num = label.parentElement?.querySelector('p.text-sm');
    expect(num?.textContent).toBe('0');
    expect(getByText(/1 already scheduled/)).toBeTruthy();
  });

  it('a run that creates the record still reports 1, with no already-scheduled note', async () => {
    lensRunImpl.mockImplementation(genResult(1));
    const { getAllByText, getByText, queryByText } = render(<ServicesLensPage />);
    await act(async () => { fireEvent.click(getAllByText('Appointments')[0]); });
    await act(async () => { fireEvent.click(getByText(/Generate Reminders/)); });
    const label = getByText('Reminders Generated');
    const num = label.parentElement?.querySelector('p.text-sm');
    expect(num?.textContent).toBe('1');
    expect(queryByText(/already scheduled/)).toBeNull();
  });
});
