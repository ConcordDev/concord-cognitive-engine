/// <reference types="@testing-library/jest-dom/vitest" />
// Pin for TX-F1 (Pair 3, Review 5): the wallet Tools workbench's
// four calculators all returned broken output because the panel
// invented its own field vocabulary (totalUsd, categorized-as-
// array, byCategory, budget-map + onTrack, trend with NO
// transactions sent) while the wallet macros speak their
// documented shapes. The panel now speaks the macros' contract.
// Cases are the filing's own: a $60,000 portfolio, one
// transaction, $5 spent against $100, and outputs going sticky
// after the inputs clear. A copy leg pins the Cash Out numbers
// to the server's policy.
//
// Run: ./node_modules/.bin/vitest run tests/transactions-tx-f1.test.tsx

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ECONOMIC_POLICY_MIRROR } from '@/lib/economic-policy';

const calls: Array<{ action: string; input: Record<string, unknown> }> = [];
vi.mock('@/lib/api/client', () => ({
  api: { post: async () => ({ data: { ok: true, result: {} } }), delete: async () => ({ data: { ok: true } }) },
  apiHelpers: {
    lens: {
      runDomain: async (_d: string, action: string, payload: { input: Record<string, unknown> }) => {
        calls.push({ action, input: payload.input });
        if (action === 'portfolioBalance') {
          return { data: { ok: true, result: { totalValue: 60000, totalGainLoss: 0, assets: [{ name: 'ACME', quantity: 100, currentPrice: 600, marketValue: 60000, allocationPercent: 100 }] } } };
        }
        if (action === 'transactionCategorize') {
          return { data: { ok: true, result: { totalTransactions: 1, categorized: 1, uncategorized: 0, totalSpent: 5, categorySummary: [{ category: 'Groceries', total: 5, count: 1, percentOfTotal: 100 }], transactions: [{ merchant: 'Walmart', amount: 5, date: null, category: 'Groceries' }] } } };
        }
        if (action === 'budgetCheck') {
          return { data: { ok: true, result: { overallStatus: 'healthy', totalBudget: 100, totalSpent: 5, totalRemaining: 95, overallPercentUsed: 5, categoriesOverBudget: 0, categoriesNearLimit: 0, overages: [], categories: [{ category: 'Groceries', limit: 100, spent: 5, remaining: 95, percentUsed: 5, status: 'on-track', overage: 0 }] } } };
        }
        return { data: { ok: true, result: {} } };
      },
    },
  },
}));
vi.mock('@/components/panel-polish', () => ({
  usePipe: () => ({ publish: vi.fn() }),
  useRecallableAction: () => ({ run: async (fn: () => Promise<unknown>) => fn() }),
  RecallSlot: () => null,
  PipingProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/dtu/ContentClassLicenseFields', () => ({ withContentLicense: (x: unknown) => x }));
vi.mock('framer-motion', () => ({
  motion: { div: ({ children, ...p }: Record<string, unknown>) => <div {...p}>{children as React.ReactNode}</div> },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { WalletActionPanel } from '@/components/wallet/WalletActionPanel';

beforeEach(() => { calls.length = 0; });
afterEach(() => { cleanup(); });

const FE = resolve(__dirname, '..');

describe('TX-F1 — the workbench calculators speak the macros\u2019 contract', () => {
  it('balance: a $60,000 portfolio renders $60,000, and holdings dispatch in the macro\u2019s shape', async () => {
    render(<WalletActionPanel />);
    const holdings = document.querySelectorAll('textarea')[0];
    fireEvent.change(holdings, { target: { value: 'ACME 100 600' } });
    fireEvent.click(screen.getByRole('button', { name: /Balance/ }));
    expect(await screen.findByText('Total: $60,000.')).toBeInTheDocument();
    expect(screen.getByText('$60,000')).toBeInTheDocument();
    const sent = calls.find((c) => c.action === 'portfolioBalance');
    expect(sent?.input).toEqual({ holdings: [{ name: 'ACME', quantity: 100, currentPrice: 600 }] });
  });

  it('categorize + budget: one transaction reads "1 categorized"; $5 of $100 reads On track', async () => {
    render(<WalletActionPanel />);
    const textareas = document.querySelectorAll('textarea');
    fireEvent.change(textareas[1], { target: { value: 'Walmart 5' } });
    fireEvent.click(screen.getByRole('button', { name: /Categorize/ }));
    expect(await screen.findByText('1 categorized.')).toBeInTheDocument();

    fireEvent.change(textareas[2], { target: { value: 'Groceries 100' } });
    fireEvent.click(screen.getByRole('button', { name: /Budget/ }));
    expect(await screen.findByText('On track.')).toBeInTheDocument();
    const sent = calls.find((c) => c.action === 'budgetCheck');
    expect(sent?.input).toEqual({ budgets: [{ category: 'Groceries', limit: 100, spent: 5 }] });
  });

  it('sticky outputs: clearing the holdings input clears the Portfolio tile', async () => {
    render(<WalletActionPanel />);
    const holdings = document.querySelectorAll('textarea')[0];
    fireEvent.change(holdings, { target: { value: 'ACME 100 600' } });
    fireEvent.click(screen.getByRole('button', { name: /Balance/ }));
    expect(await screen.findByText('$60,000')).toBeInTheDocument();
    fireEvent.change(holdings, { target: { value: '' } });
    await waitFor(() => expect(screen.queryByText('$60,000')).not.toBeInTheDocument());
  });
});

describe('Cash Out copy matches the policy the server enforces', () => {
  it('the panel and the withdraw flow carry the server minimum, rate and cap', () => {
    const policy = readFileSync(resolve(FE, '../server/economy/policy-registry.js'), 'utf8');
    const cashOut = policy.slice(policy.indexOf('cashOut: freeze({'));
    const num = (key: string) => Number(cashOut.match(new RegExp(`${key}: ([\\d.]+)`))?.[1]);
    const [min, percent, cap] = [num('minimum'), num('rate') * 100, num('feeCap')];
    const panel = readFileSync(resolve(FE, 'components/wallet/WalletCashOutPanel.tsx'), 'utf8');
    expect(panel).toContain(`Cash-out fee ${percent}% capped at $${cap}. Minimum ${min} CC.`);
    const flow = readFileSync(resolve(FE, 'components/wallet/WithdrawFlow.tsx'), 'utf8');
    // The flow reads the page-side copy of the policy, and that copy matches.
    expect(flow).toContain('MIN_WITHDRAWAL = ECONOMIC_POLICY_MIRROR.minWithdrawCoins;');
    expect(flow).toContain('PLATFORM_FEE_PERCENT = ECONOMIC_POLICY_MIRROR.cashOutRate * 100;');
    expect(flow).toContain('PLATFORM_FEE_CAP = ECONOMIC_POLICY_MIRROR.cashOutFeeCap;');
    expect(flow).toContain('HOLD_DAYS = ECONOMIC_POLICY_MIRROR.holdHours / 24;');
    const mirror = ECONOMIC_POLICY_MIRROR;
    expect([mirror.minWithdrawCoins, mirror.cashOutRate * 100, mirror.cashOutFeeCap, mirror.holdHours])
      .toEqual([min, percent, cap, num('holdHours')]);
  });
});
