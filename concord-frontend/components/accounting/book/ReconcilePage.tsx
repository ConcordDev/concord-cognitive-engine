'use client';

/** The bank's list beside the book's. Nothing matches or posts itself: the person says yes each time. */
import { useState } from 'react';
import { AccountPick, day, Field, run, Sheet, Sum, today, type BankLine, type PageProps } from './kit';
import { readStatement, type Statement } from './statement';
import css from './book.module.css';

export interface Suggestion { txnId: string; entryId: string; entryNumber: string; amount: number; txnDate: string; entryDate: string; daysApart: number }
type View = 'open' | 'done';

export default function ReconcilePage({ ov, fmt, act, busy, suggestions }: PageProps & { suggestions: Suggestion[] }) {
  const [view, setView] = useState<View>('open');
  const [pick, setPick] = useState<Record<string, string>>({});
  const p = ov.reconcile;
  const paired = new Set(suggestions.map((s) => s.txnId));
  const isDone = (t: BankLine) => !!(t.accountId || t.matchedEntryId);
  const open = ov.bankTxns.filter((t) => !isDone(t) && !paired.has(t.id)), done = ov.bankTxns.filter(isDone);
  const chosen = open.filter((t) => pick[t.id]);
  const file = (picks: BankLine[]) => act(async () => {
    const r = await run<{ accepted: number; errors: { error: string }[] }>('bank-feeds-bulk-accept', { picks: picks.map((t) => ({ txnId: t.id, accountId: pick[t.id] })) });
    setPick({});
    if (!r.accepted) throw new Error(r.errors[0]?.error || 'Nothing was posted.');
    return `${r.accepted} ${r.accepted === 1 ? 'line is' : 'lines are'} in the book.${r.errors.length ? ` ${r.errors.length} could not be posted: ${r.errors[0].error}` : ''}`;
  });
  const sort = () => act(async () => {
    const r = await run<{ suggestions: { txnId: string; suggestedAccountId: string }[] }>('bank-feeds-bulk-suggest');
    const found = r.suggestions.filter((s) => s.suggestedAccountId && open.some((t) => t.id === s.txnId));
    setPick({ ...Object.fromEntries(found.map((s) => [s.txnId, s.suggestedAccountId])), ...pick });
    return found.length ? `Filled in a guess for ${found.length}. Check each one, then post them.` : 'Nothing to go on yet. Choose the accounts yourself.';
  });
  return (
    <div className={css.split}>
      <div className={css.stack}>
        {suggestions.length > 0 && (
          <Sheet title="Is this the same money?" aside={<span className={css.note}>Same amount, within 14 days</span>}>
            <ul className={css.lines}>
              {suggestions.map((s) => {
                const t = ov.bankTxns.find((x) => x.id === s.txnId), e = ov.entries.find((x) => x.id === s.entryId);
                return (
                  <li key={s.txnId} className={css.pair}>
                    <p><b>{t?.description || 'Bank line'}</b><span className={css.note}>bank, {day(s.txnDate)}</span></p>
                    <Sum><b>{fmt(s.amount)}</b></Sum>
                    <p><b>{e?.memo || s.entryNumber}</b><span className={css.note}>{s.entryNumber}, {day(s.entryDate)}</span></p>
                    <button type="button" className={css.main} disabled={busy} aria-label={`Match ${t?.description || s.entryNumber}`} onClick={() => act(async () => { await run('reconcile-confirm', { txnId: s.txnId, entryId: s.entryId }); return `${s.entryNumber} matches the bank.`; })}>Match</button>
                  </li>
                );
              })}
            </ul>
          </Sheet>
        )}
        <Sheet title="Bank lines" aside={<>
          <span className={css.note}>{p.total ? `${p.matched} of ${p.total} settled` : ''}</span>
          <div className={css.seg} role="group" aria-label="Which bank lines">{([['open', `To sort ${open.length}`], ['done', `Settled ${done.length}`]] as const).map(([id, t]) => <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}>{t}</button>)}</div>
        </>}>
          {view === 'open' && open.length > 0 && (
            <div className={css.row} style={{ padding: '0.6rem 0.9rem', borderBottom: '1px solid var(--rule)' }}>
              <span className={css.note} style={{ flex: 1, minWidth: '12rem' }}>Say what each one was. Posting writes it in the book and settles the line.</span>
              <button type="button" className={css.btn} disabled={busy} onClick={sort}>Fill in guesses</button>
              <button type="button" className={css.main} disabled={busy || !chosen.length} onClick={() => file(chosen)}>Post {chosen.length || ''}</button>
            </div>
          )}
          {(view === 'open' ? open : done).length === 0
            ? <p className={css.empty}>{view === 'done' ? 'Nothing is settled yet.' : ov.bankTxns.length ? 'Every bank line is accounted for.' : 'Bring in a statement from your bank and check it against the book.'}</p>
            : (
              <ul className={css.lines}>
                {(view === 'open' ? open : done).map((t) => (
                  <li key={t.id} className={css.row}>
                    <span style={{ flex: '1 1 11rem', minWidth: 0 }}><b>{t.description}</b> <span className={css.note}>{day(t.date)}</span></span>
                    <Sum><b>{fmt(t.amount)}</b></Sum>
                    {view === 'open' ? (
                      <div style={{ flex: '0 1 15rem' }}><AccountPick label={`What was ${t.description}?`} accounts={ov.accounts} value={pick[t.id] || ''} onChange={(id) => setPick({ ...pick, [t.id]: id })} /></div>
                    ) : (
                      <button type="button" className={css.link} disabled={busy} onClick={() => act(async () => {
                        if (t.accountId) { await run('bank-feeds-uncategorize', { txnId: t.id, date: today() }); return 'The entry is undone and the line is back to sort.'; }
                        await run('reconcile-unmatch', { txnId: t.id }); return 'Unmatched. The entry is untouched.';
                      })}>{t.accountId ? 'Undo' : 'Unmatch'}</button>
                    )}
                  </li>
                ))}
              </ul>
            )}
        </Sheet>
      </div>
      <BringIn {...{ ov, fmt, act, busy }} />
    </div>
  );
}

function BringIn({ fmt, act, busy }: PageProps) {
  const [text, setText] = useState('');
  const [dayFirst, setDayFirst] = useState<boolean | undefined>();
  const [form, setForm] = useState({ description: '', amount: '', date: today() });
  const found: Statement | null = text.trim() ? readStatement(text, dayFirst) : null;
  return (
    <div className={css.stack}>
      <Sheet title="Bring in a statement">
        <div className={css.pad}>
          <Field label="CSV, OFX or QFX file from your bank"><input type="file" accept=".csv,.ofx,.qfx,.txt,.tsv" onChange={async (e) => { const f = e.target.files?.[0]; setDayFirst(undefined); setText(f ? await f.text() : ''); e.target.value = ''; }} /></Field>
          <Field label="Or paste the rows"><textarea rows={4} value={text} onChange={(e) => { setText(e.target.value); setDayFirst(undefined); }} placeholder={'Date,Description,Amount\n2026-12-01,Timber,-82.40'} /></Field>
          {found && (
            <>
              {(found.dayFirstUnclear || dayFirst !== undefined) && (
                <div role="group" aria-label="Date order" className={css.seg}>{([[false, 'Month first'], [true, 'Day first']] as const).map(([v, t]) => <button key={t} type="button" aria-pressed={dayFirst === v} onClick={() => setDayFirst(v)}>{t}</button>)}</div>
              )}
              {found.dayFirstUnclear && <p className={css.note}>These dates read both ways. Say which comes first.</p>}
              <ul className={css.note}>{found.lines.slice(0, 4).map((l, i) => <li key={i}>{day(l.date)}, {l.description}, <Sum>{fmt(l.amount)}</Sum></li>)}{found.lines.length > 4 && <li>and {found.lines.length - 4} more</li>}</ul>
              {found.skipped.length > 0 && <p className={css.note}>{found.skipped.length} left out. {found.skipped.slice(0, 3).join('. ')}.</p>}
              <button type="button" className={css.main} disabled={busy || !found.lines.length || found.dayFirstUnclear} onClick={() => act(async () => {
                const r = await run<{ count: number; deduped: number; rejected: { reason: string }[] }>('bank-feeds-import', { txns: found.lines, source: 'statement-import' });
                setText('');
                return `${r.count} bank ${r.count === 1 ? 'line' : 'lines'} brought in.${r.deduped ? ` ${r.deduped} were here already.` : ''}${r.rejected.length ? ` ${r.rejected.length} refused: ${r.rejected[0].reason}.` : ''}`;
              })}>Bring in {found.lines.length} {found.lines.length === 1 ? 'line' : 'lines'}</button>
            </>
          )}
        </div>
      </Sheet>
      <Sheet title="Add one by hand">
        <form className={css.pad} onSubmit={(e) => { e.preventDefault(); void act(async () => {
          const r = await run<{ count: number; rejected: { reason: string }[] }>('bank-feeds-import', { txns: [{ ...form, amount: Number(form.amount) }], source: 'manual-import' });
          if (!r.count) throw new Error(r.rejected[0]?.reason || 'That line is already here.');
          setForm({ description: '', amount: '', date: today() });
          return 'Bank line added.';
        }); }}>
          <Field label="What the bank calls it"><input required value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
          <div className={css.two}>
            <Field label="Amount (minus if out)"><input type="number" required step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></Field>
            <Field label="Date"><input type="date" required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></Field>
          </div>
          <button type="submit" className={css.btn} disabled={busy}>Add line</button>
        </form>
      </Sheet>
    </div>
  );
}
