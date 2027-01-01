'use client';

/** The journal, newest first, and the three ways to write in it. */
import { useState } from 'react';
import { AccountPick, Ask, day, Field, run, Sheet, Sum, today, type Entry, type PageProps } from './kit';
import css from './book.module.css';

const FROM: Record<string, string> = { 'finance-transaction': 'from Finance', finance: 'from Finance', 'trades-invoice': 'from Trades', 'trades-invoice-payment': 'from Trades', 'accounting-invoice': 'invoice', 'bank-feed': 'statement', 'bill-removed': 'bill removed' };
const owned = (e: Entry) => e.source === 'accounting-invoice' || e.source === 'bank-feed' || !!e.autoFrom;

const later = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true }) > 0;

export default function EntriesPage({ ov, fmt, act, busy, search, setSearch }: PageProps & { search: string; setSearch: (s: string) => void }) {
  // The newest number when this page opened. Anything after it was posted while the page was open.
  const [last] = useState(() => (search ? null : ov.entries.reduce((m, e) => (later(e.number, m) ? e.number : m), '')));
  const matches = ov.entryMatches ?? ov.entries.length;
  return (
    <div className={css.split}>
      <Sheet ruled title="Entries" aside={<>
        <span className={css.note}>{ov.entries.length < matches ? `Newest ${ov.entries.length} of ${matches}` : `${matches} ${matches === 1 ? 'entry' : 'entries'}`}</span>
        <input type="search" className={css.find} aria-label="Search entries" placeholder="Search the whole book" value={search} onChange={(e) => setSearch(e.target.value)} />
      </>}>
        {ov.entries.length === 0
          ? <p className={css.empty}>{search ? 'Nothing in the book matches that.' : 'The book is empty. Write down the first money in or out, or bring in work from Finance and Trades on the Books page.'}</p>
          : (
            <div className={css.scroll}>
              <table className={css.ledger}>
                <thead><tr><th className={css.date}>Date</th><th>Entry</th><th className={css.num}>Debit</th><th className={css.num}>Credit</th></tr></thead>
                {ov.entries.map((e) => (
                  <tbody key={e.id} data-fresh={(last !== null && later(e.number, last)) || undefined}>
                    <tr>
                      <td className={css.date}><time dateTime={e.date}>{day(e.date)}</time></td>
                      <td colSpan={3}>
                        <span className={css.row}>
                          <b>{e.memo || 'No description'}</b>
                          <span className={css.note}>{e.number}{e.source && FROM[e.source] ? `, ${FROM[e.source]}` : ''}</span>
                          {e.reversedBy && <span className={css.stamp} data-tone="bad">Undone</span>}
                          {e.reversalOf && <span className={css.stamp}>Undoes an entry</span>}
                          {e.reconciledTxnId && <span className={css.stamp} data-tone="good">Matches the bank</span>}
                          {!e.reversedBy && !e.reversalOf && !e.reconciledTxnId && !owned(e) && (
                            <Ask open="Undo" label="Why is it wrong?" confirm="Undo entry" required busy={busy} onDone={(reason) => act(async () => {
                              const r = await run<{ entry: Entry }>('je-reverse', { entryId: e.id, reason });
                              return `${e.number} is undone by ${r.entry.number}, dated ${day(r.entry.date)}${r.entry.date === e.date ? ', the same day as the entry' : ' because that period is closed'}. Both stay in the book.`;
                            })} />
                          )}
                        </span>
                      </td>
                    </tr>
                    {e.lines.map((l, i) => (
                      <tr key={i} className={e.reversedBy ? css.off : undefined}>
                        <td className={css.date} />
                        <td className={l.credit ? css.credit : undefined}>{l.accountName}</td>
                        <td className={css.num}>{l.debit ? <Sum>{fmt(l.debit)}</Sum> : ''}</td>
                        <td className={css.num}>{l.credit ? <Sum>{fmt(l.credit)}</Sum> : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                ))}
              </table>
            </div>
          )}
      </Sheet>
      <Write ov={ov} fmt={fmt} act={act} busy={busy} />
    </div>
  );
}

type Mode = 'out' | 'in' | 'full';
interface Draft { accountId: string; debit: string; credit: string }
const BLANK: Draft[] = [{ accountId: '', debit: '', credit: '' }, { accountId: '', debit: '', credit: '' }];
const cents = (v: string) => Math.round((Number(v) || 0) * 100);

function Write({ ov, fmt, act, busy }: PageProps) {
  const [mode, setMode] = useState<Mode>('out');
  const [date, setDate] = useState(today());
  const [memo, setMemo] = useState('');
  const [amount, setAmount] = useState('');
  const [kind, setKind] = useState('');
  const [cash, setCash] = useState('acct_1000');
  const [lines, setLines] = useState<Draft[]>(BLANK);
  const td = lines.reduce((n, l) => n + cents(l.debit), 0), tc = lines.reduce((n, l) => n + cents(l.credit), 0);
  const ready = mode === 'full'
    ? td > 0 && td === tc && lines.every((l) => l.accountId && (cents(l.debit) > 0) !== (cents(l.credit) > 0))
    : cents(amount) > 0 && !!kind && !!cash && kind !== cash;
  const set = (i: number, patch: Partial<Draft>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const post = () => act(async () => {
    const n = Number(amount);
    const legs = mode === 'full' ? lines.map((l) => ({ accountId: l.accountId, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0 }))
      : mode === 'out' ? [{ accountId: kind, debit: n, credit: 0 }, { accountId: cash, debit: 0, credit: n }]
        : [{ accountId: cash, debit: n, credit: 0 }, { accountId: kind, debit: 0, credit: n }];
    const r = await run<{ entry: Entry }>('je-post', { date, memo, lines: legs, source: 'daybook' });
    setMemo(''); setAmount(''); setLines(BLANK);
    return `${r.entry.number} is in the book: ${fmt(r.entry.totalDebit)} on ${day(r.entry.date)}.`;
  });
  return (
    <Sheet title="Write in the book">
      <form className={css.pad} onSubmit={(e) => { e.preventDefault(); void post(); }}>
        <div className={css.seg} role="group" aria-label="Kind of entry">
          {([['out', 'Money out'], ['in', 'Money in'], ['full', 'Debits and credits']] as const).map(([id, text]) => <button key={id} type="button" aria-pressed={mode === id} onClick={() => { setMode(id); setKind(''); }}>{text}</button>)}
        </div>
        <Field label="What was it?"><input required maxLength={200} value={memo} onChange={(e) => setMemo(e.target.value)} placeholder={mode === 'in' ? 'Deposit from M. Okafor' : 'Sandpaper and glue'} /></Field>
        {mode === 'full' ? (
          <>
            <Field label="Date"><input type="date" required value={date} onChange={(e) => setDate(e.target.value)} /></Field>
            {lines.map((l, i) => (
              <fieldset key={i} className={css.stack} style={{ gap: '0.4rem', borderTop: '1px solid var(--rule)', paddingTop: '0.5rem' }}>
                <AccountPick label={`Account ${i + 1}`} accounts={ov.accounts} value={l.accountId} onChange={(accountId) => set(i, { accountId })} />
                <div className={css.two}>
                  <Field label={`Debit ${i + 1}`}><input type="number" min="0" step="0.01" inputMode="decimal" value={l.debit} onChange={(e) => set(i, { debit: e.target.value, credit: '' })} /></Field>
                  <Field label={`Credit ${i + 1}`}><input type="number" min="0" step="0.01" inputMode="decimal" value={l.credit} onChange={(e) => set(i, { credit: e.target.value, debit: '' })} /></Field>
                </div>
                {lines.length > 2 && <button type="button" className={css.link} onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove account {i + 1}</button>}
              </fieldset>
            ))}
            <div className={css.row}>
              <button type="button" className={css.btn} onClick={() => setLines([...lines, { accountId: '', debit: '', credit: '' }])}>Add an account</button>
              <span role="status" className={css.note}>{td === tc ? (td ? `Balanced at ${fmt(td / 100)}` : 'Debits must equal credits') : `Out by ${fmt(Math.abs(td - tc) / 100)}`}</span>
            </div>
          </>
        ) : (
          <>
            <div className={css.two}>
              <Field label="Amount"><input type="number" required min="0.01" step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
              <Field label="Date"><input type="date" required value={date} onChange={(e) => setDate(e.target.value)} /></Field>
            </div>
            <AccountPick label={mode === 'in' ? 'What kind of money is it?' : 'What was it spent on?'} accounts={ov.accounts} value={kind} onChange={setKind} only={mode === 'in' ? ['revenue', 'equity', 'liability', 'asset'] : ['expense', 'cogs', 'asset', 'liability']} exclude={cash ? [cash] : []} />
            <AccountPick label={mode === 'in' ? 'Where did it go?' : 'Where did it come from?'} accounts={ov.accounts} value={cash} onChange={setCash} only={['asset', 'liability']} exclude={kind ? [kind] : []} />
          </>
        )}
        <button type="submit" className={css.main} disabled={busy || !ready}>Post entry</button>
        <p className={css.note}>{ov.lockedThrough ? `The books are closed through ${day(ov.lockedThrough)}, so date it later than that. ` : ''}Posted entries are never edited. If one is wrong you undo it, and both stay in the book.</p>
      </form>
    </Sheet>
  );
}
