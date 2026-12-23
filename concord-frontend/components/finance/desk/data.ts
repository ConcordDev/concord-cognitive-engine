import { lensRun } from '@/lib/api/client';

export interface Account {
  id: string; institution: string; name: string; kind: string; balance: number; mask?: string | null; currency?: string; provider?: string; inCredit?: boolean;
  balanceAsOf?: string; balanceDay?: string; updatedAt?: string; linkedAt?: string; creditLimit?: number | null; availableBalance?: number | null;
}
export interface Worth {
  assets: number; debts: number; netWorth: number; cash: number; invested: number; credit: number; loans: number; holdingsValue: number; holdingsCounted: boolean;
  otherCurrencies: { currency: string; total: number }[];
}
export interface Envelope {
  id: string; category: string; monthlyTarget: number; planned: number; carriedIn: number; spentThisMonth: number; remaining: number; savedToGoal: number; noPlan?: boolean; receiptCount: number;
  rolloverEnabled?: boolean; rule?: { mode: 'full' | 'capped' | 'reset'; cap: number } | null;
}
export interface Slice { category: string; amount: number }
export interface Envelopes {
  envelopes: Envelope[]; month: string; monthlyIncome: number; payDay: number | null; spentByDay: { date: string; total: number; names: string[] }[]; outside: Slice[]; outsideTotal: number;
  totals: { planned: number; carriedIn: number; spent: number; remaining: number };
}
export interface Tx {
  id: string; date: string; description: string; amount: number; category?: string; accountId?: string | null; pending?: boolean; source?: string; sourceLabel?: string;
  autoCategorised?: boolean; movedBalance?: boolean; bookEntryId?: string; bookAccount?: string; provider?: string;
}
export interface Ledger { transactions: Tx[]; count: number; matched: number; totalSpend: number; totalIncome: number; categories: string[] }
export interface Bill {
  id: string; name: string; amount: number; cadence: string; dueDay: number; firstDue?: string; autopay?: boolean; category?: string; nextDue: string | null; daysUntil: number | null;
  status: 'overdue' | 'due_today' | 'due_soon' | 'paid' | 'scheduled'; missed?: number; monthlyCost: number; snoozedUntil?: string | null; calendarEventId?: string;
  payments: { due: string; paidAt: string; paidOn?: string; amount?: number; txId?: string | null }[]; lastPayment?: { due: string; paidAt: string; paidOn?: string; amount?: number } | null;
  likelyPayment?: { txId: string; date: string; description: string; amount: number } | null;
}
export interface BillDay { day: string; billId: string; name: string; amount: number; paid: boolean; overdue: boolean }
export interface Goal {
  id: string; name: string; target: number; saved: number; remaining: number; monthlyContribution: number; targetDate?: string | null; progressPct: number; monthsAtRate: number | null; etaDate: string | null;
  onTrack: boolean | null; neededPerMonth: number | null; recentTotal: number; contributions: { id?: string; amount: number; at: string; day?: string; note?: string }[];
}
export interface Holding {
  id: string; symbol: string; name: string; shares: number; costBasis: number; price: number; priceAsOf?: string; value: number; gain: number; gainPct: number | null; assetClass: string; sector?: string;
  dividendYield?: number; expenseRatio?: number | null; dividendPayDates?: string[];
}
export interface Holdings { holdings: Holding[]; totalValue: number; totalCost: number; totalGain: number; allocation: { assetClass: string; value: number; pct: number }[]; insideAccounts: boolean }
export interface Sub {
  category?: string;
  id: string; merchant: string; status: 'active' | 'keep' | 'review' | 'cancelled'; decidedOn: string | null; cadence: string; chargeAmount: number; monthlyAmount: number; occurrences: number;
  lastChargedAt: string; nextEstimated: string; chargedAfterCancel: boolean; lapsed: boolean; billId?: string | null; billName?: string | null; priceChange: { from: number; to: number; on: string } | null; evidence?: { date: string; amount: number }[];
}
export interface Subs { subscriptions: Sub[]; monthlyTotal: number; yearlyTotal: number; liveCount: number }
export interface Ahead {
  series: { date: string; balance: number; credit: number; debit: number; items?: { label: string; amount: number }[] }[]; startBalance: number; finalBalance: number; lowestBalance: number; lowestDate: string;
  needsPayDay: boolean; basis: string[]; cashOnRecord: number;
}
export interface Look { kind: string; severity: string; room: string; title: string; detail: string; basis: string; records?: unknown[] }
export interface Prefs { lowBalance?: number | null; largeTransaction?: number | null; holdingsInAccounts?: boolean | null }
export interface Snapshot { date: string; total: number; auto?: boolean }
export interface Review {
  month: string; through: string; income: number; spend: number; net: number; netWorth: number; transactionCount: number; byCategory: Slice[];
  saved: { reviewedOn: string; note?: string; open: number } | null; past: { month: string; income: number; spend: number; net: number; netWorth: number; note?: string }[];
  steps: { id: string; room: string; label: string; count: number; names: string[] }[];
}

/** The person's own calendar day, which can differ from the server's. */
export const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const plain = (e?: string | null) => (!e || /handler_error|STATE unavailable|HTTP \d|network error/i.test(e) ? 'Concord did not answer. Nothing was changed; try again in a minute.' : e === 'auth_required' ? 'Sign in first.' : e.charAt(0).toUpperCase() + e.slice(1));
export async function ask<T>(name: string, input: Record<string, unknown> = {}): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error('You are offline. Nothing was sent; what you typed is still here.');
  const r = await lensRun<T>({ domain: 'finance', name, input: { today: today(), ...input }, inlineError: true });
  if (!r.data?.ok) throw new Error(plain(r.data?.message || r.data?.error));
  return r.data.result as T;
}

export const money = (n: number, cents = true) => `${n < 0 ? '−' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 })}`;
/** What someone typed into an amount box. */
export function num(text: string | undefined, what = 'amount'): number {
  const n = Number(String(text ?? '').replace(/[$,\s]/g, ''));
  if (String(text ?? '').trim() === '' || !Number.isFinite(n)) throw new Error(`Type the ${what} as a number, like 24.50.`);
  return n;
}
export const maybe = (text: string | undefined, what?: string) => (String(text ?? '').trim() === '' ? undefined : num(text, what));
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const day = (iso?: string | null, year = false) => {
  const d = new Date(`${String(iso ?? '').slice(0, 10)}T12:00:00`);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(year || d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
};
export const monthName = (m: string, year = false) => new Date(`${m}-15T12:00:00`).toLocaleDateString(undefined, { month: 'long', ...(year || m.slice(0, 4) !== today().slice(0, 4) ? { year: 'numeric' } : {}) });
export const moveMonth = (m: string, n: number) => { const [y, mm] = m.split('-').map(Number); const d = new Date(Date.UTC(y, mm - 1 + n, 1)); return d.toISOString().slice(0, 7); };

export const KINDS: Record<string, string> = { checking: 'Checking', savings: 'Savings', credit: 'Credit card', investment: 'Investment', crypto: 'Crypto', property: 'Property or car', loan: 'Loan', mortgage: 'Mortgage' };
export const isDebt = (kind: string) => ['credit', 'loan', 'mortgage'].includes(kind);
export const GROUPS: [string, string[]][] = [['Checking', ['checking']], ['Savings', ['savings']], ['Cards', ['credit']], ['Investments', ['investment', 'crypto']], ['Property', ['property']], ['Loans', ['loan', 'mortgage']]];
export const CLASSES: Record<string, string> = { equity_us: 'US shares', equity_intl: 'Shares abroad', bonds: 'Bonds', reits: 'Property funds', commodity: 'Commodities', cash: 'Cash', crypto: 'Crypto', other: 'Other' };
export const className = (c: string) => CLASSES[c] ?? c;
export const CADENCE: Record<string, string> = { weekly: 'Every week', biweekly: 'Every two weeks', monthly: 'Every month', annual: 'Every year' };
export const inAccount = (a: Account, n: number) => ((a.currency || 'USD') === 'USD' ? money(n) : `${n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${a.currency}`);

/** Quoted, and never a formula when a spreadsheet opens it. */
const cell = (v: unknown) => { const s = String(v ?? ''); return `"${(/^[=+@\t\r]|^-(?![\d.]+$)/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
export const csv = (rows: unknown[][]) => rows.map((r) => r.map(cell).join(',')).join('\r\n');
export function download(name: string, text: string, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
