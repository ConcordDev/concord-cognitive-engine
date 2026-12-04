/// <reference types="@testing-library/jest-dom/vitest" />
// Pin for FIX-events-006 (Pair 3, Review 5 filing): on the leg
// exercised to its discriminating step, the registration selection
// step showed no total anywhere — the tier's unit price sat inside
// the dropdown's option text and nothing ever multiplied it by the
// quantity. The form now reads the selection's total live
// (price × qty, with its unpaid/comped status). Harness mirrors the
// events panels coverage mocks.
//
// Run: ./node_modules/.bin/vitest run tests/events-registration-total-006.test.tsx

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

const TIER = { id: 'ti1', name: 'General', price: 50, quantity: 100, sold: 40, description: 'GA', perks: 'Entry', saleStart: null, saleEnd: null, remaining: 60, soldOut: false, revenue: 2000 };
const EVT = { id: 'ev1', name: 'Summit', type: 'conference', date: '2026-06-01', venue: 'Hall A', budget: 20000, status: 'planning', taskCount: 3, doneTaskCount: 1, vendorCost: 4000 };
const lensRunMock = vi.fn();
function resultFor(action: string): unknown {
  switch (action) {
    case 'event-list': return { events: [EVT] };
    case 'events-dashboard': return { totalEvents: 1, upcoming: 1, totalBudget: 20000, openTasks: 0 };
    case 'event-detail': return { event: { ...EVT, guestCount: 0, tasks: [], vendors: [], budgetLines: [], publicPage: null }, budgetRemaining: 20000 };
    case 'tier-list': return { tiers: [TIER], totalRevenue: 2000, totalSold: 40, totalCapacity: 100 };
    case 'registration-list': return { registrations: [], totalTickets: 0, capacity: 100, revenue: 0, capacityPct: 0, checkedInCount: 0 };
    default: return { ok: true };
  }
}
vi.mock('@/lib/api/client', () => ({
  lensRun: (...a: unknown[]) => lensRunMock(...a),
  api: { get: vi.fn(async () => ({ data: {} })), post: vi.fn(async () => ({ data: {} })) },
  apiHelpers: { lens: { runDomain: vi.fn(async () => ({ data: { ok: true, result: {} } })), list: vi.fn(async () => ({ data: { artifacts: [], total: 0 } })) } },
}));
vi.mock('@/lib/public-lookup', () => ({ publicLookup: vi.fn(async () => ({ events: [] })), carryLookupMeta: vi.fn(), lookupMeta: () => null }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: () => <button>save-as-dtu</button> }));
vi.mock('@/components/common/LookupNotice', () => ({ LookupNotice: () => <div>lookup notice</div> }));
vi.mock('framer-motion', () => {
  const cache: Record<string, unknown> = {};
  return {
    useReducedMotion: () => false,
    MotionConfig: ({ children }: { children?: React.ReactNode }) => children,
    motion: new Proxy({}, {
      get: (_t, prop: string) => {
        if (!cache[prop]) cache[prop] = (p: Record<string, unknown>) => React.createElement('div', p, p.children as React.ReactNode);
        return cache[prop];
      },
    }),
    AnimatePresence: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
  };
});

import { EventOps } from '@/components/events/EventOps';

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });

beforeEach(() => {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation(async (...a: unknown[]) => {
    const opts = a[2] as { input?: { action?: string } } | undefined;
    const action = (a[1] as string) || opts?.input?.action || '';
    return { data: { ok: true, result: resultFor(String(action)), error: null } };
  });
});
afterEach(() => cleanup());

describe('events-006 — the registration selection step shows a total', () => {
  it('tier + quantity read a live total', async () => {
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><EventOps /></QueryClientProvider>);
    await settle();
    const summit = await screen.findByText('Summit');
    fireEvent.click(summit);
    await settle();
    const tab = screen.getAllByRole('button').find((b) => /attendees/i.test(b.textContent || ''));
    expect(tab).toBeTruthy();
    fireEvent.click(tab!);
    await settle();
    const select = document.querySelector('select') as HTMLSelectElement;
    expect(select).toBeTruthy();
    fireEvent.change(select, { target: { value: 'ti1' } });
    await settle();
    expect(screen.getByText(/Total:/)).toBeInTheDocument();
    expect(screen.getByText('$50')).toBeInTheDocument();
    const qty = document.querySelector('input[type="number"]') as HTMLInputElement;
    fireEvent.change(qty, { target: { value: '3' } });
    await settle();
    expect(screen.getByText('$150')).toBeInTheDocument();
    expect(screen.getByText(/for 3 × General/)).toBeInTheDocument();
  });
});
