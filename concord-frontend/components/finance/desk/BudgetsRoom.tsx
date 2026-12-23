'use client';
import { useEffect, useState } from 'react';
import { ask, day, maybe, money, monthName, moveMonth, num, plural, today, type Envelope, type Envelopes as Budget } from './data';
import { Line, Meter, Pane, send, Sure } from './parts';
import { Envelopes } from './OverviewRoom';
import { AddReceipt, Receipts, WalletSlips } from './Receipts';
import { ImportPane } from './ImportPane';
import { Household } from './Household';
import type { Ready } from './useDesk';
import s from './desk.module.css';

function EnvelopePane({ desk, e, close }: { desk: Ready; e: Envelope; close: () => void }) {
  const [mode, setMode] = useState<string>(e.rule?.mode ?? (e.rolloverEnabled === false ? 'reset' : 'full'));
  return (
    <Pane title={e.category} close={close}>
      <dl className={s.tally}><div><dt>Planned</dt><dd>{money(e.planned)}</dd></div>{e.carriedIn > 0 && <div><dt>Brought over</dt><dd>{money(e.carriedIn)}</dd></div>}<div><dt>Spent</dt><dd>{money(e.spentThisMonth)}</dd></div><div data-over={e.remaining < 0 || undefined}><dt>{e.remaining < 0 ? 'Over by' : 'Remaining'}</dt><dd>{money(Math.abs(e.remaining))}</dd></div></dl>
      {e.savedToGoal > 0 && <p className={s.hint}>{money(e.savedToGoal)} went past its limit in earlier months, free to put toward a goal.</p>}
      <details className={s.drawer}><summary>Record something in {e.category}</summary><AddReceipt desk={desk} category={e.category} /></details>
      <details className={s.drawer}><summary>Change the plan</summary>
        <form className={s.form} onSubmit={send(desk.act, async (v) => {
          const cap = mode === 'capped' ? num(v.cap, 'limit') : 0;
          const r = await ask<{ transactionsMoved: number }>('envelopes-update', { id: e.id, category: v.category, monthlyTarget: num(v.target), rolloverEnabled: mode !== 'reset' });
          await ask('rollover-rule-set', { envelopeId: e.id, mode, cap });
          return `${v.category} is saved.${r.transactionsMoved ? ` ${plural(r.transactionsMoved, 'transaction')} came along to the new name.` : ''}`;
        }, () => undefined)}>
          <div className={s.pair}><label>Name<input name="category" required maxLength={60} defaultValue={e.category} /></label><label className={s.short}>A month<input name="target" required inputMode="decimal" defaultValue={e.monthlyTarget} /></label></div>
          <label>What is left at the end of a month<select value={mode} onChange={(x) => setMode(x.target.value)}><option value="full">Stays in the envelope</option><option value="capped">Stays, up to a limit</option><option value="reset">Starts fresh each month</option></select></label>
          {mode === 'capped' && <label>Limit<input name="cap" required inputMode="decimal" defaultValue={e.rule?.cap || ''} /></label>}
          <div className={s.row}><button type="submit" className={s.quiet} disabled={desk.busy}>Save plan</button><Sure ask="Remove this envelope" busy={desk.busy} onYes={() => void desk.act(async () => { await ask('envelopes-delete', { id: e.id }); return `${e.category} is gone. Its receipts stay recorded.`; }).then((ok) => { if (ok) close(); })}>Remove envelope</Sure></div>
          <p className={s.hint}>A new amount starts this month. Finished months keep the plan they had.</p>
        </form></details>
      <Receipts desk={desk} category={e.category} month={desk.month} />
    </Pane>
  );
}

function Income({ desk }: { desk: Ready }) {
  const { env } = desk.books;
  return (
    <form key={`${env.monthlyIncome}-${env.payDay}`} className={s.income} onSubmit={send(desk.act, async (v) => { const r = await ask<{ monthlyIncome: number }>('monthly-income-set', { monthlyIncome: num(v.value), payDay: maybe(v.payDay, 'day') ?? null }); return `${money(r.monthlyIncome)} comes in each month.`; }, () => undefined)}>
      <label>Comes in each month<input name="value" required inputMode="decimal" defaultValue={env.monthlyIncome || ''} placeholder="$" /></label>
      <label className={s.short}>On day<input name="payDay" inputMode="numeric" pattern="([1-9]|[12][0-9]|3[01])" title="A day from 1 to 31" defaultValue={env.payDay ?? ''} placeholder="1–31" /></label>
      <button type="submit" className={s.quiet} disabled={desk.busy}>Save</button>
    </form>
  );
}

/** Everything spent, day by day, against everything planned. */
function Pace({ env }: { env: Budget }) {
  const { spentByDay: days, month } = env, room = env.totals.planned + env.totals.carriedIn, now = days.at(-1);
  if (days.length < 2 || !now?.total) return null;
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10), left = room - now.total;
  return (
    <section className={s.strip} aria-label="Spending so far">
      <h2>{money(now.total)} spent {now.date < last ? `by ${day(now.date)}` : `in ${monthName(month)}`}</h2>
      <Line height={104} until={last} limit={room || undefined} points={days.map((d) => ({ date: d.date, value: d.total, note: d.names.join(', ') }))} label={room ? left < 0 ? `${money(-left)} past everything you planned, envelopes or not` : `${money(left)} below the dashed line, which is everything you planned` : 'Make an envelope and your plan is drawn here too'} />
    </section>
  );
}

interface Trend { series: { month: string; income: number; spend: number; net: number; partial: boolean }[]; avgMonthlySpend: number; avgMonthlyIncome: number }
interface Flow { income: number; totalSpend: number; netCashFlow: number; nodes: { id: string; label: string }[]; links: { source: string; target: string; value: number }[] }
interface Week { text: string }
function Months({ desk }: { desk: Ready }) {
  const [data, setData] = useState<{ trend: Trend; flow: Flow; week: Week } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    Promise.all([ask<Trend>('monthly-trend', { months: 12 }), ask<Flow>('cashflow-sankey', { month: desk.month }), ask<Week>('weekly-commentary')]).then(([trend, flow, week]) => { if (live) setData({ trend, flow, week }); }, (e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [desk.month, desk.books]);
  if (error) return <p className={s.bad} role="alert">{error}</p>;
  if (!data) return <p className={s.wait} role="status">Adding up…</p>;
  const { trend, flow, week } = data, top = Math.max(1, ...trend.series.flatMap((m) => [m.income, m.spend])), cats = flow.links.filter((l) => l.target.startsWith('cat:'));
  if (!trend.series.length) return <p className={s.wait}>Once a transaction is recorded, each month is added up here.</p>;
  return (
    <section className={s.months}>
      <h3>Month by month</h3>
      <div className={s.legend}><span><i data-in />In</span><span><i />Out</span></div>
      <ul className={s.bars}>{trend.series.map((m) => <li key={m.month}><button type="button" aria-pressed={m.month === desk.month} onClick={() => desk.setMonth(m.month)} aria-label={`${monthName(m.month, true)}: ${money(m.income)} in, ${money(m.spend)} out`}><span><i data-in style={{ height: `${(m.income / top) * 100}%` }} /><i style={{ height: `${(m.spend / top) * 100}%` }} /></span><small>{monthName(m.month).slice(0, 3)}</small></button></li>)}</ul>
      <p className={s.hint}>{trend.series.some((m) => !m.partial) ? `Finished months average ${money(trend.avgMonthlyIncome, false)} in and ${money(trend.avgMonthlySpend, false)} out.` : 'Averages start once a month is finished.'}</p>
      <h3>Where {monthName(desk.month)} went</h3>
      {cats.length ? <ul className={s.went}>{cats.sort((a, b) => b.value - a.value).map((c) => <li key={c.target}><span>{c.target.slice(4)}</span><span>{money(c.value)}</span><Meter part={c.value} whole={cats[0].value} label="" /></li>)}</ul> : <p className={s.hint}>Nothing spent yet.</p>}
      {flow.income + flow.totalSpend > 0 && <p>{money(flow.income)} in, {money(flow.totalSpend)} out: <b>{flow.netCashFlow < 0 ? `${money(-flow.netCashFlow)} short` : `${money(flow.netCashFlow)} kept`}</b>.</p>}
      <h3>This week</h3><p>{week.text}</p>
    </section>
  );
}

interface Rule { id: string; matchText: string; matchKind: string; category: string }
function Rules({ desk }: { desk: Ready }) {
  const [rules, setRules] = useState<Rule[] | null>(null);
  useEffect(() => { ask<{ rules: Rule[] }>('rules-list').then((r) => setRules(r.rules), () => setRules([])); }, [desk.books]);
  return (
    <section className={s.form}>
      <p>New transactions are sorted by your rules first, then by the words in them.</p>
      {rules && rules.length > 0 && <ul className={s.lines}>{rules.map((r) => <li key={r.id}><span>{r.matchKind === 'starts_with' ? 'Starts with' : r.matchKind === 'regex' ? 'Pattern' : 'Has'} “{r.matchText}”<small>goes in {r.category}</small></span><Sure ask="Delete rule" busy={desk.busy} onYes={() => void desk.act(async () => { await ask('rules-delete', { id: r.id }); return 'That rule is gone. What it sorted stays where it is.'; })}>Delete</Sure></li>)}</ul>}
      <form className={s.form} onSubmit={send(desk.act, async (v) => { const r = await ask<{ changed: number }>('rules-create', { matchText: v.matchText, matchKind: v.matchKind, category: v.category, applyToPast: v.past === 'on' }); return `Rule saved.${r.changed ? ` ${plural(r.changed, 'transaction')} moved.` : ''}`; })}>
        <div className={s.pair}><label className={s.short}>When it<select name="matchKind"><option value="contains">has</option><option value="starts_with">starts with</option></select></label><label>These words<input name="matchText" required maxLength={80} /></label></div>
        <label>Put it in<input name="category" required maxLength={60} list="desk-all" /></label><datalist id="desk-all">{desk.books.ledger.categories.map((c) => <option key={c} value={c} />)}</datalist>
        <label className={s.check}><input type="checkbox" name="past" defaultChecked /> Move the ones already here too</label>
        <button type="submit" className={s.quiet} disabled={desk.busy}>Add rule</button>
      </form>
    </section>
  );
}

const SIDES = [['receipts', 'Receipts'], ['months', 'Months'], ['rules', 'Rules'], ['shared', 'Shared']] as const;
export function BudgetsRoom({ desk, first }: { desk: Ready; first?: string }) {
  const { env, ledger } = desk.books;
  const [open, setOpen] = useState(first);
  const [side, setSide] = useState<(typeof SIDES)[number][0]>(SIDES.some(([k]) => k === first) ? (first as 'shared') : 'receipts');
  const [bringing, setBringing] = useState(false);
  const chosen = env.envelopes.find((e) => e.id === open), toPlan = env.monthlyIncome - env.totals.planned, now = today().slice(0, 7);
  const copy = env.month === now;
  return (
    <div className={s.budgets}>
      <div className={s.top}>
        <div className={s.topLine}>
          <div className={s.monthPick}><button type="button" aria-label="Month before" onClick={() => desk.setMonth(moveMonth(desk.month, -1))}>‹</button><h2 aria-live="polite">{monthName(desk.month)}</h2><button type="button" aria-label="Month after" disabled={desk.month >= now} onClick={() => desk.setMonth(moveMonth(desk.month, 1))}>›</button></div>
          <dl className={s.brassLine}><div><dt>Planned</dt><dd>{money(env.totals.planned)}</dd></div>{env.totals.carriedIn > 0 && <div><dt>Brought over</dt><dd>{money(env.totals.carriedIn)}</dd></div>}<div><dt>Spent</dt><dd>{money(env.totals.spent)}</dd></div><div><dt>{env.totals.remaining < 0 ? 'Over' : 'Left'}</dt><dd>{money(Math.abs(env.totals.remaining))}</dd></div></dl>
        </div>
        <Envelopes desk={desk} open={chosen?.id} onOpen={setOpen} blanks={copy ? 8 : 0} />
        {env.outsideTotal > 0 && <div className={s.loose}><p><b>{money(env.outsideTotal)}</b> spent with no envelope</p><ul>{env.outside.map((o) => <li key={o.category}>{o.category} {money(o.amount)}{copy && o.category !== 'Other' && <button type="button" className={s.brass} disabled={desk.busy} onClick={() => void desk.act(async () => { await ask('envelopes-create', { category: o.category, monthlyTarget: Math.ceil(o.amount / 10) * 10 }); return `${o.category} has an envelope at ${money(Math.ceil(o.amount / 10) * 10)} a month. Open it to change that.`; })}>Make one</button>}</li>)}</ul></div>}
        <Pace env={env} />
        <div className={s.plan}><Income desk={desk} /><p>{env.monthlyIncome ? toPlan < 0 ? <><b>{money(-toPlan)}</b> more is planned than comes in.</> : toPlan > 0 ? <><b>{money(toPlan)}</b> has no envelope yet.</> : 'Every dollar has an envelope.' : 'Say what comes in, and what is not yet planned shows here.'}</p></div>
      </div>
      <aside className={s.side}>
        {chosen ? <EnvelopePane key={chosen.id} desk={desk} e={chosen} close={() => setOpen(undefined)} /> : bringing ? <ImportPane desk={desk} close={() => setBringing(false)} /> : <>
          <div className={s.sideTabs}>{SIDES.map(([k, l]) => <button key={k} type="button" aria-pressed={side === k} onClick={() => setSide(k)}>{l}</button>)}</div>
          {side === 'receipts' ? <><details className={s.drawer} open={!ledger.count}><summary>Record something</summary><AddReceipt desk={desk} /></details><button type="button" className={s.quiet} onClick={() => setBringing(true)}>Import a statement</button><Receipts desk={desk} month={desk.month} /><WalletSlips desk={desk} /></>
            : side === 'months' ? <Months desk={desk} /> : side === 'rules' ? <Rules desk={desk} /> : <Household desk={desk} />}
        </>}
      </aside>
    </div>
  );
}
