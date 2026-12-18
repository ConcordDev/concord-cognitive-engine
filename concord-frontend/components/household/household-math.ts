/**
 * Small pure helpers for Home so tiles, lists and money read the same way everywhere.
 */

export function localDateString(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Whole days from today (local) to a YYYY-MM-DD date; 999 when there is no date. */
export function daysUntil(dateStr: string | undefined | null, today = new Date()): number {
  if (!dateStr) return 999;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
  const target = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(dateStr);
  if (Number.isNaN(target.getTime())) return 999;
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((target.getTime() - t0.getTime()) / 86400000);
}

export interface BillLike { dueDate?: string; isPaid?: boolean; entryType?: string }

/** Unpaid expenses due from today through `windowDays` ahead (overdue ones are kept out; they show in their own list). */
export function billsDueWithin<T extends BillLike>(bills: T[], windowDays = 30, today = new Date()): T[] {
  return bills.filter((b) => {
    if (b.isPaid || b.entryType === 'income') return false;
    const d = daysUntil(b.dueDate, today);
    return d >= 0 && d <= windowDays;
  });
}

/** "$1,200.00", negatives as "−$45.00" with a real minus sign. */
export function formatMoney(n: number): string {
  const v = Number.isFinite(n) ? n : 0;
  const s = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Math.abs(v));
  return v < 0 && Math.abs(v) >= 0.005 ? `\u2212${s}` : s;
}

/** Remaining is only meaningful once income exists. */
export function remainingLabel(income: number, budgeted: number): { show: boolean; value: number } {
  return income > 0 ? { show: true, value: income - budgeted } : { show: false, value: 0 };
}

/** The next due date for a repeating bill: weekly, monthly or yearly, kept in the same month-end when it can't fit. */
export function nextDueDate(due: string, frequency: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(due);
  if (!m) return due;
  const y = Number(m[1]); const mo = Number(m[2]) - 1; const d = Number(m[3]);
  if (frequency === 'weekly') {
    const t = new Date(Date.UTC(y, mo, d + 7));
    return t.toISOString().slice(0, 10);
  }
  const addMonths = frequency === 'yearly' ? 12 : 1;
  const first = new Date(Date.UTC(y, mo + addMonths, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, lastDay))).toISOString().slice(0, 10);
}
