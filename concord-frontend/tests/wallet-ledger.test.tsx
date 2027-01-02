import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FeeTable, LedgerEntryRow, runningBalances } from '@/components/wallet/LedgerBits';
import { coinFee, LEDGER_FEES, receiveLink, releaseLabel } from '@/components/wallet/wallet-model';

describe('wallet ledger pins', () => {
  it('fee display mirrors server calculateFee rounding', () => {
    // Ruled policy mirror: typed transfer 0%, cash-out 1% capped $25,
    // marketplace 4% flat total, royalty 2%, 15-coin minimum.
    expect(LEDGER_FEES.transferRate).toBe(0);
    expect(LEDGER_FEES.withdrawalRate).toBe(0.01);
    expect(LEDGER_FEES.withdrawalFeeCap).toBe(25);
    expect(LEDGER_FEES.marketplaceTotalRate).toBe(0.04);
    expect(LEDGER_FEES.royaltyRate).toBe(0.02);
    expect(LEDGER_FEES.minWithdrawCoins).toBe(15);
    expect(coinFee(50)).toBe(0);
    expect(coinFee(50, LEDGER_FEES.marketplaceRate)).toBe(2);
  });

  it('fee table states cash-out 1% capped $25, 15 CC min, 14-day hold, purchases closed', () => {
    render(<FeeTable />);
    expect(screen.getByText(/1% of earned funds, capped at \$25 · minimum 15 CC/)).toBeInTheDocument();
    expect(screen.getByText(/14 days before earned CC can cash out/)).toBeInTheDocument();
    expect(screen.getByText(/Closed — CC is earned/)).toBeInTheDocument();
    expect(screen.getByText(/4% total/)).toBeInTheDocument();
    expect(screen.getByText(/2% coin fee when paid/)).toBeInTheDocument();
  });

  it('receive link is a human @handle link, never a raw token', () => {
    const link = receiveLink('https://concord-os.org', 'tester', '25', 'for the reel');
    expect(link).toContain('/lenses/wallet?pay=%40tester');
    expect(link).toContain('amount=25');
    expect(link).not.toMatch(/eyJ/);
  });

  it('running balances do true chronological math newest-first', () => {
    const txs = [
      { id: '3', type: 'tip', amount: 25, created_at: '2026-12-03' },
      { id: '2', type: 'withdrawal', amount: -200, fee: 2, created_at: '2026-12-02' },
      { id: '1', type: 'sale', amount: 120, created_at: '2026-12-01' },
    ] as never[];
    expect(runningBalances(txs, 1284)).toEqual([1284, 1259, 1459]);
  });

  it('entry row shows fee, amount, balance, cleared status', () => {
    render(
      <LedgerEntryRow
        tx={{ id: '1', type: 'withdrawal', amount: -200, fee: 2, description: 'Cash out to bank', status: 'complete', created_at: '2026-12-12T10:00:00Z' }}
        runningBalance={1139}
      />,
    );
    expect(screen.getByText('Cash out to bank')).toBeInTheDocument();
    expect(screen.getByText('2.00 CC')).toBeInTheDocument();
    expect(screen.getByText('-200.00 CC')).toBeInTheDocument();
    expect(screen.getByText('1,139.00 CC')).toBeInTheDocument();
    expect(screen.getByText(/Cleared/)).toBeInTheDocument();
  });

  it('release label counts down the hold', () => {
    const now = new Date('2026-12-20T00:00:00Z');
    expect(releaseLabel('2026-12-21T07:00:00Z', now)).toBe('releases in 31h');
    expect(releaseLabel(null, now)).toBeNull();
  });
});
