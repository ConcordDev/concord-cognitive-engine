/**
 * Retainers and expenses, driven the way a consultant uses them. The fake
 * server keeps what is sent to it, so every row on screen after an action is
 * the server's answer rather than the page's guess.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRunMock(...a) }));

import { RetainerManager } from '@/components/consulting/RetainerManager';
import { ExpenseTracker } from '@/components/consulting/ExpenseTracker';

type Row = Record<string, unknown> & { id: string };
const ok = (result: unknown) => ({ data: { ok: true, result } });
const show = (node: React.ReactNode) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>,
);
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const sent = (action: string) => lensRunMock.mock.calls.filter((c) => c[1] === action).map((c) => c[2]);

beforeEach(() => lensRunMock.mockReset());

describe('Retainers', () => {
  let rows: (Row & { periods: Row[] })[];
  beforeEach(() => {
    rows = [{ id: 'r1', label: 'Advisory', client: 'Acme', monthlyAmount: 2000, cadence: 'monthly', includedHours: 10, nextBillDate: '2027-01-01', status: 'active', periods: [] }];
    lensRunMock.mockImplementation(async (_d: string, action: string, p: Record<string, unknown>) => {
      if (action === 'retainer-create') rows.push({ id: 'r2', nextBillDate: '2027-01-01', status: 'active', periods: [], label: 'New', client: '', cadence: '', monthlyAmount: 0, includedHours: 0, ...p });
      if (action === 'retainer-update') rows = rows.map((r) => (r.id === p.id ? { ...r, status: String(p.status) } : r));
      if (action === 'retainer-delete') rows = rows.filter((r) => r.id !== p.id);
      if (action === 'retainer-bill') {
        const used = Number(p.hoursUsed);
        rows[0].periods.push({ id: 'b1', amount: 2000, hoursUsed: used, includedHours: 10, overageHours: used - 10, billedAt: '2026-12-01', status: 'billed', invoiceNumber: 'INV-7' });
      }
      return ok({ retainers: rows.map((r) => ({ ...r })), mrr: 2000 });
    });
  });

  it('creates one, after refusing a form with no client or amount', async () => {
    show(<RetainerManager />);
    fireEvent.click(await screen.findByRole('button', { name: 'New Retainer' }));
    fireEvent.click(screen.getByText('Create'));
    expect(await screen.findByText('Client and amount required')).toBeTruthy();
    expect(sent('retainer-create')).toEqual([]);
    type(screen.getByPlaceholderText('Client'), 'Birch Ltd');
    type(screen.getByPlaceholderText('Label (optional)'), 'Quarterly review');
    type(screen.getByPlaceholderText('Amount per period ($)'), '4500');
    type(screen.getByLabelText('Billing cadence'), 'quarterly');
    type(screen.getByPlaceholderText('Included hours per period'), '12');
    fireEvent.click(screen.getByText('Create'));
    expect(await screen.findByText('Quarterly review')).toBeTruthy();
    expect(sent('retainer-create')[0]).toMatchObject({ client: 'Birch Ltd', monthlyAmount: 4500, cadence: 'quarterly', includedHours: 12 });
    expect(screen.queryByPlaceholderText('Client')).toBeNull();
  });

  it('bills a period and shows the overage and the invoice it made', async () => {
    show(<RetainerManager />);
    fireEvent.click(await screen.findByText('Advisory'));
    expect(screen.getByText('No billing periods yet.')).toBeTruthy();
    type(screen.getByPlaceholderText('hours used'), '14');
    fireEvent.click(screen.getByRole('button', { name: 'Bill Period' }));
    expect(await screen.findByText(/4h overage/)).toBeTruthy();
    expect(screen.getByText(/Invoice INV-7/)).toBeTruthy();
    expect(sent('retainer-bill')).toEqual([{ id: 'r1', hoursUsed: 14 }]);
    expect((screen.getByPlaceholderText('hours used') as HTMLInputElement).value).toBe('');
  });

  it('pauses, resumes, and deletes only after the second click', async () => {
    show(<RetainerManager />);
    fireEvent.click(await screen.findByRole('button', { name: 'Toggle status' }));
    expect(await screen.findByText('paused')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Toggle status' }));
    expect(await screen.findByText('active')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delete retainer Advisory' }));
    expect(sent('retainer-delete')).toEqual([]);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm delete retainer Advisory' }));
    expect(await screen.findByText('No retainers yet.')).toBeTruthy();
  });
});

describe('Expenses', () => {
  let rows: Row[];
  const engagements = [{ id: 'e1', name: 'Rollout' }];
  beforeEach(() => {
    rows = [{ id: 'x1', description: 'Train', category: 'travel', amount: 80, date: '2026-12-01', status: 'pending', engagementId: 'e1', engagementName: 'Rollout', reimbursable: true, billable: false }];
    lensRunMock.mockImplementation(async (_d: string, action: string, p: Record<string, unknown>) => {
      if (action === 'expense-create') rows.push({ id: 'x2', date: '2026-12-02', status: 'pending', engagementName: 'Rollout', ...p });
      if (action === 'expense-update') rows = rows.map((r) => (r.id === p.id ? { ...r, status: p.status } : r));
      if (action === 'expense-delete') rows = rows.filter((r) => r.id !== p.id);
      const sum = (f: (r: Row) => unknown) => rows.filter(f).reduce((a, r) => a + Number(r.amount), 0);
      return ok({ expenses: rows.map((r) => ({ ...r })), total: sum(() => true), reimbursable: sum((r) => r.reimbursable), billable: sum((r) => r.billable), approved: sum((r) => r.status === 'approved') });
    });
  });

  it('adds one with its flags, after refusing an incomplete form', async () => {
    show(<ExpenseTracker engagements={engagements} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Engagement, description and amount are required')).toBeTruthy();
    expect(sent('expense-create')).toEqual([]);
    type(screen.getByLabelText('Engagement'), 'e1');
    type(screen.getByPlaceholderText('description'), 'Hotel');
    type(screen.getByPlaceholderText('category'), 'lodging');
    type(screen.getByPlaceholderText('$ amount'), '220');
    fireEvent.click(screen.getByLabelText('reimb.'));
    fireEvent.click(screen.getByLabelText('billable to client'));
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Hotel')).toBeTruthy();
    expect(sent('expense-create')).toEqual([{ engagementId: 'e1', description: 'Hotel', category: 'lodging', amount: 220, reimbursable: false, billable: true }]);
    expect(screen.getByText('$300')).toBeTruthy();
    expect((screen.getByPlaceholderText('description') as HTMLInputElement).value).toBe('');
  });

  it('keeps the form and shows the reason when the server refuses', async () => {
    const serve = lensRunMock.getMockImplementation()!;
    lensRunMock.mockImplementation(async (...a: unknown[]) => (a[1] === 'expense-create' ? { data: { ok: false, error: 'Amount must be positive' } } : serve(...a)));
    show(<ExpenseTracker engagements={engagements} />);
    type(await screen.findByLabelText('Engagement'), 'e1');
    type(screen.getByPlaceholderText('description'), 'Hotel');
    type(screen.getByPlaceholderText('$ amount'), '-5');
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Amount must be positive')).toBeTruthy();
    expect((screen.getByPlaceholderText('description') as HTMLInputElement).value).toBe('Hotel');
  });

  it('approves, reimburses, and then offers nothing further', async () => {
    show(<ExpenseTracker engagements={engagements} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Advance status' }));
    expect(await screen.findByText('approved')).toBeTruthy();
    expect(screen.queryByText('reject')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Advance status' }));
    expect(await screen.findByText('reimbursed')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Advance status' })).toBeNull();
  });

  it('rejects, and deletes only after the second click', async () => {
    show(<ExpenseTracker engagements={engagements} />);
    fireEvent.click(await screen.findByText('reject'));
    expect(await screen.findByText('rejected')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delete expense Train' }));
    expect(sent('expense-delete')).toEqual([]);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm delete expense Train' }));
    await waitFor(() => expect(screen.getByText('No expenses logged.')).toBeTruthy());
  });
});
