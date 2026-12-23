/**
 * Finance — Envelope Desk rooms (replaces the More-panel pin suite).
 *
 * The old terminal page hid groups behind a "More" panel that Escape did
 * not close. The Envelope Desk (Tier 2, money off) has no hidden panel:
 * all seven rooms are visible once, choosing one switches room, and
 * Escape is a harmless no-op that hides nothing.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/lenses/finance',
}));
vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: { children: React.ReactNode; href: string; [key: string]: unknown }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => undefined }));
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async ({ name }: { name: string }) => {
    const empty: Record<string, unknown> = {
      'accounts-list': { accounts: [], worth: { assets: 0, debts: 0, netWorth: 0, cash: 0, invested: 0, credit: 0, loans: 0, holdingsValue: 0, holdingsCounted: true, otherCurrencies: [] } },
      'envelopes-list': { envelopes: [], month: '2026-12', monthlyIncome: 0, payDay: null, spentByDay: [], outside: [], outsideTotal: 0, totals: { planned: 0, carriedIn: 0, spent: 0, remaining: 0 } },
      'bills-list': { bills: [], calendar: [], monthlyTotal: 0 },
      'goals-list': { goals: [] },
      'holdings-list': { holdings: [], totalValue: 0, totalCost: 0, totalGain: 0, allocation: [], insideAccounts: false },
      'transactions-list': { transactions: [], count: 0, matched: 0, totalSpend: 0, totalIncome: 0, categories: [] },
      'net-worth-history': { snapshots: [] },
      'subscriptions-detect': { subscriptions: [], monthlyTotal: 0, yearlyTotal: 0, liveCount: 0 },
      'cashflow-forecast': { series: [{ date: '2026-12-23', balance: 0, credit: 0, debit: 0 }], startBalance: 0, finalBalance: 0, lowestBalance: 0, lowestDate: '2026-12-23', needsPayDay: false, basis: [], cashOnRecord: 0 },
      'finance-insights': { insights: [], preferences: {} },
    };
    return { data: { ok: true, result: empty[name] ?? {} } };
  }),
}));

import FinancePage from '@/app/lenses/finance/page';
import { KeyboardProvider } from '@/lib/keyboard';

const show = () => render(<KeyboardProvider><FinancePage /></KeyboardProvider>);

const ROOMS = ['Overview', 'Budgets', 'Bills', 'Goals', 'Investments', 'Subscriptions', 'Estimates'];

describe('finance — Envelope Desk rooms, no hidden More panel', () => {
  it('all seven rooms are visible once, with no More toggle', async () => {
    show();
    for (const room of ROOMS) {
      expect(await screen.findByRole('button', { name: new RegExp(`^${room}$`) })).toBeTruthy();
    }
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Positions' })).toBeNull();
  });

  it('choosing a room switches to it and rooms stay visible', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: /^Bills$/ }));
    expect(await screen.findByRole('heading', { name: 'Add your first bill' })).toBeTruthy();
    for (const room of ROOMS) {
      expect(screen.getByRole('button', { name: new RegExp(`^${room}$`) })).toBeTruthy();
    }
  });

  it('Escape is a no-op that hides nothing', async () => {
    show();
    const bills = await screen.findByRole('button', { name: /^Bills$/ });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('button', { name: /^Bills$/ })).toBe(bills);
    expect(screen.getByText(/No money moves here/)).toBeTruthy();
  });
});
