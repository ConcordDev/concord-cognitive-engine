// FIX-staking-012 pin — staking controls meet the 40px
// tap-target threshold (checkboxes measured ~15px, Lock
// button 38px, months input 37px).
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

describe('FIX-staking-012 — 40px tap targets', () => {
  it('checkboxes, inputs and Lock button carry 40px targets', () => {
    render(<StakingPage />);
    const auto = screen.getByLabelText(/Auto-compound at maturity/);
    expect(auto.className).toContain('h-5');
    expect(auto.closest('label')?.className).toContain('min-h-[40px]');
    const liquid = screen.getByLabelText(/Mint liquid-staking receipt/);
    expect(liquid.closest('label')?.className).toContain('min-h-[40px]');
    expect(screen.getByLabelText(/Lock \(months\)/).className).toContain('min-h-[40px]');
    const lockBtn = screen.getAllByRole('button').find((b) => /Lock .* CC/.test(b.textContent || ''));
    expect(lockBtn?.className).toContain('min-h-[40px]');
  });
});
