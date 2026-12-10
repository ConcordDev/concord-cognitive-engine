/**
 * Finance — Escape closes the More panel (pin suite, B9).
 *
 *   lens.finance.escape_doesn_t_close_the_more_menu_panel
 *
 * The More panel is page-local toggle state (`moreOpen`) with NO Escape
 * path at base: the W1-17 sidebar mechanism does not reach in-lens
 * panels and the finance page registers no key handler at all. R4's
 * live verification (2026-12-03, Tester) confirmed the failure on prod:
 * the panel opened, Escape pressed twice with focus on the More toggle
 * itself, and the panel did not close either time. The original cure
 * (09f9c2a49, 2026-11-19) never shipped — it is not an ancestor of
 * origin/main — so this suite re-pins the re-derived cure on current
 * main: on pristine main the Escape leg FAILS (panel stays open) —
 * that failure IS the premise execution. After the fix, Escape closes
 * the panel and returns focus to its toggle; the click legs pass on
 * both trees.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

// ---------------------------------------------------------------- shared mocks
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));
vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: { children: React.ReactNode; href: string; [k: string]: unknown }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));
vi.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  motion: { div: ({ children, ...props }: { children: React.ReactNode; [k: string]: unknown }) => <div {...props}>{children}</div> },
  useReducedMotion: () => true,
}));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/lens/DTUExportButton', () => ({ DTUExportButton: () => <button type="button">Export</button> }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => undefined }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => undefined }));
vi.mock('@/hooks/useLensIdentity', () => ({ useLensIdentity: () => undefined }));
vi.mock('@/hooks/useRealtimeLens', () => ({
  useRealtimeLens: () => ({ isLive: false, lastUpdated: null, latestData: null }),
}));

// ---------------------------------------------------------------- finance mocks
vi.mock('@/components/ui', () => ({
  StatTile: ({ label }: { label: string }) => <div>{label}</div>,
  ErrorState: ({ message }: { message: string }) => <div>{message}</div>,
  Skeleton: () => <div>skeleton</div>,
  StatusDot: () => <span>dot</span>,
}));
vi.mock('@/lib/finance/price-feed', () => ({
  PriceFeedProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useSharedPriceFeed: () => ({ status: 'live' }),
  priceFeedLabel: () => 'Live',
}));
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_domain: string, action: string) => {
    if (action === 'dashboard-summary') {
      return { data: { ok: true, result: { netWorth: 100, delta: 0, deltaPct: 0, breakdown: { cash: 1, investments: 2, credit: 0, loans: 0 }, buyingPower: 1, budgetUsedPct: 0, activeGoalCount: 0, accountCount: 1, positionCount: 0 } } };
    }
    if (action === 'net-worth-history') return { data: { ok: true, result: { snapshots: [] } } };
    return { data: { ok: true, result: {} } };
  }),
}));
vi.mock('@/components/finance/SnapshotModal', () => ({ SnapshotModal: () => null }));
vi.mock('@/components/finance/SnapshotHistory', () => ({ SnapshotHistory: () => null }));
vi.mock('@/components/finance/OverviewPanel', () => ({ OverviewPanel: () => <div>overview panel</div> }));
vi.mock('@/components/finance/FinanceGroupPanels', () => ({
  PositionsGroupPanel: () => <div>positions</div>,
  CashflowGroupPanel: () => <div>cashflow</div>,
  AccountsGroupPanel: () => <div>accounts</div>,
  PlanningGroupPanel: () => <div>planning</div>,
  BillsBudgetGroupPanel: () => <div>bills</div>,
  MacroGroupPanel: () => <div>macro</div>,
  AssistantGroupPanel: () => <div>assistant</div>,
}));

import FinancePage from '@/app/lenses/finance/page';

describe('finance — More menu/panel', () => {
  it('Escape closes the More panel and returns focus to the More toggle', async () => {
    render(<FinancePage />);
    const toggle = await screen.findByRole('button', { name: 'More' });
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Positions' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: 'Positions' })).toBeNull();
    expect(document.activeElement).toBe(toggle);
  });

  it('choosing a group still closes the panel (both trees)', async () => {
    render(<FinancePage />);
    const toggle = await screen.findByRole('button', { name: 'More' });
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole('button', { name: 'Positions' }));
    expect(screen.queryByRole('button', { name: 'Cash-flow' })).toBeNull();
  });

  it('Escape with the panel closed is a no-op (both trees)', async () => {
    render(<FinancePage />);
    const toggle = await screen.findByRole('button', { name: 'More' });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: 'Positions' })).toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });
});
