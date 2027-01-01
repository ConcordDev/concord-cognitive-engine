'use client';

/** The pieces every page of the Day Book shares. */
import { useState, type ReactNode } from 'react';
import { lensRun } from '@/lib/api/client';
import css from './book.module.css';

export interface Account { id: string; code: string; name: string; category: string; archived: boolean; normalBalance: number }
export interface EntryLine { accountId: string; accountCode: string; accountName: string; debit: number; credit: number; memo?: string }
export interface Entry { id: string; number: string; date: string; memo: string; source?: string | null; sourceId?: string | null; status?: string; reversalOf?: string | null; reversedBy?: string | null; reconciledTxnId?: string | null; autoFrom?: string; totalDebit: number; lines: EntryLine[] }
export interface InvoiceLine { description: string; qty: number; unitPrice: number; amount: number }
export interface Invoice { id: string; number: string; customerName: string; total: number; subtotal?: number; tax?: number; taxName?: string | null; taxRate?: number | null; lines?: InvoiceLine[]; notes?: string; status: 'open' | 'paid' | 'void' | 'credited'; issuedAt: string; dueAt: string; paidAt: string | null; amountPaid?: number; due: number }
export interface Bill { id: string; number: string; vendorName: string; total: number; memo: string; status: 'open' | 'paid'; issuedAt: string; dueAt: string; paidAt: string | null }
export interface BankLine { id: string; date: string; description: string; amount: number; bankRef?: string | null; accountId: string | null; matchedEntryId: string | null }
export interface TaxCode { id: string; name: string; rate: number }
export interface Named { id: string; name: string; email?: string }
export interface Period { id: string; throughDate: string; status: string; note?: string; reopenReason?: string }
export interface Settings { currency: string | null; taxLabel: string | null; bookName: string | null; details?: string | null }
export interface Front { cash: number; owedToYou: number; owedToYouLate: number; youOwe: number; youOweLate: number; profitYear: number; months: { month: string; in: number; out: number }[] }
export interface Progress { matched: number; unmatched: number; total: number; pct: number | null }
export interface Overview {
  settings: Settings; lockedThrough: string | null; periods: Period[]; accounts: Account[]; entries: Entry[]; entryTotal: number; entryMatches?: number;
  bankTxns: BankLine[]; reconcile: Progress; invoices: Invoice[]; bills: Bill[]; vendors?: Named[]; customers?: Named[]; taxCodes: TaxCode[]; front?: Front; financePending: number; tradesPending: number;
}

export async function run<T = Record<string, unknown>>(action: string, input: Record<string, unknown> = {}): Promise<T> {
  const r = await lensRun('accounting', action, input);
  if (!r.data?.ok) { const d = r.data as { message?: string; error?: string } | undefined; throw new Error(d?.message || d?.error || 'That did not work. Try again.'); }
  return r.data.result as T;
}

/** Runs something that changes the book, reads the book again, then says what happened. */
export type Act = (fn: () => Promise<string | void>) => Promise<void>;
export interface PageProps { ov: Overview; fmt: (n: number) => string; act: Act; busy: boolean }

export const today = () => new Date().toLocaleDateString('en-CA');
export const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: iso.slice(0, 4) === today().slice(0, 4) ? undefined : 'numeric' });
export const CATEGORY: Record<string, string> = { asset: 'What you have', liability: 'What you owe', equity: 'Your stake', revenue: 'Income', cogs: 'Cost of sales', expense: 'Running costs' };

export function saveFile(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}

export function Sheet({ title, aside, children, label, ruled }: { title: string; aside?: ReactNode; children: ReactNode; label?: string; ruled?: boolean }) {
  return <section className={`${css.sheet}${ruled ? ` ${css.ruled}` : ''}`} aria-label={label || title}><header><h2>{title}</h2>{aside}</header>{children}{ruled && <div className={css.rest} aria-hidden />}</section>;
}
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className={css.field}>{label}{children}</label>;
}
export function Sum({ children }: { children: ReactNode }) { return <span className={css.sums}>{children}</span>; }

/** Accounts grouped the way the book groups them, in words first. */
export function AccountPick({ label, accounts, value, onChange, only, exclude = [], empty = 'Choose an account' }: { label: string; accounts: Account[]; value: string; onChange: (id: string) => void; only?: string[]; exclude?: string[]; empty?: string }) {
  const open = accounts.filter((a) => !a.archived && (!only || only.includes(a.category)) && !exclude.includes(a.id));
  return (
    <Field label={label}>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{empty}</option>
        {Object.keys(CATEGORY).filter((c) => open.some((a) => a.category === c)).map((c) => (
          <optgroup key={c} label={CATEGORY[c]}>{open.filter((a) => a.category === c).map((a) => <option key={a.id} value={a.id}>{a.name} ({a.code})</option>)}</optgroup>
        ))}
      </select>
    </Field>
  );
}

/** A button that asks for a reason or an amount in place before it acts. */
export function Ask({ open, label, confirm, required, busy, onDone }: { open: string; label: string; confirm: string; required?: boolean; busy: boolean; onDone: (text: string) => void }) {
  const [on, setOn] = useState(false);
  const [text, setText] = useState('');
  if (!on) return <button type="button" className={css.link} onClick={() => setOn(true)}>{open}</button>;
  return (
    <form className={css.row} onSubmit={(e) => { e.preventDefault(); onDone(text.trim()); setOn(false); setText(''); }}>
      <input autoFocus aria-label={label} placeholder={label} required={required} className={css.find} value={text} onChange={(e) => setText(e.target.value)} />
      <button type="submit" className={css.main} disabled={busy}>{confirm}</button>
      <button type="button" className={css.link} onClick={() => setOn(false)}>Cancel</button>
    </form>
  );
}
