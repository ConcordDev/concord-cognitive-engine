'use client';
import { useEffect, useState } from 'react';
import { ask, csv, day, download, inAccount, maybe, money, monthName, num, plural, today, type Ledger, type Tx } from './data';
import { send, Sure } from './parts';
import type { Ready } from './useDesk';
import s from './desk.module.css';

export function AddReceipt({ desk, category }: { desk: Ready; category?: string }) {
  const { accounts, ledger } = desk.books;
  const [account, setAccount] = useState('');
  const [way, setWay] = useState<'out' | 'in'>('out');
  const typed = accounts.find((a) => a.id === account && a.provider !== 'plaid');
  return (
    <form className={s.form} onSubmit={send(desk.act, async (v) => {
      const amount = Math.abs(num(v.amount));
      const r = await ask<{ transaction: Tx }>('transactions-ingest', { description: v.description, amount: way === 'out' ? -amount : amount, date: v.date, category: v.category || undefined, accountId: account || undefined, adjustBalance: !!typed && v.adjust === 'on' });
      return `${r.transaction.description} went into ${r.transaction.category}.`;
    })}>
      <div className={s.seg} role="group" aria-label="Which way the money went"><button type="button" aria-pressed={way === 'out'} onClick={() => setWay('out')}>Spent</button><button type="button" aria-pressed={way === 'in'} onClick={() => setWay('in')}>Money in or refund</button></div>
      <div className={s.pair}><label>{way === 'out' ? 'Where' : 'From'}<input name="description" required maxLength={200} /></label><label className={s.short}>Amount<input name="amount" required inputMode="decimal" /></label></div>
      <div className={s.pair}><label>Day<input name="date" type="date" required max={today()} defaultValue={today()} /></label><label>Envelope<select name="category" key={category} defaultValue={category ?? ''}><option value="">Sort it for me</option>{ledger.categories.map((c) => <option key={c}>{c}</option>)}</select></label></div>
      <label>Account<select value={account} onChange={(e) => setAccount(e.target.value)}><option value="">Not said</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      {typed && <label className={s.check}><input type="checkbox" name="adjust" defaultChecked /> Change {typed.name} by this much too</label>}
      <button type="submit" className={s.go} disabled={desk.busy}>Record it</button>
    </form>
  );
}

function Row({ desk, t, sorted, onSorted }: { desk: Ready; t: Tx; sorted?: string; onSorted: (id: string, into: string) => void }) {
  const [open, setOpen] = useState(false);
  const [books, setBooks] = useState<{ choices: { id: string; name: string }[]; suggested: string } | null>(null);
  const { ledger, accounts } = desk.books, category = t.category || 'Other', account = accounts.find((a) => a.id === t.accountId);
  const cats = ledger.categories.some((c) => c === category) ? ledger.categories : [category, ...ledger.categories];
  const move = (next: string) => void desk.act(async () => { await ask('transactions-update', { id: t.id, category: next }); return `${t.description} moved to ${next}.`; }).then((ok) => { if (ok) onSorted(t.id, next); });
  return (
    <li className={s.receipt} data-open={open || undefined}>
      <span className={s.receiptDay}>{day(t.date)}</span>
      <button type="button" className={s.receiptName} aria-expanded={open} onClick={() => setOpen(!open)}><span>{t.description}</span><small>{[account?.name, t.pending && 'pending', t.bookEntryId && 'in Accounting'].filter(Boolean).join(', ')}</small></button>
      <select aria-label={`Envelope for ${t.description}`} value={category} disabled={desk.busy} data-loose={(t.autoCategorised && category === 'Other') || undefined} onChange={(e) => move(e.target.value)}>{cats.map((c) => <option key={c}>{c}</option>)}</select>
      <span className={s.amount} data-in={t.amount > 0 || undefined}>{t.amount > 0 ? '+' : ''}{account ? inAccount(account, t.amount) : money(t.amount)}</span>
      {sorted && <p className={s.receiptMore}>Put every “{t.description}” in {sorted}? <button type="button" className={s.quiet} disabled={desk.busy} onClick={() => void desk.act(async () => { const r = await ask<{ changed: number }>('rules-create', { matchText: t.description, category: sorted, matchKind: 'contains', applyToPast: true }); return `From now on they go in ${sorted}.${r.changed ? ` ${plural(r.changed, 'earlier one')} moved too.` : ''}`; }).then(() => onSorted('', ''))}>Always do this</button></p>}
      {open && <div className={s.receiptMore}>
        <form className={s.form} onSubmit={send(desk.act, async (v) => { await ask('transactions-update', { id: t.id, description: v.description, amount: maybe(v.amount), date: v.date, accountId: v.accountId }); return `${v.description} is saved.`; }, () => setOpen(false))}>
          <div className={s.pair}><label>Words<input name="description" required defaultValue={t.description} /></label><label className={s.short}>Amount<input name="amount" required inputMode="decimal" defaultValue={t.amount} /></label></div>
          <div className={s.pair}><label>Day<input name="date" type="date" required defaultValue={t.date} /></label><label>Account<select name="accountId" defaultValue={t.accountId ?? ''}><option value="">Not said</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label></div>
          <p className={s.hint}>Minus is money out. {t.movedBalance ? `${account?.name ?? 'Its account'} moves with it.` : ''} {t.sourceLabel ?? ''}</p>
          <div className={s.row}><button type="submit" className={s.quiet} disabled={desk.busy}>Save</button>
            {!t.bookEntryId && !books && <button type="button" className={s.link} disabled={desk.busy} onClick={() => void desk.act(async () => { setBooks(await ask('transactions-to-books', { id: t.id, preview: true })); return ''; })}>Put in Accounting</button>}
            <Sure ask="Delete this" busy={desk.busy} onYes={() => void desk.act(async () => { await ask('transactions-delete', { id: t.id }); return `${t.description} is deleted.`; })}>Delete</Sure></div>
        </form>
        {books && <form className={s.row} onSubmit={send(desk.act, async (v) => { const r = await ask<{ bookAccount: string }>('transactions-to-books', { id: t.id, bookAccountId: v.book }); return `Written into Accounting under ${r.bookAccount}.`; }, () => setBooks(null))}><label>{t.amount < 0 ? 'Which expense' : 'Which income'}<select name="book" defaultValue={books.suggested}>{books.choices.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label><button type="submit" className={s.quiet} disabled={desk.busy}>Write it in the books</button></form>}
      </div>}
    </li>
  );
}

interface Slip { id: string; amount: number; counterparty?: string; note?: string; recordedAt: string }
/** Payments kept from Wallet. They are a record of their own, not counted as spending again. */
export function WalletSlips({ desk }: { desk: Ready }) {
  const [slips, setSlips] = useState<Slip[]>([]);
  useEffect(() => { ask<{ receipts: Slip[] }>('receipt-list').then((r) => setSlips(r.receipts), () => undefined); }, [desk.books]);
  if (!slips.length) return null;
  return <details className={s.drawer}><summary>{plural(slips.length, 'receipt')} kept from Wallet</summary><div><ul className={s.lines}>{slips.slice(0, 40).map((r) => <li key={r.id}><span>{r.note || r.counterparty || 'Payment'}<small>{[r.note && r.counterparty, day(r.recordedAt)].filter(Boolean).join(', ')}</small></span><span className={s.amount}>{money(r.amount)}</span></li>)}</ul><p className={s.hint}>Kept for reference. They are not added to your envelopes.</p></div></details>;
}

/** The recorded transactions, found on the server so nothing older is missed. */
export function Receipts({ desk, category, month }: { desk: Ready; category?: string; month: string }) {
  const [words, setWords] = useState('');
  const [cat, setCat] = useState('');
  const [acct, setAcct] = useState('');
  const [all, setAll] = useState(false);
  const [found, setFound] = useState<Ledger | null>(null);
  const [error, setError] = useState('');
  const [sorted, setSorted] = useState({ id: '', into: '' });
  const filter = category ?? cat, { ledger, accounts } = desk.books;
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => { ask<Ledger>('transactions-list', { query: words, category: filter, accountId: acct, month: all ? '' : month, limit: 500 }).then((r) => { if (live) { setFound(r); setError(''); } }, (e: Error) => { if (live) setError(e.message); }); }, words ? 250 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [words, filter, acct, all, month, ledger]);
  const rows = found?.transactions ?? [], span = all ? 'all months' : monthName(month);
  return (
    <section className={s.receipts} aria-label={category ? `${category} receipts` : 'Receipts'}>
      <div className={s.tools}>
        <input type="search" aria-label="Search receipts" placeholder="Search words or an amount" value={words} onChange={(e) => setWords(e.target.value)} />
        {!category && <select aria-label="Envelope" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">Every envelope</option>{ledger.categories.map((c) => <option key={c}>{c}</option>)}</select>}
        {!category && accounts.length > 1 && <select aria-label="Account" value={acct} onChange={(e) => setAcct(e.target.value)}><option value="">Every account</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
        <label className={s.check}><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> All months</label>
      </div>
      {error ? <p className={s.bad} role="alert">{error}</p> : !found ? <p className={s.wait} role="status">Looking…</p> : rows.length ? <>
        <p className={s.sums}><span>{plural(found.matched, 'transaction')}, {span}</span><span>{money(found.totalSpend)} out</span>{found.totalIncome > 0 && <span>{money(found.totalIncome)} in</span>}
          <button type="button" className={s.link} onClick={() => download(`transactions-${all ? 'all' : month}.csv`, csv([['Date', 'Description', 'Amount', 'Envelope', 'Account'], ...rows.map((t) => [t.date, t.description, t.amount, t.category, accounts.find((a) => a.id === t.accountId)?.name ?? ''])]), 'text/csv')}>Save as spreadsheet</button></p>
        <ul>{rows.map((t) => <Row key={t.id} desk={desk} t={t} sorted={sorted.id === t.id ? sorted.into : undefined} onSorted={(id, into) => setSorted({ id, into })} />)}</ul>
        {found.matched > rows.length && <p className={s.hint}>The newest {rows.length} are shown. Search or pick a month to reach the rest.</p>}
      </> : <p className={s.wait}>{words || filter || acct ? `Nothing like that in ${span}.` : `Nothing recorded in ${span} yet.`}</p>}
    </section>
  );
}
