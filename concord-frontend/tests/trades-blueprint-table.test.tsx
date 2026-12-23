// Blueprint Table: stage/stamp/action agree from server state; pins are
// unique per quote line; send is honest (nothing delivered); money off.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const calls: string[] = [];
let state: Record<string, unknown> = {};
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn((domain: string, action: string) => {
    calls.push(action);
    const map: Record<string, unknown> = {
      'quotes-list': { quotes: state.quotes || [] },
      'job-list': { jobs: state.jobs || [] },
      'invoices-list': { invoices: state.invoices || [] },
      'customer-list': { customers: [{ id: 'c1', name: 'Rivera' }] },
      'technicians-list': { technicians: [] },
      'pricebook-list': { items: [] },
      'change-order-list': { changeOrders: [] },
    };
    return Promise.resolve({ data: { ok: true, result: map[action] || {} } });
  }),
}));
vi.mock('next/link', () => ({ default: ({ href, children, ...p }: any) => <a href={href} {...p}>{children}</a> }));

import BlueprintTable, { stageFor } from '@/components/trades/BlueprintTable';

const quote = (status: string) => ({
  id: 'q1', customerId: 'c1', title: 'Kitchen refresh', status,
  lineItems: [
    { desc: 'Tiles', qty: 1, unitPrice: 840, source: 'Marketplace' },
    { desc: 'Worktop', qty: 1, unitPrice: 1250, source: 'ConKay design' },
    { desc: 'Lights', qty: 1, unitPrice: 420, source: 'Supplier list' },
  ],
  subtotal: 2510, taxRate: 0, tax: 0, total: 2510,
});

describe('Blueprint Table', () => {
  beforeEach(() => { calls.length = 0; state = {}; window.history.replaceState(null, '', '/lenses/trades'); });

  it('stage derives from server state only', () => {
    expect(stageFor(quote('draft') as any, null, null)).toBe(1);
    expect(stageFor(quote('sent') as any, null, null)).toBe(2);
    expect(stageFor(quote('accepted') as any, { status: 'unassigned', scheduledFor: null } as any, null)).toBe(3);
    expect(stageFor(quote('accepted') as any, { status: 'on-site', scheduledFor: '2026-12-23T09:00' } as any, null)).toBe(4);
    expect(stageFor(quote('accepted') as any, { status: 'invoiced', scheduledFor: 'x' } as any, { id: 'i1' } as any)).toBe(5);
  });

  it('draft quote: unique pins 1-3, no APPROVED stamp, honest send', async () => {
    state = { quotes: [quote('draft')] };
    render(<BlueprintTable />);
    await waitFor(() => expect(screen.getByLabelText('Takeoff pin 1: Tiles')).toBeTruthy());
    expect(screen.getByLabelText('Takeoff pin 2: Worktop')).toBeTruthy();
    expect(screen.getByLabelText('Takeoff pin 3: Lights')).toBeTruthy();
    expect(screen.queryByLabelText('Approved stamp')).toBeNull();
    expect(screen.getByRole('button', { name: /Mark quote sent/ })).toBeTruthy();
    expect(screen.getByText(/Nothing is delivered/)).toBeTruthy();
    expect(screen.getAllByText('Marketplace').length).toBeGreaterThan(0);
  });

  it('accepted quote: APPROVED stamp shows, next is schedule', async () => {
    state = {
      quotes: [{ ...quote('accepted'), jobId: 'j1' }],
      jobs: [{ id: 'j1', number: 'JOB-00001', customerId: 'c1', customerName: 'Rivera', description: 'Kitchen refresh', status: 'unassigned', scheduledFor: null, assignedTech: null, quoteId: 'q1', lineItems: quote('accepted').lineItems, estimateTotal: 2510 }],
    };
    render(<BlueprintTable />);
    await waitFor(() => expect(screen.getByLabelText('Approved stamp')).toBeTruthy());
    expect(screen.getByRole('button', { name: /Schedule job/ })).toBeTruthy();
    expect(screen.getByText(/payments not open yet/)).toBeTruthy();
  });

  it('rooms switch and stay in the URL', async () => {
    state = { quotes: [quote('draft')] };
    render(<BlueprintTable />);
    await waitFor(() => expect(screen.getByText('Kitchen refresh')).toBeTruthy());
    fireEvent.click(screen.getAllByRole('button', { name: /Kits/ })[0]);
    await waitFor(() => expect(screen.getByText(/calculators and code references/)).toBeTruthy());
    expect(window.location.search).toContain('room=kits');
  });
});
