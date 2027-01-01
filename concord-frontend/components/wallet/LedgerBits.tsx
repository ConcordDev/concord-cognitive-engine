'use client';

/** Shared Ledger pieces: fee table (one place), entry row, avatar. */

import { formatCC, formatTxType, LEDGER_FEES, type WalletTransaction } from './wallet-model';

export function LedgerAvatar({
  name,
  avatarUrl,
  size = 40,
}: {
  name: string;
  avatarUrl?: string | null;
  size?: number;
}) {
  const initial = (name || '?').trim().charAt(0).toUpperCase();
  if (avatarUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={avatarUrl}
        alt=""
        width={size}
        height={size}
        className="shrink-0 rounded-full object-cover"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="grid shrink-0 place-items-center rounded-full font-semibold"
      style={{
        width: size,
        height: size,
        background: 'linear-gradient(135deg,#e3c078,#8a6d35)',
        color: '#1d1503',
        fontSize: size * 0.42,
      }}
    >
      {initial}
    </span>
  );
}

const pct = (r: number) => `${Math.round(r * 10000) / 100}%`;

/** The full fee table, in one place. Rates come from the server summary
 *  when loaded; LEDGER_FEES mirrors server/economy/fees.js as fallback. */
export function FeeTable({ fees = LEDGER_FEES }: { fees?: typeof LEDGER_FEES | Record<string, number> }) {
  const f = { ...LEDGER_FEES, ...fees };
  const rows: [string, string][] = [
    ['Marketplace sale', `${pct(f.marketplaceTotalRate)} total — creator keeps the rest before royalties`],
    ['Royalties', `${pct(f.royaltyRate)} coin fee when paid — cited creators are paid from the sale net`],
    ['Tips & typed circulation', 'No fee. Direct person-to-person transfers are not available at launch'],
    ['Cash out', `${pct(f.withdrawalRate)} of earned funds, capped at $25 · minimum ${f.minWithdrawCoins} CC`],
    ['Earned hold', `${f.holdHours / 24} days before earned CC can cash out`],
    ['Purchases', 'Closed — CC is earned and moves inside Concord'],
    ['Value', '1 CC = $1.00'],
  ];
  return (
    <div>
      <h3 className="ledger-masthead mb-2">Fees, in one place</h3>
      <dl>
        {rows.map(([k, v]) => (
          <div key={k} className="ledger-row flex items-baseline justify-between gap-4 py-2">
            <dt className="text-sm ledger-secondary">{k}</dt>
            <dd className="text-sm text-right ledger-amount">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function entryStatus(tx: WalletTransaction): 'Cleared' | 'On hold' | string {
  const s = (tx.status || '').toLowerCase();
  if (s === 'complete' || s === 'completed' || s === '') return 'Cleared';
  if (s === 'pending' || s === 'processing' || s === 'held' || s === 'on_hold') return 'On hold';
  return tx.status || 'Cleared';
}

/** One ruled ledger line: date · entry · fee · amount · balance · status. */
export function LedgerEntryRow({
  tx,
  runningBalance,
}: {
  tx: WalletTransaction;
  runningBalance?: number;
}) {
  const status = entryStatus(tx);
  const onHold = status === 'On hold';
  const dateStr = tx.created_at || tx.timestamp || '';
  const date = dateStr ? new Date(dateStr) : null;
  const positive = tx.amount > 0;
  return (
    <div className="ledger-row grid grid-cols-[1fr_auto] sm:grid-cols-[92px_1fr_84px_110px_110px_84px] items-baseline gap-x-3 gap-y-0.5 px-3 py-3">
      <span className="hidden sm:block text-xs ledger-muted ledger-amount">
        {date
          ? date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
          : '—'}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm">{tx.description || formatTxType(tx.type)}</span>
        <span className="block text-xs ledger-muted">
          {formatTxType(tx.type)}
          {date && (
            <span className="sm:hidden">
              {' · '}
              {date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
            </span>
          )}
        </span>
      </span>
      <span className="hidden sm:block text-right text-xs ledger-muted ledger-amount">
        {tx.fee && tx.fee > 0 ? `${formatCC(tx.fee)} CC` : '0.00 CC'}
      </span>
      <span
        className="text-right text-sm ledger-amount"
        style={{ color: onHold ? 'var(--ledger-hold)' : positive ? 'var(--ledger-brass-bright)' : 'var(--ledger-cream)' }}
      >
        {positive ? '+' : ''}
        {formatCC(tx.amount)} CC
      </span>
      <span className="hidden sm:block text-right text-sm ledger-secondary ledger-amount">
        {runningBalance != null ? `${formatCC(runningBalance)} CC` : '—'}
      </span>
      <span className="hidden sm:block text-right">
        <span className={`ledger-chip ${onHold ? 'ledger-chip-hold' : 'ledger-chip-cleared'}`}>
          ● {status}
        </span>
      </span>
    </div>
  );
}

export function LedgerEntryHeader() {
  return (
    <div className="hidden sm:grid grid-cols-[92px_1fr_84px_110px_110px_84px] gap-x-3 px-3 py-2 text-[11px] uppercase tracking-wider ledger-muted ledger-rule-bottom">
      <span>Date</span>
      <span>Entry</span>
      <span className="text-right">Fee</span>
      <span className="text-right">Amount</span>
      <span className="text-right">Balance</span>
      <span className="text-right">Status</span>
    </div>
  );
}

/** Running balances for newest-first rows, true chronological math. */
export function runningBalances(txs: WalletTransaction[], currentBalance: number): number[] {
  const out: number[] = new Array(txs.length);
  let running = currentBalance;
  for (let i = 0; i < txs.length; i++) {
    out[i] = Math.round(running * 100) / 100;
    running = Math.round((running - txs[i].amount) * 100) / 100;
  }
  return out;
}
