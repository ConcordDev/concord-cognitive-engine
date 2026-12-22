'use client';

/** Ledger home — one money story. CC first, dollars small, Available vs
 *  On hold with release time, four actions, recent ruled entries. */

import { useState } from 'react';
import { ArrowDownToLine, ArrowUpRight, BarChart3, QrCode } from 'lucide-react';
import { PurchaseFlow } from '@/components/wallet/PurchaseFlow';
import { Skeleton } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/ErrorState';
import { PendingWithdrawalsBanner } from './PendingWithdrawalsBanner';
import { LedgerEntryHeader, LedgerEntryRow, runningBalances } from './LedgerBits';
import {
  flattenHistoryPages,
  useWalletBalance,
  useWalletConnectStatus,
  useWalletHistory,
  useWalletInvalidate,
  useWalletLedgerSummary,
  useWalletWithdrawals,
} from './useWalletQueries';
import { formatCC, releaseLabel, type WalletPanelProps } from './wallet-model';

export function WalletHomePanel({ onNavigate }: WalletPanelProps) {
  const invalidate = useWalletInvalidate();
  const { data: balanceData, isLoading, isError, refetch } = useWalletBalance();
  const { data: summary } = useWalletLedgerSummary();
  const { data: connectStatus } = useWalletConnectStatus();
  const { data: withdrawalsData } = useWalletWithdrawals();
  const history = useWalletHistory('all');

  const balance = summary?.balance ?? balanceData?.balance ?? 0;
  const available = summary?.available ?? balance;
  const onHold = summary?.onHold ?? 0;
  const eligible = summary?.eligibleCashOut ?? 0;
  const transactions = flattenHistoryPages(history.data?.pages);
  const recent = transactions.slice(0, 7);
  const balances = runningBalances(recent, balance);
  const [nowMs] = useState(() => Date.now());
  const release = releaseLabel(summary?.nextReleaseAt ?? null, new Date(nowMs));
  const maturingPct =
    onHold > 0 && summary?.nextReleaseAt
      ? Math.min(100, Math.max(4, 100 - ((new Date(summary.nextReleaseAt).getTime() - nowMs) / (48 * 3600000)) * 100))
      : 0;

  if (isError) {
    return <ErrorState message="Could not load wallet balance." onRetry={() => refetch()} />;
  }

  const actions = [
    { view: 'pay' as const, label: 'Send', sub: 'To a creator or friend', icon: ArrowUpRight },
    { view: 'receive' as const, label: 'Receive', sub: 'Copy your link', icon: QrCode },
    { view: 'cashout' as const, label: 'Cash Out', sub: connectStatus?.onboardingComplete ? 'To your bank' : 'Payouts not set up', icon: ArrowDownToLine },
    { view: 'earnings' as const, label: 'Earnings', sub: 'Royalties & tips', icon: BarChart3 },
  ];

  return (
    <div className="space-y-5">
      <section className="ledger-panel px-5 py-6 sm:px-8" aria-label="Balance">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="ledger-masthead">The Ledger · Wallet</p>
          <p className="text-xs ledger-muted ledger-amount">CC = Concord Coin · 1 CC = $1.00</p>
        </div>
        <div className="mt-5 grid gap-6 md:grid-cols-[1.3fr_1fr_1fr] md:items-end">
          <div>
            <p className="text-[11px] uppercase tracking-[0.18em] ledger-muted">Total balance</p>
            {isLoading ? (
              <Skeleton variant="block" width={220} height={56} />
            ) : (
              <p className="ledger-numeral mt-1 text-5xl sm:text-6xl leading-none" aria-live="polite">
                {balance.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                <span className="ledger-brass ml-2 text-2xl">CC</span>
              </p>
            )}
            <p className="mt-2 text-sm ledger-secondary ledger-amount">
              ${formatCC(balance)} USD
              <span className="ledger-muted"> · purchases closed, CC is earned</span>
            </p>
          </div>
          <div className="md:border-l md:pl-6" style={{ borderColor: 'var(--ledger-row-rule)' }}>
            <p className="text-sm ledger-secondary">Available <span style={{ color: 'var(--ledger-cleared)' }}>●</span></p>
            <p className="ledger-numeral mt-1 text-3xl">
              {available.toLocaleString(undefined, { maximumFractionDigits: 2 })}
              <span className="ledger-brass ml-1 text-base">CC</span>
            </p>
            <p className="mt-1 text-xs ledger-muted">Ready to send</p>
            <p className="mt-1 text-xs ledger-muted ledger-amount">{formatCC(eligible)} CC eligible to cash out</p>
          </div>
          <div>
            <p className="text-sm ledger-secondary">On hold <span style={{ color: 'var(--ledger-hold)' }}>●</span></p>
            <p className="ledger-numeral mt-1 text-3xl" style={{ color: 'var(--ledger-hold)' }}>
              {onHold.toLocaleString(undefined, { maximumFractionDigits: 2 })}
              <span className="ml-1 text-base">CC</span>
            </p>
            <p className="mt-1 text-xs ledger-muted">
              {onHold > 0 ? release || 'Earned CC settling (48-hour hold)' : 'Nothing settling'}
            </p>
          </div>
        </div>
        {onHold > 0 && (
          <div className="mt-5">
            <div className="ledger-maturing" aria-hidden="true"><div style={{ width: `${maturingPct}%` }} /></div>
            <div className="mt-1.5 flex justify-between text-xs ledger-muted">
              <span>{formatCC(onHold)} CC maturing</span>
              {summary?.nextReleaseAt && (
                <span>{new Date(summary.nextReleaseAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
              )}
            </div>
          </div>
        )}
        <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {actions.map((a) => (
            <button key={a.view} type="button" className="ledger-action px-4 py-3 text-left" onClick={() => onNavigate?.(a.view)}>
              <span className="flex items-center gap-2 font-semibold">
                <a.icon className="h-4 w-4 ledger-brass" /> {a.label}
              </span>
              <span className="mt-0.5 block text-xs ledger-muted">{a.sub}</span>
            </button>
          ))}
        </div>
      </section>

      <PendingWithdrawalsBanner withdrawalsData={withdrawalsData} />

      <section className="ledger-panel overflow-hidden" aria-label="Recent entries">
        <div className="flex items-center justify-between px-4 pt-4 pb-2">
          <h3 className="text-base font-semibold">
            Recent entries{' '}
            {transactions.length > 0 && <span className="ledger-chip ledger-chip-hold ml-1">{transactions.length} loaded</span>}
          </h3>
          <button type="button" onClick={() => onNavigate?.('activity')} className="text-xs ledger-brass hover:underline min-h-[44px] px-2">
            View all entries →
          </button>
        </div>
        {recent.length === 0 ? (
          <p className="px-4 pb-5 text-sm ledger-muted">
            No entries yet. When you earn, send, or cash out, every line lands here — who, how much, what fee.
          </p>
        ) : (
          <>
            <LedgerEntryHeader />
            <div>
              {recent.map((tx, i) => (
                <LedgerEntryRow key={tx.id || i} tx={tx} runningBalance={balances[i]} />
              ))}
            </div>
          </>
        )}
      </section>

      <section id="wallet-add-cash" className="ledger-panel px-5 py-4" aria-label="Buy Concord Coin">
        <PurchaseFlow mode="inline" onSuccess={() => invalidate()} />
      </section>
    </div>
  );
}
