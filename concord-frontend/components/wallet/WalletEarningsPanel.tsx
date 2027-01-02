'use client';

/** Earnings — royalties & tips, pending (14 days) vs available, per-entry
 *  lines from the real ledger, fee table in one place. Honest empties. */

import { useMemo } from 'react';
import { FeeTable, LedgerEntryHeader, LedgerEntryRow } from './LedgerBits';
import { WalletInsights } from './WalletParityHub';
import {
  flattenHistoryPages,
  useWalletConnectStatus,
  useWalletHistory,
  useWalletLedgerSummary,
} from './useWalletQueries';
import { formatCC, releaseLabel, type WalletPanelProps } from './wallet-model';

const EARNING_TYPES = new Set([
  'MARKETPLACE_PURCHASE',
  'ROYALTY_PAYOUT',
  'TIP',
  'tip',
  'earning',
  'sale',
  'bounty',
  'reward',
]);

export function WalletEarningsPanel({ onNavigate }: WalletPanelProps) {
  const { data: summary } = useWalletLedgerSummary();
  const { data: connectStatus } = useWalletConnectStatus();
  const history = useWalletHistory('all');
  const transactions = flattenHistoryPages(history.data?.pages);
  const earningRows = useMemo(
    () => transactions.filter((tx) => tx.amount > 0 && EARNING_TYPES.has(tx.type)),
    [transactions],
  );

  const e = summary?.earnings;
  const release = releaseLabel(summary?.nextReleaseAt ?? null);

  return (
    <div className="space-y-5">
      <section className="ledger-panel px-5 py-6 sm:px-8" aria-label="Earnings summary">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="ledger-masthead">Earnings · Royalties &amp; tips</p>
          <p className="text-xs ledger-muted">
            Payouts {connectStatus?.onboardingComplete ? 'active' : 'not set up'}
          </p>
        </div>
        <div className="mt-5 grid gap-6 sm:grid-cols-3">
          <div>
            <p className="text-[11px] uppercase tracking-[0.18em] ledger-muted">Earned, all time</p>
            <p className="ledger-numeral mt-1 text-4xl">
              {(e?.total ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}
              <span className="ledger-brass ml-1 text-lg">CC</span>
            </p>
          </div>
          <div>
            <p className="text-sm ledger-secondary">Available to cash out <span style={{ color: 'var(--ledger-cleared)' }}>●</span></p>
            <p className="ledger-numeral mt-1 text-3xl">
              {(summary?.eligibleCashOut ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}
              <span className="ledger-brass ml-1 text-base">CC</span>
            </p>
            <p className="mt-1 text-xs ledger-muted">Settled past the 14-day hold, minus past cash-outs</p>
          </div>
          <div>
            <p className="text-sm ledger-secondary">Pending <span style={{ color: 'var(--ledger-hold)' }}>●</span></p>
            <p className="ledger-numeral mt-1 text-3xl" style={{ color: 'var(--ledger-hold)' }}>
              {(e?.pending ?? summary?.onHold ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}
              <span className="ml-1 text-base">CC</span>
            </p>
            <p className="mt-1 text-xs ledger-muted">{release || 'Nothing in the 14-day hold'}</p>
          </div>
        </div>
        <dl className="ledger-rule-top mt-6 pt-2">
          {(
            [
              ['Marketplace sales', e?.sales ?? 0],
              ['Royalties', e?.royalties ?? 0],
              ['Tips', e?.tips ?? 0],
            ] as [string, number][]
          ).map(([label, value]) => (
            <div key={label} className="ledger-row flex items-baseline justify-between py-2">
              <dt className="text-sm ledger-secondary">{label}</dt>
              <dd className="ledger-amount text-sm">{formatCC(value)} CC</dd>
            </div>
          ))}
        </dl>
        <button
          type="button"
          className="ledger-btn-quiet mt-5 px-5"
          onClick={() => onNavigate?.('cashout')}
        >
          Cash out earned CC
        </button>
      </section>

      <section className="ledger-panel overflow-hidden" aria-label="Earning entries">
        <h3 className="px-4 pt-4 pb-2 text-base font-semibold">Earning entries</h3>
        {earningRows.length === 0 ? (
          <p className="px-4 pb-5 text-sm ledger-muted">
            No earnings yet. Sales and royalties land here as ruled lines — pending in grey while
            they settle, brass once cleared.
          </p>
        ) : (
          <>
            <LedgerEntryHeader />
            <div>
              {earningRows.slice(0, 25).map((tx, i) => (
                <LedgerEntryRow key={tx.id || i} tx={tx} />
              ))}
            </div>
          </>
        )}
      </section>

      <section className="ledger-panel px-5 py-5" aria-label="Spending insights">
        <WalletInsights />
      </section>

      <section className="ledger-panel px-5 py-5" aria-label="Fees">
        <FeeTable fees={summary?.fees} />
      </section>
    </div>
  );
}
