'use client';
import { useState } from 'react';
import { ask, className, day, money, moveMonth, plural, today, type Bill } from './data';
import { Envelope, Line, Meter, send, type Point } from './parts';
import { Accounts } from './Accounts';
import type { Ready } from './useDesk';
import s from './desk.module.css';

export const STARTERS = ['Groceries', 'Dining', 'Bills', 'Transportation', 'Shopping', 'Health'];
const RANGES = [['1M', 1], ['6M', 6], ['1Y', 12], ['All', 0]] as const;

export function whenDue(b: Bill) {
  const n = b.daysUntil ?? 0;
  return b.status === 'overdue' ? `${plural(-n, 'day')} late` : b.status === 'paid' ? `Paid ${day(b.lastPayment?.paidOn ?? b.lastPayment?.paidAt)}` : n === 0 ? 'Due today' : n === 1 ? 'Due tomorrow' : n <= 14 ? `Due in ${n} days` : `Due ${day(b.nextDue)}`;
}

/** An empty envelope with its name already on it, waiting for an amount. */
export function Blank({ desk, name }: { desk: Ready; name?: string }) {
  return (
    <form className={s.blank} aria-label={name ? `New envelope: ${name}` : 'New envelope'} onSubmit={send(desk.act, async (v) => {
      const category = name ?? v.category; const monthlyTarget = Number(v.monthlyTarget.replace(/[$,\s]/g, ''));
      if (!(monthlyTarget > 0)) throw new Error('Type how much this envelope gets each month.');
      await ask('envelopes-create', { category, monthlyTarget }); return `${category} gets ${money(monthlyTarget)} a month.`;
    })}>
      {name ? <b>{name}</b> : <input name="category" required maxLength={60} aria-label="Envelope name" placeholder="New envelope" list="desk-categories" />}
      <div className={s.row}><input name="monthlyTarget" required inputMode="decimal" aria-label={`Amount a month${name ? ` for ${name}` : ''}`} placeholder="$ a month" /><button type="submit" className={s.quiet} disabled={desk.busy}>Add</button></div>
    </form>
  );
}

/** The envelopes on the desk, with blanks filling the rest of the first rows. */
export function Envelopes({ desk, open, onOpen, blanks }: { desk: Ready; open?: string; onOpen: (id: string) => void; blanks: number }) {
  const { env, ledger } = desk.books, has = new Set(env.envelopes.map((e) => e.category.toLowerCase()));
  const spare = STARTERS.filter((c) => !has.has(c.toLowerCase())).slice(0, Math.max(0, blanks - env.envelopes.length));
  return (
    <div className={s.envelopes}>
      {env.envelopes.map((e) => { const newest = ledger.transactions.find((t) => t.amount < 0 && t.date.startsWith(env.month) && (t.category ?? '').toLowerCase() === e.category.toLowerCase()); return <Envelope key={`${e.id}-${newest?.id ?? ''}`} e={e} newest={newest} open={open === e.id} fresh={!!newest && desk.books.fresh.includes(newest.id)} onOpen={() => onOpen(e.id)} />; })}
      {spare.map((c) => <Blank key={c} desk={desk} name={c} />)}
      <Blank desk={desk} />
      <datalist id="desk-categories">{ledger.categories.filter((c) => !has.has(c.toLowerCase())).map((c) => <option key={c} value={c} />)}</datalist>
    </div>
  );
}
export function OverviewRoom({ desk, goTo }: { desk: Ready; goTo: (room: string, id?: string) => void }) {
  const { worth, points, env, bills, ahead, goals, held, subs, looks } = desk.books;
  const [range, setRange] = useState<(typeof RANGES)[number][0]>('1Y');
  const [allLooks, setAllLooks] = useState(false);
  const months = RANGES.find(([r]) => r === range)![1], from = months ? `${moveMonth(today().slice(0, 7), -months)}-${today().slice(8)}` : '';
  const shown = points.filter((p) => p.date >= from), first = shown[0], change = first ? worth.netWorth - first.total : 0;
  const line: Point[] = shown.map((p) => ({ date: p.date, value: p.total, note: p.auto ? '' : 'typed by you' }));
  const due = bills.filter((b) => b.status !== 'paid' && b.nextDue).slice(0, 5);
  const ahead2: Point[] = ahead.series.map((d) => ({ date: d.date, value: d.balance, note: (d.items ?? []).map((i) => i.label).join(', ') }));
  const live = subs.subscriptions.filter((x) => x.status !== 'cancelled' && !x.lapsed && !x.billId);
  const list = looks.filter((l) => !['subscriptions_detected', 'debt_on_record', 'goal_pacing', 'bill_overdue'].includes(l.kind));
  return (
    <div className={s.overview}>
      <div className={s.middle}>
        <section className={s.worth} aria-label="Net worth">
          <dl><div><dt>Assets</dt><dd>{money(worth.assets)}</dd></div><span aria-hidden="true">−</span><div><dt>Debts</dt><dd data-owed={worth.debts > 0 || undefined}>{money(worth.debts)}</dd></div><span aria-hidden="true">=</span><div data-total><dt>Net worth</dt><dd>{money(worth.netWorth)}</dd></div></dl>
          {line.length > 1 ? <>
            <div className={s.worthLine}><p><b>{change === 0 ? 'No change' : `${change > 0 ? 'Up' : 'Down'} ${money(Math.abs(change))}`}</b> since {day(first.date)}</p><div className={s.seg}>{RANGES.map(([r]) => <button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)}>{r}</button>)}</div></div>
            <Line key={range} points={line} label="Touch or point at the line to see a day" height={118} />
          </> : <p className={s.hint}>{desk.books.accounts.length ? points.length > 1 ? 'Nothing else was recorded in this stretch.' : 'A line is drawn here from the second day on, as your balances change.' : 'Add an account and your net worth starts here.'}{points.length > 1 && <> <button type="button" className={s.link} onClick={() => setRange('All')}>Show all of it</button></>}</p>}
        </section>
        <section className={s.top} aria-label="Envelopes">
          <div className={s.topLine}><h2>{env.envelopes.length ? env.totals.remaining < 0 ? `Your envelopes are ${money(-env.totals.remaining)} over` : `${money(env.totals.remaining)} left in your envelopes` : 'Set up your envelopes'}</h2><button type="button" className={s.brass} onClick={() => goTo('budgets')}>Open budgets</button></div>
          <Envelopes desk={desk} onOpen={(id) => goTo('budgets', id)} blanks={6} />
          <p className={s.caption}>An envelope fills only from recorded transactions — a typed plan moves nothing.</p>
        </section>
      </div>
      <aside className={s.side}>
        {list.length > 0 && <section><h2>Worth a look</h2><ul className={s.looks}>{list.slice(0, allLooks ? 40 : 3).map((l, i) => <li key={i} data-now={l.severity === 'attention' || undefined}><button type="button" onClick={() => goTo(l.room)}><b>{l.title}</b><span>{l.detail}</span></button></li>)}</ul>{list.length > 3 && <button type="button" className={s.link} onClick={() => setAllLooks(!allLooks)}>{allLooks ? 'Show fewer' : `Show ${list.length - 3} more`}</button>}</section>}
        <section><div className={s.head}><h2>Bills</h2><button type="button" className={s.link} onClick={() => goTo('bills')}>All bills</button></div>
          {due.length ? <ul className={s.lines}>{due.map((b) => <li key={b.id}><button type="button" className={s.pick} onClick={() => goTo('bills', b.id)}><span>{b.name}<small data-owed={b.status === 'overdue' || undefined}>{whenDue(b)}</small></span><span className={s.amount}>{money(b.amount)}</span></button></li>)}</ul>
            : bills.length ? <p>Everything due is paid.</p> : <p className={s.hint}>Add a bill once and its due days come round by themselves.</p>}</section>
        <section><div className={s.head}><h2>Next 45 days</h2><span className={s.tag}>Estimate</span></div>
          <Line points={ahead2} dots label={`Lowest ${money(ahead.lowestBalance)} on ${day(ahead.lowestDate)}`} height={96} />
          <details className={s.basis}><summary>What is counted</summary><ul>{ahead.basis.map((b) => <li key={b}>{b}</li>)}</ul></details></section>
        <section><div className={s.head}><h2>Goals</h2><button type="button" className={s.link} onClick={() => goTo('goals')}>All goals</button></div>
          {goals.length ? <ul className={s.lines}>{goals.slice(0, 3).map((g) => <li key={g.id}><button type="button" className={s.pick} onClick={() => goTo('goals', g.id)}><span>{g.name}<Meter part={g.saved} whole={g.target} label={`${g.progressPct}% saved`} /></span><span className={s.amount}>{money(g.saved, false)}<small>of {money(g.target, false)}</small></span></button></li>)}</ul> : <p className={s.hint}>Name something you are saving for.</p>}</section>
        <section><div className={s.head}><h2>Investments</h2><button type="button" className={s.link} onClick={() => goTo('investments')}>{held.holdings.length ? 'Holdings' : 'Add a holding'}</button></div>
          {held.allocation.length ? <Shares held={held.allocation} /> : <p className={s.hint}>What you hold, at prices you type.</p>}</section>
        <section><div className={s.head}><h2>Subscriptions</h2><button type="button" className={s.link} onClick={() => goTo('subscriptions')}>Decide</button></div>
          <p>{live.length ? <><b>{money(subs.monthlyTotal)}</b> a month across {plural(live.length, 'repeating charge')}</> : <span className={s.hint}>Charges that repeat are found in your transactions.</span>}</p></section>
      </aside>
      <Accounts desk={desk} />
    </div>
  );
}

export function Shares({ held }: { held: { assetClass: string; value: number; pct: number }[] }) {
  return <div className={s.shares}><div role="img" aria-label={held.map((h) => `${className(h.assetClass)} ${h.pct}%`).join(', ')}>{held.map((h, i) => <i key={h.assetClass} data-c={i % 7} style={{ width: `${h.pct}%` }} />)}</div><ul>{held.map((h, i) => <li key={h.assetClass}><i data-c={i % 7} />{className(h.assetClass)}<b>{h.pct}%</b></li>)}</ul></div>;
}
