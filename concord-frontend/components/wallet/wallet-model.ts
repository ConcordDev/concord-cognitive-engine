import { ECONOMIC_POLICY_MIRROR } from '@/lib/economic-policy';

export const TX_PAGE_SIZE = 25;

export const TRANSACTION_TABS = [
  { id: 'all', label: 'All' },
  { id: 'purchase', label: 'Purchases' },
  { id: 'tip', label: 'Tips' },
  { id: 'withdrawal', label: 'Withdrawals' },
  { id: 'earning', label: 'Earnings' },
] as const;

export type TxFilterId = (typeof TRANSACTION_TABS)[number]['id'];

export type WalletView = 'home' | 'activity' | 'pay' | 'receive' | 'earnings' | 'cashout';

export type WalletPanelProps = { onNavigate?: (view: WalletView) => void };

export interface BalanceData {
  balance: number;
  totalCredits: number;
  totalDebits: number;
  tokens?: number;
}

export interface WalletTransaction {
  id: string;
  type: string;
  amount: number;
  fee?: number;
  net?: number;
  from?: string;
  to?: string;
  from_user_id?: string | null;
  to_user_id?: string | null;
  description?: string;
  status?: string;
  created_at: string;
  timestamp?: string;
  metadata?: Record<string, unknown>;
}

export interface TransactionPage {
  userId?: string;
  transactions?: WalletTransaction[];
  items?: WalletTransaction[];
  history?: WalletTransaction[];
  total?: number;
  hasMore?: boolean;
  nextOffset?: number;
}

export interface ConnectStatus {
  connected: boolean;
  stripeAccountId?: string;
  onboardingComplete?: boolean;
}

export interface WithdrawalRow {
  id: string;
  amount: number;
  fee: number;
  net: number;
  status: string;
  created_at: string;
}

export interface WithdrawalsPage {
  withdrawals?: WithdrawalRow[];
  items?: WithdrawalRow[];
}

export interface EarningsSummary {
  totalEarned: number;
  tips: number;
  bounties: number;
  sales: number;
  thisMonth: number;
  lastMonth: number;
}

export function pageTransactions(page: TransactionPage): WalletTransaction[] {
  return page.transactions || page.items || page.history || [];
}

export function formatTxType(type: string): string {
  const map: Record<string, string> = {
    purchase: 'Token Purchase',
    tip: 'Tip',
    withdrawal: 'Withdrawal',
    earning: 'Earning',
    reward: 'Reward',
    credit: 'Credit',
    debit: 'Debit',
    transfer: 'Transfer',
    bounty: 'Bounty Reward',
    sale: 'Sale',
    fee: 'Fee',
    TOKEN_PURCHASE: 'Token Purchase',
    WITHDRAWAL: 'Withdrawal',
    TIP: 'Tip',
    FEE: 'Fee',
    TRANSFER: 'Transfer',
  };
  return map[type] || type.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Display mirror of the policy registry (server
 * economy/policy-registry.js via lib/economic-policy.ts) — server
 * stays source of truth. The ledger-summary endpoint returns the same
 * rates; these constants are the fallback before it loads and are
 * pinned by tests: marketplace 4% flat total, typed transfer
 * 0% (plain P2P disabled), royalty payout at the coin fee, cash-out 1% capped $25,
 * 15-coin minimum, 14-day earned hold.
 */
export const LEDGER_FEES = {
  transferRate: ECONOMIC_POLICY_MIRROR.transferRate,
  withdrawalRate: ECONOMIC_POLICY_MIRROR.cashOutRate,
  withdrawalFeeCap: ECONOMIC_POLICY_MIRROR.cashOutFeeCap,
  marketplaceRate: ECONOMIC_POLICY_MIRROR.marketplaceRate,
  marketplaceTotalRate: ECONOMIC_POLICY_MIRROR.marketplaceRate,
  royaltyRate: ECONOMIC_POLICY_MIRROR.royaltyRate,
  minWithdrawCoins: ECONOMIC_POLICY_MIRROR.minWithdrawCoins,
  holdHours: ECONOMIC_POLICY_MIRROR.holdHours,
  pegUsd: 1,
} as const;

/** Server calculateFee rounds fee cents to nearest; mirror exactly. */
export function coinFee(amount: number, rate: number = LEDGER_FEES.transferRate): number {
  const cents = Math.round(amount * 100);
  return Math.round(cents * rate) / 100;
}

export interface LedgerSummary {
  balance: number;
  totalCredits: number;
  totalDebits: number;
  available: number;
  earnedSettled: number;
  claimed: number;
  eligibleCashOut: number;
  onHold: number;
  nextReleaseAt: string | null;
  earnings: {
    sales: number;
    royalties: number;
    tips: number;
    total: number;
    pending: number;
    available: number;
  };
  fees: {
    transferRate: number;
    withdrawalRate: number;
    marketplaceRate: number;
    marketplaceTotalRate: number;
    royaltyRate: number;
    minWithdrawCoins: number;
    holdHours: number;
    pegUsd: number;
  };
}

/** Human receive link — never a raw token. Amount/note ride as query. */
export function receiveLink(origin: string, username: string, amount?: string, note?: string): string {
  const base = `${origin.replace(/\/$/, '')}/lenses/wallet?pay=${encodeURIComponent('@' + username.replace(/^@/, ''))}`;
  const params = new URLSearchParams();
  if (amount && Number(amount) > 0) params.set('amount', amount);
  if (note?.trim()) params.set('note', note.trim());
  const qs = params.toString();
  return qs ? `${base}&${qs}` : base;
}

export function formatCC(n: number, decimals = 2): string {
  return n.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** "releases in 31h" / "releases in 2d 4h" / "releasing now" */
export function releaseLabel(nextReleaseAt: string | null, now: Date = new Date()): string | null {
  if (!nextReleaseAt) return null;
  const ms = new Date(nextReleaseAt).getTime() - now.getTime();
  if (!Number.isFinite(ms)) return null;
  if (ms <= 0) return 'releasing now';
  const hours = Math.ceil(ms / 3_600_000);
  if (hours < 48) return `releases in ${hours}h`;
  return `releases in ${Math.floor(hours / 24)}d ${hours % 24}h`;
}

/** What a coin deposit costs on a card, as GET /api/economic/config states it. */
export interface DepositPrice {
  processorRate: number;
  processorFixedCents: number;
  serviceFeeCents: number;
}

/** The server's deposit price, or null when any part of it is missing or malformed. */
export function readDepositPrice(value: unknown): DepositPrice | null {
  const v = (value ?? {}) as Record<string, unknown>;
  const { processorRate, processorFixedCents, serviceFeeCents } = v;
  if (typeof processorRate !== 'number' || !(processorRate >= 0 && processorRate < 1)) return null;
  if (!Number.isInteger(processorFixedCents) || (processorFixedCents as number) < 0) return null;
  if (!Number.isInteger(serviceFeeCents) || (serviceFeeCents as number) < 0) return null;
  return { processorRate, processorFixedCents: processorFixedCents as number, serviceFeeCents: serviceFeeCents as number };
}

/** The card total in cents. Same sum as depositChargeCents in server/economy/policy-registry.js. */
export function depositChargeCents(coinCents: number, price: DepositPrice): number {
  const keptPerThousand = 1000 - Math.round(price.processorRate * 1000);
  return Math.ceil(((coinCents + price.serviceFeeCents + price.processorFixedCents) * 1000) / keptPerThousand);
}
