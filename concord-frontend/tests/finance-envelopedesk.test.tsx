/**
 * Finance — The Envelope Desk (Tier 2, money off): honesty pins.
 *  - no money moves / not advice line; rooms once
 *  - Assets − Debts = Net worth reconciles on screen
 *  - envelope Planned/Spent/Remaining reconcile, fill from records
 *  - no buy/sell/trade/checkout/pay-bill buttons; "Record paid" only
 *  - manifest: REAL_WORKSPACE, no trade/simulate actions, no ticker copy
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import EnvelopeDesk from '@/components/finance/EnvelopeDesk';
import { LENS_MANIFESTS } from '@/lib/lenses/manifest';

function setBackend(overrides: Record<string, unknown> = {}) {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation((_domain: string, action: string) => {
    const ok = (result: unknown) => Promise.resolve({ data: { ok: true, result, error: null } });
    if (action in overrides) return ok(overrides[action]);
    switch (action) {
      case 'accounts-list': return ok({
        count: 2, totalAssets: 1250.5, totalLiabilities: 250, netWorth: 1000.5,
        accounts: [
          { id: 'a1', institution: 'TEST Bank', name: 'Everyday', kind: 'checking', balance: 1250.5, mask: null, status: 'manual' },
          { id: 'a2', institution: 'TEST Card Co', name: 'Card', kind: 'credit', balance: -250, mask: null, status: 'manual' },
        ],
      });
      case 'envelopes-list': return ok({
        month: '2026-12', monthlyIncome: 5000,
        envelopes: [{ id: 'e1', category: 'Groceries', monthlyTarget: 600, planned: 600, spentThisMonth: 123.45, remaining: 476.55, spentBasis: 'recorded transactions in 2026-12 categorised Groceries' }],
      });
      case 'bills-list': return ok({ bills: [{ id: 'b1', name: 'TEST Electric', amount: 120, dueDay: 15, cadence: 'monthly', paidThisCycle: false, autopay: false }] });
      case 'bill-reminders': return ok({ reminders: [] });
      case 'goals-list': return ok({ goals: [{ id: 'g1', name: 'TEST Trip', target: 1200, saved: 0, monthlyContribution: 100, remaining: 1200, monthsAtRate: 12, progressPct: 0, contributionCount: 0, lastContributionAt: null, onTrack: null }] });
      case 'holdings-list': return ok({ holdings: [], totalValue: 0 });
      case 'transactions-list': return ok({
        transactions: [{ id: 't1', date: '2026-12-10', description: 'TEST Market', amount: -123.45, category: 'Groceries', pending: false, source: 'manual', sourceLabel: 'Manual record' }],
        count: 1, totalSpend: 123.45, totalIncome: 0,
      });
      case 'plaid-status': return ok({
        configured: false, sandbox: false, environment: null, items: [], audit: [],
        missing: ['PLAID_CLIENT_ID', 'PLAID_SECRET', 'PLAID_ENV', 'CONCORD_FINANCE_ENCRYPTION_KEY'],
        consent: 'Read-only: Concord reads balances and transactions through Plaid. Your bank password goes to Plaid, never to Concord. Concord cannot move money, pay bills, or trade. Disconnect and delete imported data any time.',
        webhooks: 'Webhooks are not wired yet; sync happens when you open Finance or tap Sync now.',
      });
      case 'finance-insights': return ok({
        insights: [{
          kind: 'envelope-near-limit', title: 'Groceries envelope is near its plan',
          detail: '$123.45 of $600.00 planned is spent on recorded transactions.',
          basis: 'recorded transactions categorised Groceries in 2026-12', records: [{ category: 'Groceries', planned: 600, spent: 123.45 }],
        }],
        disclaimer: 'From recorded and linked data only. Estimates show their basis; this is not financial advice and nothing here moves money.',
      });
      // Real server shapes (server/domains/finance.js) — not invented ones.
      case 'cashflow-sankey': return ok({
        income: 1000, totalSpend: 123.45, netCashFlow: 876.55, shortfall: 0, transactionCount: 2,
        basis: 'All recorded transactions.', month: null,
        nodes: [{ id: 'income', label: 'Income' }, { id: 'spending', label: 'Spending' }, { id: 'cat:Groceries', label: 'Groceries' }],
        links: [{ source: 'income', target: 'spending', value: 123.45 }, { source: 'spending', target: 'cat:Groceries', value: 123.45 }],
      });
      case 'monthly-trend': return ok({ series: [{ month: '2026-12', income: 1000, spend: 123.45, net: 876.55, savingsRate: 87.7 }], avgMonthlySpend: 123.45, avgMonthlyIncome: 1000, avgNet: 876.55 });
      case 'weekly-commentary': return ok({
        text: 'From 1 recorded transaction(s), 2026-12-17 to 2026-12-23: $123.45 spent and $0.00 recorded in. Figures are from your records only — not financial advice.',
        startDate: '2026-12-17', endDate: '2026-12-23', totalSpent: 123.45, totalIncome: 0, net: -123.45, transactionCount: 1,
        basis: 'Recorded transactions in the 7-day window only; caller-supplied totals are ignored.', source: 'recorded-ledger',
      });
      case 'rollover-rules-list': return ok({ rules: [] });
      case 'receipt-list': return ok({ receipts: [{ id: 'r1', citedDtuId: 'TEST-DTU-1', amount: 25, source: 'wallet-request', batchId: 'TEST-BATCH', sourceId: 'TEST-REQ', counterparty: 'TEST', note: 'walk receipt', recordedAt: '2026-12-20T00:00:00Z' }], count: 1 });
      case 'net-worth-history': return ok({ snapshots: [], total: 0 });
      case 'rules-list': return ok({ rules: [] });
      case 'spending-insights': return ok({ trends: [] });
      case 'household-get': return ok({ household: null });
      case 'subscriptions-detect': return ok({ subscriptions: [{
        id: 's1', merchant: 'TEST Stream', monthlyAmount: 15, chargeAmount: 15, cadence: 'monthly',
        occurrences: 2, lastChargedAt: '2026-12-01', nextEstimated: '2027-01-01', category: 'Subscriptions', status: 'active',
        evidence: [
          { date: '2026-11-01', description: 'TEST Stream', amount: -15 },
          { date: '2026-12-01', description: 'TEST Stream', amount: -15 },
        ],
      }] });
      case 'credit-score-report': return ok({ history: [], latest: null });
      case 'recurring-list': return ok({ plans: [] });
      default: return Promise.resolve({ data: { ok: false, result: null, error: `unexpected ${action}` } });
    }
  });
}
beforeEach(() => setBackend());

describe('envelope desk — money off', () => {
  it('honesty line, rooms once, net worth reconciles, envelope reconciles', async () => {
    render(<EnvelopeDesk />);
    expect(await screen.findByText(/No money moves here/)).toBeInTheDocument();
    expect(screen.getByText(/not financial advice/)).toBeInTheDocument();
    for (const room of ['Overview', 'Budgets', 'Bills', 'Goals', 'Investments', 'Subscriptions', 'Estimates']) {
      expect(screen.getAllByRole('button', { name: new RegExp(`^${room}$`) })).toHaveLength(1);
    }
    expect(await screen.findByText('$1,250.50 − $250.00 = $1,000.50')).toBeInTheDocument();
    expect(screen.getByText(/An envelope fills only from recorded transactions/)).toBeInTheDocument();
    expect(screen.getAllByText('$123.45').length).toBeGreaterThan(0);
    // Refinement removed the duplicate ledger-row remaining figure; the
    // envelope hero is the one remaining number (Planned/Spent sit below it).
    expect(screen.getAllByText('$476.55')).toHaveLength(1);
    expect(screen.getByText(/1 recorded transaction\(s\) in this envelope/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Export transactions CSV/ })).toBeInTheDocument();
    expect(screen.queryByText(/Simulated/)).toBeNull();
    expect(screen.queryByRole('button', { name: /buy|sell|trade|checkout|pay bill/i })).toBeNull();
  });

  it('bills room records paid, never pays; goals claim no on-track from a plan', async () => {
    render(<EnvelopeDesk />);
    await screen.findByText(/No money moves here/);
    fireEvent.click(screen.getByRole('button', { name: /^Bills$/ }));
    expect(await screen.findByRole('button', { name: /Record paid/ })).toBeInTheDocument();
    expect(screen.getByText(/sends no payment/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Goals$/ }));
    expect(await screen.findByText(/No contributions recorded yet/)).toBeInTheDocument();
    expect(screen.queryByText(/On track/)).toBeNull();
  });

  it('estimates room starts empty and labels estimates not advice', async () => {
    render(<EnvelopeDesk />);
    await screen.findByText(/No money moves here/);
    fireEvent.click(screen.getByRole('button', { name: /^Estimates$/ }));
    expect((await screen.findAllByText(/Estimates only/)).length).toBeGreaterThan(0);
    // Scenario A and B return fields both start empty — no assumed return.
    for (const el of screen.getAllByLabelText(/Expected return/)) {
      expect((el as HTMLInputElement).value).toBe('');
    }
    expect((screen.getByLabelText(/^Wages/) as HTMLInputElement).value).toBe('');
  });

  it('plaid not configured: honest state, env names only, no fake connect, manual still works', async () => {
    render(<EnvelopeDesk />);
    expect(await screen.findByText(/Account linking is not set up on this server yet/)).toBeInTheDocument();
    for (const name of ['PLAID_CLIENT_ID', 'PLAID_SECRET', 'CONCORD_FINANCE_ENCRYPTION_KEY']) {
      expect(screen.getByText(name)).toBeInTheDocument();
    }
    expect(screen.getByText(/Your bank password goes to Plaid, never to Concord/)).toBeInTheDocument();
    expect(screen.getByText(/manual records and manual import below still work fully/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Connect a bank/ })).toBeNull();
    expect(document.body.textContent).not.toMatch(/access_token|public_token|link-sandbox/);
  });

  it('insights render with basis, record count and not-advice disclaimer', async () => {
    render(<EnvelopeDesk />);
    expect(await screen.findByText('Groceries envelope is near its plan')).toBeInTheDocument();
    expect(screen.getByText(/Basis: recorded transactions categorised Groceries in 2026-12 · 1 record\(s\) behind this/)).toBeInTheDocument();
    expect(screen.getByText(/this is not financial advice and nothing here moves money/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/you should|guaranteed/i);
  });

  it('configured sandbox plaid: consent + sandbox label + linked account provenance, no tokens shown', async () => {
    setBackend({
      'plaid-status': {
        configured: true, sandbox: true, environment: 'sandbox', missing: [],
        consent: 'Read-only: Concord reads balances and transactions through Plaid. Your bank password goes to Plaid, never to Concord. Concord cannot move money, pay bills, or trade. Disconnect and delete imported data any time.',
        webhooks: 'Webhooks are not wired yet; sync happens when you open Finance or tap Sync now.',
        items: [{
          id: 'item-local-1', institutionName: 'TEST Sandbox Bank', environment: 'sandbox', status: 'active',
          lastSyncAt: '2026-12-23T12:00:00Z', lastError: null,
          accounts: [{ id: 'acct1', name: 'TEST Checking', kind: 'checking', accountType: 'depository', accountSubtype: 'checking', mask: '1234', balance: 500, availableBalance: 480, creditLimit: null, balanceAsOf: '2026-12-23T12:00:00Z', provider: 'plaid' }],
        }],
        audit: [{ at: '2026-12-23T12:00:00Z', event: 'link', institutionName: 'TEST Sandbox Bank', environment: 'sandbox' }],
      },
    });
    render(<EnvelopeDesk />);
    expect(await screen.findByText(/Sandbox mode: this server is configured for Plaid test institutions/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Connect a bank with Plaid \(sandbox test institution\)/ })).toBeInTheDocument();
    expect(screen.getAllByText(/TEST Sandbox Bank/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Linked account via Plaid/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Sync now/ })).toBeInTheDocument();
    expect(screen.getByText(/Delete my linked financial data/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/access_token|public_token|enc:fin1/);
    expect(screen.queryByRole('button', { name: /buy|sell|trade|checkout|pay bill/i })).toBeNull();
  });

  it('budgets room: cashflow, weekly, trend, receipts, rollover, manual import, tx search', async () => {
    render(<EnvelopeDesk />);
    await screen.findByText(/No money moves here/);
    fireEvent.click(screen.getByRole('button', { name: /^Budgets$/ }));
    expect(await screen.findByText('Cashflow from recorded transactions')).toBeInTheDocument();
    expect(screen.getByText(/Last 7 days, recorded only/)).toBeInTheDocument();
    expect(screen.getByText(/Monthly trend — recorded/)).toBeInTheDocument();
    expect(screen.getByText('TEST-DTU-1')).toBeInTheDocument();
    expect(screen.getByText('Envelope rollover rules')).toBeInTheDocument();
    expect(screen.getByText(/This is not a bank sync and asks for no credentials/)).toBeInTheDocument();
    expect(screen.getByLabelText('Search transactions')).toBeInTheDocument();
    expect(screen.getByText(/1 of 1 shown/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Search transactions'), { target: { value: 'no-such-thing' } });
    expect(await screen.findByText(/No recorded transactions match that search\/filter/)).toBeInTheDocument();
  });

  it('subscriptions show the exact recorded charges as evidence', async () => {
    render(<EnvelopeDesk />);
    await screen.findByText(/No money moves here/);
    fireEvent.click(screen.getByRole('button', { name: /^Subscriptions$/ }));
    expect(await screen.findByText(/Evidence — 2 recorded charge\(s\) this was detected from/)).toBeInTheDocument();
    expect(screen.getByText(/2026-11-01 · TEST Stream/)).toBeInTheDocument();
    expect(screen.getByText(/2026-12-01 · TEST Stream/)).toBeInTheDocument();
  });

  it('fx unavailable shows the human message, not the machine code', async () => {
    lensRunMock.mockImplementation((_domain: string, action: string) => {
      if (action === 'fx-rates') {
        return Promise.resolve({ data: { ok: false, result: null, error: 'FX_UNAVAILABLE', message: 'ECB reference rates are unavailable right now — no rate is shown rather than a stale or invented one.' } });
      }
      return Promise.resolve({ data: { ok: true, result: action === 'plaid-status'
        ? { configured: false, sandbox: false, missing: [], items: [], audit: [], consent: 'Read-only.', webhooks: '' }
        : action === 'finance-insights' ? { insights: [], disclaimer: 'Not advice.' }
        : action === 'accounts-list' ? { accounts: [], totalAssets: 0, totalLiabilities: 0, netWorth: 0, count: 0 }
        : action === 'envelopes-list' ? { envelopes: [], month: '2026-12', monthlyIncome: 0 }
        : action === 'bills-list' ? { bills: [] }
        : action === 'bill-reminders' ? { reminders: [] }
        : action === 'goals-list' ? { goals: [] }
        : action === 'holdings-list' ? { holdings: [], totalValue: 0 }
        : action === 'transactions-list' ? { transactions: [], count: 0 }
        : action === 'net-worth-history' ? { snapshots: [] }
        : action === 'credit-score-report' ? { history: [], latest: null }
        : {}, error: null } });
    });
    render(<EnvelopeDesk />);
    await screen.findByText(/No money moves here/);
    fireEvent.click(screen.getByRole('button', { name: /^Estimates$/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Load rates/ }));
    expect(await screen.findByText(/ECB reference rates are unavailable right now/)).toBeInTheDocument();
    expect(screen.queryByText('FX_UNAVAILABLE')).toBeNull();
  });

  it('manifest: workspace tier, retired stub actions gone, no ticker copy', () => {
    const fin = LENS_MANIFESTS.find((m: any) => m.domain === 'finance') as any;
    expect(fin.dataTier).toBe('REAL_WORKSPACE');
    for (const a of ['trade', 'simulate', 'generate_report', 'portfolio_rebalance']) {
      expect(fin.actions).not.toContain(a);
    }
    expect(JSON.stringify(fin)).not.toMatch(/ticker|CoinGecko|Yahoo/);
  });
});
