// FIX-staking-012 pin — staking controls meet the ticket's 44px
// tap-target bar (Review 5 re-walk 2026-12-08, dossier 8469).
// The #2991 cure pinned the checkbox at h-5 (20px) with the LABEL row
// at min-h-[40px] — but the re-walk measures the checkbox's own box,
// so 20x20 still fails live. The checkbox input itself must be 44px.
// The tab-pills 44px step rides open PR #3109 (shared WorkspaceTabs);
// the "Stake" view pill is a confirmed working leg at 44px (center-scan
// re-measurement 2026-12-08 19:28–19:30 EST corrected an edge-scan 36px
// reading) and is untouched here.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import React from 'react';

afterEach(() => cleanup());

vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/lib/lens-state-persistence', () => ({
  useLensStatePersistence: () => ({ restore: () => null, persist: () => {} }),
}));
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => ({ data: { ok: true, result: { pools: [], positions: [] } } })),
}));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/lens/NorthStarFrame', () => ({
  NorthStarFrame: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/components/staking/StakingMarkets', () => ({ StakingMarkets: () => null }));
vi.mock('@/components/staking/StakingPools', () => ({ StakingPools: () => null }));
vi.mock('@/components/staking/RewardsEstimator', () => ({ RewardsEstimator: () => null }));
vi.mock('@/components/staking/AprHistoryChart', () => ({ AprHistoryChart: () => null }));
vi.mock('@/components/staking/StakePositions', () => ({ StakePositions: () => null }));
vi.mock('@/components/staking/EarningsLedger', () => ({ EarningsLedger: () => null }));
vi.mock('@/components/staking/ReceiptTokens', () => ({ ReceiptTokens: () => null }));
vi.mock('@/components/staking/MaturityReminders', () => ({ MaturityReminders: () => null }));

import StakingPage from '@/app/lenses/staking/page';

describe('FIX-staking-012 — 44px tap targets', () => {
  it('checkboxes, inputs and Lock button carry 44px targets', () => {
    render(<StakingPage />);
    const auto = screen.getByLabelText(/Auto-compound at maturity/);
    expect(auto.className).toContain('h-11');
    expect(auto.className).toContain('w-11');
    expect(auto.closest('label')?.className).toContain('min-h-[40px]');
    const liquid = screen.getByLabelText(/Mint liquid-staking receipt/);
    expect(liquid.className).toContain('h-11');
    expect(liquid.className).toContain('w-11');
    expect(liquid.closest('label')?.className).toContain('min-h-[40px]');
    expect(screen.getByLabelText(/Principal \(CC\)/).className).toContain('min-h-[44px]');
    expect(screen.getByLabelText(/Lock \(months\)/).className).toContain('min-h-[44px]');
    const lockBtn = screen.getAllByRole('button').find((b) => /Lock .* CC/.test(b.textContent || ''));
    expect(lockBtn?.className).toContain('min-h-[44px]');
  });
});
