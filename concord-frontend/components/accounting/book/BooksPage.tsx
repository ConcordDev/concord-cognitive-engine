'use client';

/** The accounts, what the book is called, closing a month, and work brought in from Finance and Trades. */
import { useState } from 'react';
import { AccountPick, Ask, CATEGORY, day, Field, run, Sheet, Sum, type PageProps } from './kit';
import css from './book.module.css';

export default function BooksPage(p: PageProps & { look: (account: string) => void }) {
  return <div className={css.split}><Accounts {...p} /><div className={css.stack}><BringIn {...p} /><Close {...p} /><About {...p} /></div></div>;
}

function Accounts({ ov, fmt, act, busy, look }: PageProps & { look: (account: string) => void }) {
  const [f, setF] = useState({ code: '', name: '', category: 'expense' });
  const [all, setAll] = useState(false);
  const gone = ov.accounts.filter((a) => a.archived).length;
  return (
    <Sheet title="Accounts" aside={gone > 0 && <button type="button" className={css.link} aria-pressed={all} onClick={() => setAll(!all)}>{all ? 'Hide put away' : `Show ${gone} put away`}</button>}>
      <table className={`${css.ledger} ${css.plain}`}>
        {Object.keys(CATEGORY).map((cat) => {
          const rows = ov.accounts.filter((a) => a.category === cat);
          return rows.length > 0 && (
            <tbody key={cat}>
              <tr className={css.sum}><td colSpan={2}>{CATEGORY[cat]}</td><td className={css.num}><Sum>{fmt(rows.reduce((n, a) => n + a.normalBalance, 0))}</Sum></td><td className={css.num} /></tr>
              {rows.filter((a) => all || !a.archived).map((a) => (
                <tr key={a.id}>
                  <td className={css.date} style={{ width: '4rem' }}>{a.code}</td>
                  <td><button type="button" className={css.link} style={{ textAlign: 'left' }} title={`See entries in ${a.name}`} onClick={() => look(a.name)}>{a.name}</button>{a.archived && <span className={css.stamp}>Put away</span>}</td>
                  <td className={css.num}><Sum>{fmt(a.normalBalance)}</Sum></td>
                  <td className={css.num}><button type="button" className={css.link} disabled={busy} aria-label={`${a.archived ? 'Bring back' : 'Put away'} ${a.name}`} onClick={() => act(async () => { await run('coa-archive', { id: a.id }); return `${a.name} is ${a.archived ? 'back' : 'put away. Its entries stay in the book'}.`; })}>{a.archived ? 'Bring back' : 'Put away'}</button></td>
                </tr>
              ))}
            </tbody>
          );
        })}
      </table>
      <form className={`${css.pad} ${css.row}`} style={{ display: 'flex', alignItems: 'end' }} onSubmit={(e) => { e.preventDefault(); void act(async () => { await run('coa-create', f); setF({ ...f, code: '', name: '' }); return `${f.name} is in your accounts.`; }); }}>
        <div style={{ flex: '2 1 10rem' }}><Field label="New account"><input required maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Van fuel" /></Field></div>
        <div style={{ flex: '1 1 5rem' }}><Field label="Number"><input required maxLength={12} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} placeholder="6400" /></Field></div>
        <div style={{ flex: '1 1 9rem' }}><Field label="Kind"><select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{Object.entries(CATEGORY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field></div>
        <button type="submit" className={css.btn} disabled={busy}>Add account</button>
      </form>
    </Sheet>
  );
}

interface FinPreview { pending: { id: string; date: string; description: string; amount: number; category: string }[]; categories: string[] }
interface TradesPreview { pending: { id: string; number: string; customerName: string; total: number; paymentDue: number; recognized: boolean }[] }

function BringIn({ ov, fmt, act, busy }: PageProps) {
  const [fin, setFin] = useState<FinPreview | null>(null);
  const [trades, setTrades] = useState<TradesPreview | null>(null);
  const [map, setMap] = useState<Record<string, string>>({});
  const [cash, setCash] = useState('acct_1000');
  const mapped = fin?.pending.filter((t) => map[t.category]).length || 0;
  return (
    <Sheet title="Bring in work">
      <div className={css.pad}>
        <div className={css.row}>
          <button type="button" className={css.btn} disabled={busy || !ov.financePending} onClick={() => act(async () => setFin(await run<FinPreview>('finance-import-preview')))}>Finance ({ov.financePending})</button>
          <button type="button" className={css.btn} disabled={busy || !ov.tradesPending} onClick={() => act(async () => setTrades(await run<TradesPreview>('trades-invoice-import-preview')))}>Trades ({ov.tradesPending})</button>
        </div>
        {!ov.financePending && !ov.tradesPending && <p className={css.note}>Spending from Finance and invoices from Trades wait here until you bring them in. Nothing is waiting now.</p>}
        {fin && fin.pending.length > 0 && (
          <>
            <p className={css.note}>Say which account each Finance category belongs to. Leave one blank to skip it.</p>
            {fin.categories.map((c) => {
              const rows = fin.pending.filter((t) => t.category === c);
              return <AccountPick key={c} label={`${c}: ${rows.length}, ${fmt(rows.reduce((n, t) => n + t.amount, 0))}`} accounts={ov.accounts} value={map[c] || ''} onChange={(id) => setMap({ ...map, [c]: id })} empty="Skip" />;
            })}
            <AccountPick label="Paid from, or into" accounts={ov.accounts} value={cash} onChange={setCash} only={['asset', 'liability']} />
            <button type="button" className={css.main} disabled={busy || !mapped || !cash} onClick={() => act(async () => {
              const r = await run<{ imported: number; skipped: { reason: string }[] }>('finance-import', { cashAccountId: cash, mapping: map });
              setFin(await run<FinPreview>('finance-import-preview'));
              const why = r.skipped.find((x) => !/not mapped/.test(x.reason));
              if (!r.imported && why) throw new Error(why.reason);
              return `${r.imported} from Finance ${r.imported === 1 ? 'is' : 'are'} in the book.${r.skipped.length ? ` ${r.skipped.length} left out${why ? `: ${why.reason}` : ''}.` : ''}`;
            })}>Bring in {mapped}</button>
          </>
        )}
        {trades && trades.pending.length > 0 && (
          <>
            <ul className={css.note}>{trades.pending.map((i) => <li key={i.id}>{i.number} {i.customerName}: {[!i.recognized && `invoice for ${fmt(i.total)}`, i.paymentDue > 0 && `${fmt(i.paymentDue)} received`].filter(Boolean).join(', ')}</li>)}</ul>
            <button type="button" className={css.main} disabled={busy} onClick={() => act(async () => {
              const r = await run<{ skipped?: { reason: string }[] }>('trades-invoice-import');
              setTrades(await run<TradesPreview>('trades-invoice-import-preview'));
              return `Trades invoices and payments are in the book.${r.skipped?.length ? ` ${r.skipped.length} left out: ${r.skipped[0].reason}.` : ''}`;
            })}>Bring in {trades.pending.length}</button>
          </>
        )}
      </div>
    </Sheet>
  );
}

function Close({ ov, act, busy }: PageProps) {
  const [through, setThrough] = useState('');
  const closed = ov.periods.filter((x) => x.status === 'closed');
  return (
    <Sheet title="Close the books">
      <div className={css.pad}>
        <p className={css.note}>{ov.lockedThrough ? `Closed through ${day(ov.lockedThrough)}. Nothing can be written before then.` : 'Once a month is checked, close it so nothing in it can change.'}</p>
        <form className={css.row} style={{ alignItems: 'end' }} onSubmit={(e) => { e.preventDefault(); void act(async () => { await run('period-close', { throughDate: through }); setThrough(''); return `The books are closed through ${day(through)}.`; }); }}>
          <div style={{ flex: 1 }}><Field label="Close through"><input type="date" required value={through} onChange={(e) => setThrough(e.target.value)} /></Field></div>
          <button type="submit" className={css.btn} disabled={busy || !through}>Close</button>
        </form>
        {closed.map((x) => <div key={x.id} className={css.row}><span style={{ flex: 1 }}>{day(x.throughDate)}</span><Ask open="Reopen" label="Why reopen it?" confirm="Reopen" required busy={busy} onDone={(reason) => act(async () => { await run('period-reopen', { throughDate: x.throughDate, reason }); return `${day(x.throughDate)} is open again. Your reason is kept.`; })} /></div>)}
      </div>
    </Sheet>
  );
}

function About({ ov, act, busy }: PageProps) {
  const s = ov.settings;
  const [f, setF] = useState({ bookName: s.bookName || '', currency: s.currency || '', taxLabel: s.taxLabel || '', details: s.details || '' });
  return (
    <Sheet title="Your business">
      <form className={css.pad} onSubmit={(e) => { e.preventDefault(); void act(async () => { await run('book-settings-set', f); return 'Saved.'; }); }}>
        <Field label="Name"><input maxLength={80} value={f.bookName} onChange={(e) => setF({ ...f, bookName: e.target.value })} /></Field>
        <div className={css.two}>
          <Field label="Currency"><input maxLength={3} pattern="[A-Za-z]{3}" title="Three letters, such as USD" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} placeholder="USD" /></Field>
          <Field label="Your sales tax is called"><input maxLength={60} value={f.taxLabel} onChange={(e) => setF({ ...f, taxLabel: e.target.value })} placeholder="VAT" /></Field>
        </div>
        <Field label="Printed on invoices"><textarea rows={3} maxLength={500} value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} placeholder="Address, email, tax number" /></Field>
        <button type="submit" className={css.btn} disabled={busy}>Save</button>
      </form>
    </Sheet>
  );
}
