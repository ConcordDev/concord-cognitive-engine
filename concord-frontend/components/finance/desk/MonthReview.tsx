'use client';
import { useEffect, useState } from 'react';
import { ask, day, maybe, money, monthName, moveMonth, today, type Review } from './data';
import { Meter, send } from './parts';
import type { Ready } from './useDesk';
import s from './desk.module.css';

/** The month on one sheet: what happened, what still needs a person, and a line to remember it by. */
export function MonthReview({ desk, goTo, close }: { desk: Ready; goTo: (room: string) => void; close: () => void }) {
  const [month, setMonth] = useState(today().slice(0, 7));
  const [r, setR] = useState<Review | null>(null);
  const [error, setError] = useState('');
  const { prefs } = desk.books;
  useEffect(() => { let live = true; ask<Review>('month-review', { month }).then((x) => { if (live) { setR(x); setError(''); } }, (e: Error) => { if (live) setError(e.message); }); return () => { live = false; }; }, [month, desk.books]);
  const now = today().slice(0, 7), open = r?.steps.filter((x) => x.count) ?? [];
  return (
    <section className={s.review} aria-label="Review this month">
      <div className={s.reviewSheet}>
        <div className={s.head}><div className={s.monthPick}><button type="button" aria-label="Month before" onClick={() => setMonth(moveMonth(month, -1))}>‹</button><h2 aria-live="polite">{monthName(month)}</h2><button type="button" aria-label="Month after" disabled={month >= now} onClick={() => setMonth(moveMonth(month, 1))}>›</button></div><button type="button" className={s.close} aria-label="Close the review" onClick={close}>×</button></div>
        {error ? <p className={s.bad} role="alert">{error}</p> : !r ? <p className={s.wait} role="status">Adding up…</p> : <>
          <dl className={s.tally}><div><dt>Came in</dt><dd>{money(r.income)}</dd></div><div><dt>Went out</dt><dd>{money(r.spend)}</dd></div><div data-over={r.net < 0 || undefined}><dt>{r.net < 0 ? 'Short by' : 'Kept'}</dt><dd>{money(Math.abs(r.net))}</dd></div></dl>
          <div className={s.reviewTwo}><div><h3>{open.length ? 'Still to do' : r.transactionCount ? 'Nothing is waiting for you' : 'Nothing recorded in this month'}</h3>
          <ol className={s.steps}>{r.steps.map((x) => <li key={x.id} data-done={!x.count || undefined}>{x.count ? <button type="button" onClick={() => { desk.setMonth(month); goTo(x.room); }}><b>{x.label}</b><span>{x.names.join(', ')}{x.count > x.names.length ? ` and ${x.count - x.names.length} more` : ''}</span></button> : <span>{x.label}</span>}</li>)}</ol></div>
          {r.byCategory.length > 0 && <div><h3>Where it went</h3><ul className={s.went}>{r.byCategory.map((c) => <li key={c.category}><span>{c.category}</span><span>{money(c.amount)}</span><Meter part={c.amount} whole={r.byCategory[0].amount} label="" /></li>)}</ul></div>}</div>
        </>}
      </div>
      {r && <aside className={s.reviewSide}>
        <form key={month + (r.saved?.reviewedOn ?? '')} className={s.form} onSubmit={send(desk.act, async (v) => { await ask('month-review-save', { month, note: v.note }); return `${monthName(month)} is reviewed.`; }, () => undefined)}>
          <h3>{r.saved ? `Reviewed ${day(r.saved.reviewedOn)}` : 'Sign it off'}</h3><label>Something to remember<textarea name="note" rows={3} maxLength={500} defaultValue={r.saved?.note ?? ''} /></label>
          <button type="submit" className={s.go} disabled={desk.busy}>{r.saved ? 'Update the review' : `${monthName(month)} is reviewed`}</button></form>
        {r.past.length > 0 && <section><h3>Months you reviewed</h3><ul className={s.lines}>{[...r.past].reverse().map((p) => <li key={p.month}><button type="button" className={s.pick} onClick={() => setMonth(p.month)}><span>{monthName(p.month, true)}{p.note && <small>{p.note}</small>}</span><span className={s.amount} data-owed={p.net < 0 || undefined}>{money(p.net)}</span></button></li>)}</ul></section>}
        <form className={s.form} onSubmit={send(desk.act, async (v) => { await ask('preferences-set', { lowBalance: maybe(v.low) ?? null, largeTransaction: maybe(v.large) ?? null }); return 'Saved. “Worth a look” uses these from now on.'; }, () => undefined)}><h3>Tell me when</h3><div className={s.pair}><label>An account is under<input name="low" inputMode="decimal" defaultValue={prefs.lowBalance ?? ''} /></label><label>One purchase is over<input name="large" inputMode="decimal" defaultValue={prefs.largeTransaction ?? ''} /></label></div><button type="submit" className={s.quiet} disabled={desk.busy}>Save</button></form>
      </aside>}
    </section>
  );
}
