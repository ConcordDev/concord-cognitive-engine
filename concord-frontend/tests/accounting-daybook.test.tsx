/**
 * Day Book pins: rooms once, currency unset until stated, unbalanced
 * posting disabled with difference named, reconcile suggestion needs
 * confirmation, tax pack is a checklist not filing/advice, and no
 * payment/checkout/filing affordances anywhere.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const calls: Array<{ action: string; input: Record<string, unknown> }> = [];
const overview = {
  settings: { currency: null, taxLabel: null, bookName: null },
  lockedThrough: null, periods: [],
  accounts: [
    { id: 'acct_1000', code: '1000', name: 'Cash', category: 'asset', archived: false, balance: 75, normalBalance: 75 },
    { id: 'acct_4000', code: '4000', name: 'Sales Revenue', category: 'revenue', archived: false, balance: -75, normalBalance: 75 },
    { id: 'acct_6000', code: '6000', name: 'Office Expense', category: 'expense', archived: false, balance: 0, normalBalance: 0 },
  ],
  entries: [{
    id: 'je1', number: 'JE-00001', date: '2026-01-10', memo: 'TEST sale', source: 'daybook', sourceId: null,
    status: 'posted', totalDebit: 75, totalCredit: 75,
    lines: [
      { accountId: 'acct_1000', accountCode: '1000', accountName: 'Cash', debit: 75, credit: 0, memo: '' },
      { accountId: 'acct_4000', accountCode: '4000', accountName: 'Sales Revenue', debit: 0, credit: 75, memo: '' },
    ],
  }],
  entryTotal: 1,
  bankTxns: [{ id: 'bt1', number: 'BT-000001', date: '2026-01-11', description: 'TEST sale deposit', amount: 75, bankRef: 's1', source: 'statement-import', accountId: null, matchedEntryId: null, status: 'unmatched' }],
  reconcile: { matched: 0, unmatched: 1, total: 1, pct: 0 },
  invoices: [], bills: [], expenses: [], taxCodes: [], audit: [],
  financePending: 0, tradesPending: 0,
};
const report = {
  period: { start: '2026-01-01', end: '2026-01-31' }, currency: null,
  openingCash: 0, moneyIn: 75, moneyOut: 0, whatsLeft: 75, closingCash: 75,
  revenue: 75, cogs: 0, expenses: 0, grossProfit: 75, netIncome: 75,
  expensePctOfRevenue: 0, netMarginPct: 100, entryCount: 1,
  lines: [], basis: 'Computed from posted journal entries only.',
};
const suggest = {
  suggestions: [{ txnId: 'bt1', entryId: 'je1', entryNumber: 'JE-00001', amount: 75, txnDate: '2026-01-11', entryDate: '2026-01-10', daysApart: 1, basis: 'exact amount and sign; 1 day(s) apart' }],
  progress: { matched: 0, unmatched: 1, total: 1, pct: 0 },
  note: 'Suggestions only — nothing is matched until you confirm.',
};
const taxPack = {
  year: 2026, currency: null, taxLabel: null, gathered: 1, missing: 1, recordedSalesTaxPayable: 0,
  disclaimer: 'A gathered/missing checklist from your own records — not tax filing, not tax advice, and not an estimate of tax owed.',
  items: [
    { key: 'journal', label: 'Journal entries for the year', count: 1, detail: '1 posted entry dated in 2026', status: 'gathered', note: null },
    { key: 'receipts', label: 'Receipts / supporting documents', count: 0, detail: 'Mark gathered when your receipt folder is complete', status: 'missing', note: null },
  ],
};

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_domain: string, action: string, input: Record<string, unknown> = {}) => {
    calls.push({ action, input });
    const results: Record<string, unknown> = {
      'daybook-overview': overview,
      'reports-summary': report,
      'reconcile-suggest': suggest,
      'tax-pack': taxPack,
      'reconcile-confirm': { txn: { ...overview.bankTxns[0], matchedEntryId: 'je1', status: 'matched' }, progress: { matched: 1, unmatched: 0, total: 1, pct: 100 } },
    };
    return { data: { ok: true, result: results[action] ?? {}, error: null } };
  }),
}));

import DayBook from '@/components/accounting/DayBook';

beforeEach(() => { calls.length = 0; });

describe('Accounting Day Book', () => {
  it('rooms appear once; currency unset is stated, no locale assumed', async () => {
    render(<DayBook />);
    await screen.findByText(/Currency not set/);
    for (const label of ['Books', 'Entries', 'Reconcile', 'Reports', 'Tax Pack']) {
      expect(screen.getAllByRole('button', { name: new RegExp(`^${label}`) })).toHaveLength(1);
    }
    expect(screen.getByText(/no payments, fees, filing or advice/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /pay now|checkout|file taxes|submit return/i })).toBeNull();
  });

  it('entry spread shows aligned debit/credit totals; unbalanced form names difference and disables posting', async () => {
    render(<DayBook />);
    await screen.findByText('JE-00001');
    expect(screen.getAllByText('Debit').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('Credit').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('75.00').length).toBeGreaterThanOrEqual(2);
    const post = screen.getByRole('button', { name: 'Post entry' });
    expect(post).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Account', { selector: '#db-line-acct-0' }), { target: { value: 'acct_1000' } });
    fireEvent.change(screen.getByLabelText('Debit', { selector: '#db-line-dr-0' }), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText('Account', { selector: '#db-line-acct-1' }), { target: { value: 'acct_4000' } });
    fireEvent.change(screen.getByLabelText('Credit', { selector: '#db-line-cr-1' }), { target: { value: '90' } });
    expect(await screen.findByText(/Unbalanced — difference 10\.00/)).toBeInTheDocument();
    expect(post).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Credit', { selector: '#db-line-cr-1' }), { target: { value: '100' } });
    await waitFor(() => expect(post).not.toBeDisabled());
  });

  it('reconcile suggestion does not match until confirmed', async () => {
    render(<DayBook />);
    await screen.findByText(/Currency not set/);
    fireEvent.click(screen.getByRole('button', { name: /^Reconcile/ }));
    expect(await screen.findByText(/Suggestions match exact amount and sign only/)).toBeInTheDocument();
    expect(calls.some((c) => c.action === 'reconcile-confirm')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: /Confirm match/ }));
    await waitFor(() => expect(calls.some((c) => c.action === 'reconcile-confirm'
      && c.input.txnId === 'bt1' && c.input.entryId === 'je1')).toBe(true));
  });

  it('tax pack reads as checklist with not-filing/not-advice disclaimer', async () => {
    render(<DayBook />);
    await screen.findByText(/Currency not set/);
    fireEvent.click(screen.getByRole('button', { name: /^Tax Pack/ }));
    expect(await screen.findByText(/not tax filing, not tax advice/)).toBeInTheDocument();
    expect(screen.getByText(/1 gathered · 1 missing/)).toBeInTheDocument();
    expect(screen.queryByText(/tax owed estimate/i)).toBeNull();
  });
});
