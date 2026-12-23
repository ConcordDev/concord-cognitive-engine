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
  lensRun: vi.fn(async (_domain: string, action: string) => {
    const ok = (result: unknown) => ({ data: { ok: true, result, error: null } });
    switch (action) {
      case 'accounts-list': return ok({ accounts: [], count: 0, totalAssets: 0, totalLiabilities: 0, netWorth: 0 });
      case 'envelopes-list': return ok({ envelopes: [], month: '2026-12', monthlyIncome: 0 });
      case 'bills-list': return ok({ bills: [] });
      case 'bill-reminders': return ok({ reminders: [] });
      case 'goals-list': return ok({ goals: [] });
      case 'holdings-list': return ok({ holdings: [], totalValue: 0 });
      case 'transactions-list': return ok({ transactions: [], count: 0 });
      case 'net-worth-history': return ok({ snapshots: [], total: 0 });
      default: return ok({});
    }
  }),
}));

import FinancePage from '@/app/lenses/finance/page';

const ROOMS = ['Overview', 'Budgets', 'Bills', 'Goals', 'Investments', 'Subscriptions', 'Estimates'];

describe('finance — Envelope Desk rooms, no hidden More panel', () => {
  it('all seven rooms are visible once, with no More toggle', async () => {
    render(<FinancePage />);
    for (const room of ROOMS) {
      expect(await screen.findByRole('button', { name: new RegExp(`^${room}$`) })).toBeTruthy();
    }
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Positions' })).toBeNull();
  });

  it('choosing a room switches to it and rooms stay visible', async () => {
    render(<FinancePage />);
    fireEvent.click(await screen.findByRole('button', { name: /^Bills$/ }));
    expect(await screen.findByText(/Cash-flow forecast — Estimate/)).toBeTruthy();
    for (const room of ROOMS) {
      expect(screen.getByRole('button', { name: new RegExp(`^${room}$`) })).toBeTruthy();
    }
  });

  it('Escape is a no-op that hides nothing', async () => {
    render(<FinancePage />);
    const bills = await screen.findByRole('button', { name: /^Bills$/ });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('button', { name: /^Bills$/ })).toBe(bills);
    expect(screen.getByText(/No money moves here/)).toBeTruthy();
  });
});
