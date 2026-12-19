/** Home step 11 (dossier 16, 17, 18): next due date for repeating bills; split mode and the minus sign. */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import React from 'react';
import { nextDueDate } from '@/components/household/household-math';

const calls: Array<[string, Record<string, unknown>]> = [];
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_d: string, name: string, p: Record<string, unknown>) => {
    calls.push([name, p]);
    if (name === 'expense-list') return { data: { ok: true, result: { expenses: [], total: 0 } } };
    if (name === 'expense-balances') return { data: { ok: true, result: { balances: [{ person: 'B', net: -45 }], transfers: [], unsettledExpenses: 1 } } };
    return { data: { ok: true, result: {} } };
  }),
}));
import { ExpenseSplitter } from '@/components/household/ExpenseSplitter';

describe('repeating bills', () => {
  it('rent due 2026-12-20 monthly is next due 2027-01-20; month end stays in the month', () => {
    expect(nextDueDate('2026-12-20', 'monthly')).toBe('2027-01-20');
    expect(nextDueDate('2026-01-31', 'monthly')).toBe('2026-02-28');
    expect(nextDueDate('2026-12-20', 'weekly')).toBe('2026-12-27');
    expect(nextDueDate('2026-12-20', 'yearly')).toBe('2027-12-20');
  });
});

describe('ExpenseSplitter', () => {
  it('shows a real minus sign and sends the split mode with per-person numbers', async () => {
    render(<ExpenseSplitter />);
    await waitFor(() => expect(screen.getByText(/B: −\$45\.00/)).toBeInTheDocument());
    fireEvent.change(screen.getByPlaceholderText('Description'), { target: { value: 'Groceries' } });
    fireEvent.change(screen.getByPlaceholderText('Amount'), { target: { value: '90' } });
    fireEvent.change(screen.getByPlaceholderText('Paid by'), { target: { value: 'A' } });
    fireEvent.change(screen.getByPlaceholderText('Split among (comma-sep)'), { target: { value: 'A, B' } });
    fireEvent.change(screen.getByLabelText('How to split'), { target: { value: 'shares' } });
    fireEvent.change(screen.getByPlaceholderText(/Shares for each person/), { target: { value: '2, 1' } });
    fireEvent.click(screen.getByRole('button', { name: /Add/ }));
    await waitFor(() => expect(calls.some(([n, p]) => n === 'expense-add' && p.splitMode === 'shares' && (p.splits as Record<string, number>).A === 2)).toBe(true));
  });
});
