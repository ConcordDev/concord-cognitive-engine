'use client';
import { useState } from 'react';
import { ask, day, maybe, money, monthName, moveMonth, num, plural, today, type Goal } from './data';
import { Meter, Pane, send, Sure } from './parts';
import type { Ready } from './useDesk';
import s from './desk.module.css';

function GoalForm({ desk, goal, done }: { desk: Ready; goal?: Goal; done: () => void }) {
  return (
    <form className={s.form} onSubmit={send(desk.act, async (v) => {
      const same = { name: v.name, target: num(v.target), monthlyContribution: maybe(v.monthly) ?? 0, targetDate: v.targetDate || (goal ? null : undefined) };
      const r = await ask<{ goal: Goal }>(goal ? 'goals-update' : 'goals-create', goal ? { id: goal.id, ...same } : { ...same, initialSaved: maybe(v.saved) ?? 0 });
      return `${r.goal.name} is saved.`;
    }, done)}>
      <div className={s.pair}><label>What for<input name="name" required maxLength={80} defaultValue={goal?.name} placeholder="New bike" /></label><label className={s.short}>Costs<input name="target" required inputMode="decimal" defaultValue={goal?.target} /></label></div>
      <div className={s.pair}>{!goal && <label>Saved already<input name="saved" inputMode="decimal" /></label>}<label>Plan a month<input name="monthly" inputMode="decimal" defaultValue={goal?.monthlyContribution || ''} /></label></div>
      <label>By when (optional)<input name="targetDate" type="date" min={goal ? undefined : today()} defaultValue={goal?.targetDate ?? ''} /></label>
      <button type="submit" className={goal ? s.quiet : s.go} disabled={desk.busy}>{goal ? 'Save goal' : 'Add goal'}</button>
    </form>
  );
}

/** What can truly be said about a goal from what was put in. */
export function standing(g: Goal) {
  if (g.remaining <= 0) return 'Reached';
  if (g.onTrack === true) return 'On track, from what you put in this month';
  if (g.onTrack === false) return `Needs ${money(g.neededPerMonth ?? 0)} a month to make ${day(g.targetDate)}`;
  if (g.targetDate) return `${money(g.neededPerMonth ?? 0)} a month reaches it by ${day(g.targetDate)}`;
  return g.etaDate ? `${money(g.monthlyContribution)} a month would get there in ${monthName(g.etaDate.slice(0, 7), true)}` : 'Set a monthly plan to see when';
}

function GoalPane({ desk, g, close }: { desk: Ready; g: Goal; close: () => void }) {
  const [out, setOut] = useState(false);
  return (
    <Pane title={g.name} close={close}>
      <p className={s.big}>{money(g.saved)} <span>of {money(g.target)}</span></p>
      <Meter part={g.saved} whole={g.target} label={`${g.progressPct}% saved`} /><p>{standing(g)}.</p>
      <form className={s.form} onSubmit={send(desk.act, async (v) => { const n = Math.abs(num(v.amount)); const r = await ask<{ goal: Goal }>('goals-contribute', { id: g.id, amount: out ? -n : n, note: v.note }); return r.goal.saved >= r.goal.target ? `${g.name} is fully saved.` : `${money(r.goal.saved)} saved for ${g.name}.`; })}>
        <div className={s.seg} role="group" aria-label="In or out"><button type="button" aria-pressed={!out} onClick={() => setOut(false)}>Put in</button><button type="button" aria-pressed={out} onClick={() => setOut(true)}>Took out</button></div>
        <div className={s.pair}><label className={s.short}>Amount<input name="amount" required inputMode="decimal" /></label><label>Note<input name="note" maxLength={120} /></label></div>
        <button type="submit" className={s.go} disabled={desk.busy}>Record it</button>
        <p className={s.hint}>This is your record. Move the money at your bank.</p>
      </form>
      <button type="button" className={s.quiet} disabled={desk.busy || !g.targetDate} title={g.targetDate ? undefined : 'Give it a date first'} onClick={() => void desk.act(async () => { const r = await ask<{ already?: boolean; date: string }>('add-to-calendar', { id: g.id }); return r.already ? 'It is already in your calendar.' : `In your calendar on ${day(r.date)}.`; })}>Put in Calendar</button>
      {g.contributions.length > 0 && <section><h3>Passbook</h3><ul className={s.lines}>{[...g.contributions].reverse().slice(0, 12).map((c, i) => <li key={c.id ?? c.at}><span>{day(c.day ?? c.at)}{c.note && <small>{c.note}</small>}</span><span className={s.row}>{money(c.amount)}{c.id && i < 5 && <Sure ask="Take it back" busy={desk.busy} onYes={() => void desk.act(async () => { await ask('goals-contribution-delete', { id: g.id, contributionId: c.id }); return 'Taken back.'; })}>Undo</Sure>}</span></li>)}</ul></section>}
      <details className={s.drawer}><summary>Change this goal</summary><GoalForm desk={desk} goal={g} done={() => undefined} /><Sure ask="Delete this goal" busy={desk.busy} onYes={() => void desk.act(async () => { await ask('goals-delete', { id: g.id }); return `${g.name} is gone.`; }).then((ok) => { if (ok) close(); })}>Delete goal</Sure></details>
    </Pane>
  );
}

const monthsTo = (iso: string) => { const [y, m] = today().split('-').map(Number), [yy, mm] = iso.split('-').map(Number); return Math.max(0, (yy - y) * 12 + mm - m); };
/** Each unfinished goal on one stretch of months: where the plan gets to, and the day it is wanted by. */
function Landing({ goals }: { goals: Goal[] }) {
  const rows = goals.filter((g) => g.remaining > 0 && (g.etaDate || g.targetDate)).map((g) => ({ g, eta: g.etaDate ? monthsTo(g.etaDate) : null, want: g.targetDate ? monthsTo(g.targetDate) : null }));
  if (!rows.length) return null;
  const last = Math.min(120, Math.max(3, ...rows.flatMap((r) => [r.eta ?? 0, r.want ?? 0]))), at = (n: number) => `${Math.min(100, (n / last) * 100)}%`, end = moveMonth(today().slice(0, 7), last);
  return (
    <section className={s.landing} aria-label="When each goal lands">
      <div className={s.head}><h2>When they land</h2><span className={s.tag}>Estimate</span></div>
      <ul>{rows.map(({ g, eta, want }) => <li key={g.id}><span>{g.name}</span><div aria-hidden="true">{eta != null && <i style={{ width: at(eta) }} data-late={(want != null && eta > want) || undefined} />}{want != null && <em style={{ left: at(want) }} />}</div>
        <small>{eta == null ? 'No monthly plan yet' : `${monthName(g.etaDate!.slice(0, 7), true)} at ${money(g.monthlyContribution, false)} a month`}{g.targetDate && `, wanted by ${monthName(g.targetDate.slice(0, 7), true)}`}</small></li>)}</ul>
      <p className={s.axis}><span>Now</span><span>{monthName(end, true)}</span></p>
      <p className={s.hint}>If you put in what you planned each month. The mark is the day you want it by.</p>
    </section>
  );
}

export function GoalsRoom({ desk, first }: { desk: Ready; first?: string }) {
  const { goals } = desk.books;
  const [open, setOpen] = useState(first);
  const chosen = goals.find((g) => g.id === open), saved = goals.reduce((n, g) => n + g.saved, 0), target = goals.reduce((n, g) => n + g.target, 0);
  return (
    <div className={s.goals}>
      <div className={s.top}>
        <div className={s.topLine}><h2>{goals.length ? `${money(saved)} saved of ${money(target)}` : 'What are you saving for?'}</h2></div>
        <ul className={s.passbooks}>{goals.map((g) => <li key={g.id}><button type="button" className={s.passbook} aria-pressed={open === g.id} onClick={() => setOpen(g.id)}>
          <span className={s.stamp} data-done={g.remaining <= 0 || undefined}>{Math.floor(g.progressPct)}%</span><b>{g.name}</b><strong>{money(g.saved)}</strong><span>{g.remaining > 0 ? `${money(g.remaining)} to go` : `${money(g.target)}, all there`}</span>
          <Meter part={g.saved} whole={g.target} label="" />
          <span className={s.entries}>{[...g.contributions].slice(-3).reverse().map((c) => <span key={c.id ?? c.at}><span>{day(c.day ?? c.at)}</span><span>{c.note}</span><span>{money(c.amount)}</span></span>)}{!g.contributions.length && <span><span>{g.saved > 0 ? `Started with ${money(g.saved)}` : 'Nothing put in yet'}</span></span>}</span>
          <small>{standing(g)}</small></button></li>)}
          {!goals.length && ['A rainy day fund', 'A trip', 'Paying off a card'].map((n) => <li key={n} className={s.passbook} data-ghost><b>{n}</b><span>Name yours on the right</span></li>)}</ul>
        <Landing goals={goals} />
      </div>
      <aside className={s.side}>
        {chosen ? <GoalPane key={chosen.id} desk={desk} g={chosen} close={() => setOpen(undefined)} /> : <section><h2>New goal</h2><GoalForm key={goals.length} desk={desk} done={() => undefined} />{goals.length > 0 && <p className={s.hint}>{plural(goals.length, 'goal')} on the desk. Open one to put money in.</p>}</section>}
      </aside>
    </div>
  );
}
