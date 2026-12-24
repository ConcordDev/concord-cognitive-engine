'use client';
import { useState } from 'react';
import { ask, CADENCE, day, money, plural, today, type Sub } from './data';
import type { Ready } from './useDesk';
import s from './desk.module.css';

const WORD: Record<Sub['status'], string> = { active: 'Not decided', keep: 'Keeping', review: 'To review', cancelled: 'You cancelled it' };
export function SubscriptionsRoom({ desk, goTo }: { desk: Ready; goTo: (room: string, id?: string) => void }) {
  const { subs } = desk.books;
  const [open, setOpen] = useState<string>();
  const billed = subs.subscriptions.filter((x) => x.billId && !x.lapsed && x.status !== 'cancelled'), live = subs.subscriptions.filter((x) => !x.billId && x.status !== 'cancelled' && !x.lapsed), gone = subs.subscriptions.filter((x) => !live.includes(x) && !billed.includes(x));
  const saves = live.filter((x) => x.status === 'review').reduce((n, x) => n + x.monthlyAmount * 12, 0);
  const mark = (x: Sub, status: Sub['status']) => void desk.act(async () => { await ask('subscriptions-mark', { id: x.id, status }); return status === 'cancelled' ? `Marked. Cancel it with ${x.merchant} too: Concord did not do that for you.` : status === 'keep' ? `Keeping ${x.merchant}.` : status === 'review' ? `${x.merchant} is on your list to review.` : `${x.merchant} is undecided again.`; });
  const row = (x: Sub) => (
    <li key={x.id} className={s.sub} data-status={x.status}>
      <div className={s.subMain}><b>{x.merchant}</b><span className={s.hint}>{CADENCE[x.cadence]}, {x.lapsed ? `last seen ${day(x.lastChargedAt)}` : `${x.nextEstimated.slice(0, 10) < today() ? 'expected' : 'next'} about ${day(x.nextEstimated)}`}</span>
        {x.priceChange && !x.lapsed && <span className={s.flag}>{x.priceChange.to > x.priceChange.from ? 'Went up' : 'Went down'} from {money(x.priceChange.from)} to {money(x.priceChange.to)} on {day(x.priceChange.on)}</span>}
        {x.chargedAfterCancel && <span className={s.flag}>Charged again on {day(x.lastChargedAt)}, after you cancelled</span>}
        <button type="button" className={s.link} aria-expanded={open === x.id} onClick={() => setOpen(open === x.id ? undefined : x.id)}>{plural(x.occurrences, 'charge')}</button></div>
      <p className={s.subCost}><b>{money(x.chargeAmount)}</b><span>{money(x.monthlyAmount * 12)} a year</span></p>
      <div className={s.subAct}>{x.lapsed && x.status !== 'cancelled' ? <span className={s.hint}>Seems to have stopped</span> : <div className={s.seg} role="group" aria-label={`Decide on ${x.merchant}: ${WORD[x.status]}`}>{([['keep', 'Keep'], ['review', 'Review'], ['cancelled', 'Cancelled']] as const).map(([k, l]) => <button key={k} type="button" disabled={desk.busy} aria-pressed={x.status === k} onClick={() => mark(x, x.status === k ? 'active' : k)}>{l}</button>)}</div>}
        {!x.lapsed && x.status !== 'cancelled' && <button type="button" className={s.link} disabled={desk.busy} onClick={() => void desk.act(async () => { const r = await ask<{ already?: boolean; date: string }>('add-to-calendar', { id: x.id }); return r.already ? 'It is already in your calendar.' : `Calendar will ask you to decide on ${day(r.date)}.`; })}>Remind me before the next one</button>}
        {!x.lapsed && x.status !== 'cancelled' && <button type="button" className={s.link} disabled={desk.busy} onClick={() => void desk.act(async () => { await ask('bills-add', { name: x.merchant, amount: x.chargeAmount, cadence: x.cadence, firstDue: x.nextEstimated.slice(0, 10), category: x.category || 'Bills', autopay: true }); return `${x.merchant} is a bill now, due ${day(x.nextEstimated)}.`; })}>Make it a bill</button>}</div>
      {open === x.id && <ul className={s.evidence}>{[...(x.evidence ?? [])].reverse().slice(0, 24).map((c, i) => <li key={i}><span>{day(c.date, true)}</span><span>{money(c.amount)}</span></li>)}</ul>}
    </li>
  );
  if (!subs.subscriptions.length) return <div className={s.wait}><b>No repeating charges found</b><p>When the same place charges you a steady amount at a steady pace, it is listed here. Two charges are enough. A bank statement is the quickest way in.</p><button type="button" className={s.go} onClick={() => goTo('budgets')}>Go to receipts</button></div>;
  return (
    <div className={s.subs}>
      <dl className={s.tally}><div><dt>A month</dt><dd>{money(subs.monthlyTotal)}</dd></div><div><dt>A year</dt><dd>{money(subs.yearlyTotal)}</dd></div>{saves > 0 && <div><dt>Marked to review</dt><dd>{money(saves)} a year</dd></div>}</dl>
      <ul>{live.map(row)}</ul>
      {billed.length > 0 && <section><h2>Already in your bills</h2><p className={s.hint}>Not in the total above, so nothing is counted twice.</p><ul className={s.lines}>{billed.map((x) => <li key={x.id}><span>{x.merchant}<small>{plural(x.occurrences, 'charge')} seen</small></span><button type="button" className={s.link} onClick={() => goTo('bills', x.billId!)}>{x.billName}</button></li>)}</ul></section>}
      {gone.length > 0 && <><h2>Stopped or cancelled</h2><ul>{gone.map(row)}</ul></>}
      <p className={s.hint}>Found from transactions you recorded. Cancelling happens with the company; this keeps track of what you decided, and says so if they charge you again.</p>
    </div>
  );
}
