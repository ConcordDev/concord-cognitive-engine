'use client';
import { useState } from 'react';
import { ask, CADENCE, day, maybe, money, monthName, moveMonth, num, plural, today, type Bill } from './data';
import { Line, Pane, send, Sure } from './parts';
import { whenDue } from './OverviewRoom';
import type { Ready } from './useDesk';
import s from './desk.module.css';

export function BillForm({ desk, bill, onDay, done }: { desk: Ready; bill?: Bill; onDay?: string; done: () => void }) {
  return (
    <form className={s.form} onSubmit={send(desk.act, async (v) => {
      const r = await ask<{ bill: Bill }>(bill ? 'bills-update' : 'bills-add', { id: bill?.id, name: v.name, amount: num(v.amount), cadence: v.cadence, firstDue: v.firstDue, category: v.category, autopay: v.autopay === 'on' });
      return `${r.bill.name} is due ${day(r.bill.nextDue)}.`;
    }, done)}>
      <div className={s.pair}><label>Bill<input name="name" required maxLength={80} defaultValue={bill?.name} /></label><label className={s.short}>Amount<input name="amount" required inputMode="decimal" defaultValue={bill?.amount} /></label></div>
      <div className={s.pair}><label>How often<select name="cadence" defaultValue={bill?.cadence ?? 'monthly'}>{Object.entries(CADENCE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label><label>{bill ? 'First due' : 'Next due'}<input name="firstDue" type="date" required defaultValue={bill?.firstDue ?? onDay ?? today()} /></label></div>
      <label>Envelope<input name="category" maxLength={60} list="desk-bill-cats" defaultValue={bill?.category ?? 'Bills'} /></label><datalist id="desk-bill-cats">{desk.books.ledger.categories.map((c) => <option key={c} value={c} />)}</datalist>
      <label className={s.check}><input type="checkbox" name="autopay" defaultChecked={bill?.autopay} /> It pays itself</label>
      <button type="submit" className={s.go} disabled={desk.busy}>{bill ? 'Save bill' : 'Add bill'}</button>
    </form>
  );
}

function BillPane({ desk, b, close }: { desk: Ready; b: Bill; close: () => void }) {
  const accounts = desk.books.accounts.filter((a) => a.provider !== 'plaid'), likely = b.likelyPayment;
  const paid = async (input: Record<string, unknown>) => { await ask('bills-pay', { id: b.id, ...input }); return `${b.name} is marked paid for ${day(b.nextDue)}. Concord did not send any money.`; };
  return (
    <Pane title={b.name} close={close}>
      <p className={s.big}>{money(b.amount)} <span data-owed={b.status === 'overdue' || undefined}>{whenDue(b)}</span></p>
      <p className={s.hint}>{CADENCE[b.cadence]}{b.autopay ? ', pays itself' : ''}, {money(b.monthlyCost)} a month{b.missed && b.missed > 1 ? `. ${b.missed} payments are missing, oldest first` : ''}</p>
      {likely && <div className={s.invite}><p>{likely.description} took {money(likely.amount)} on {day(likely.date)}. Is that this bill?</p><button type="button" className={s.go} disabled={desk.busy} onClick={() => void desk.act(() => paid({ txId: likely.txId }))}>Yes, it is paid</button></div>}
      {b.nextDue && <form className={s.form} onSubmit={send(desk.act, (v) => paid({ due: b.nextDue, actualAmount: maybe(v.amount), recordTransaction: v.record === 'on', accountId: v.account || undefined, adjustBalance: !!v.account && v.record === 'on' }), () => undefined)}>
        <h3>Paid it? Mark {day(b.nextDue)}</h3>
        <div className={s.pair}><label className={s.short}>Amount<input name="amount" required inputMode="decimal" defaultValue={b.amount} key={b.amount} /></label><label>From<select name="account"><option value="">Not said</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label></div>
        <label className={s.check}><input type="checkbox" name="record" defaultChecked={!likely} /> Record it in {b.category || 'Bills'} as well</label>
        <button type="submit" className={likely ? s.quiet : s.go} disabled={desk.busy}>Mark paid</button>
      </form>}
      <div className={s.row}>
        <button type="button" className={s.quiet} disabled={desk.busy} onClick={() => void desk.act(async () => { const r = await ask<{ already?: boolean; date: string }>('add-to-calendar', { id: b.id }); return r.already ? 'It is already in your calendar.' : `In your calendar from ${day(r.date)}, repeating.`; })}>Put in Calendar</button>
        {(b.status === 'overdue' || (b.daysUntil ?? 99) <= 7) && <button type="button" className={s.quiet} disabled={desk.busy} onClick={() => void desk.act(async () => { const r = await ask<{ snoozedUntil: string }>('bill-reminder-snooze', { id: b.id, days: 3 }); return `No more nudges about ${b.name} until ${day(r.snoozedUntil)}.`; })}>Quiet for 3 days</button>}
      </div>
      {b.payments.length > 0 && <section><h3>Paid before</h3><ul className={s.lines}>{[...b.payments].sort((x, y) => y.due.localeCompare(x.due)).slice(0, 8).map((p, i) => <li key={p.due}><span>For {day(p.due)}<small>paid {day(p.paidOn ?? p.paidAt)}</small></span><span className={s.row}>{money(p.amount ?? b.amount)}{i === 0 && <Sure ask="Take it back" busy={desk.busy} onYes={() => void desk.act(async () => { await ask('bills-unpay', { id: b.id, due: p.due }); return `${b.name} is unpaid again for ${day(p.due)}.`; })}>Undo</Sure>}</span></li>)}</ul></section>}
      <details className={s.drawer}><summary>Change this bill</summary><BillForm desk={desk} bill={b} done={() => undefined} /><Sure ask="Delete this bill" busy={desk.busy} onYes={() => void desk.act(async () => { await ask('bills-delete', { id: b.id }); return `${b.name} is gone.`; }).then((ok) => { if (ok) close(); })}>Delete bill</Sure></details>
    </Pane>
  );
}

export function BillsRoom({ desk, first }: { desk: Ready; first?: string }) {
  const { bills, calendar, billsMonthly, ahead, env } = desk.books;
  const [open, setOpen] = useState<string | undefined>(first);
  const [onDay, setOnDay] = useState<string>();
  const chosen = bills.find((b) => b.id === open), adding = open === 'new' || !bills.length;
  const m = desk.month, days = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)), 0)).getUTCDate(), lead = (new Date(`${m}-01T12:00:00Z`).getUTCDay() + 6) % 7;
  const now = today(), due = calendar.reduce((n, d) => n + d.amount, 0), paid = calendar.filter((d) => d.paid).reduce((n, d) => n + d.amount, 0);
  const next30 = ahead.series.map((d) => ({ date: d.date, value: d.balance, note: (d.items ?? []).map((i) => `${i.label} ${money(i.amount)}`).join(', ') }));
  return (
    <div className={s.bills}>
      <section className={s.calendar} aria-label={`Bills in ${monthName(m)}`}>
        <div className={s.topLine}><div className={s.monthPick}><button type="button" aria-label="Month before" onClick={() => desk.setMonth(moveMonth(m, -1))}>‹</button><h2 aria-live="polite">{monthName(m)}</h2><button type="button" aria-label="Month after" onClick={() => desk.setMonth(moveMonth(m, 1))}>›</button></div><p>{calendar.length ? <><b>{money(due)}</b> due, <b>{money(paid)}</b> marked paid</> : 'Nothing due'}</p></div>
        <div className={s.week} aria-hidden="true">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <span key={d}>{d}</span>)}</div>
        <ol className={s.days}>{Array.from({ length: days }, (_, i) => { const d = `${m}-${String(i + 1).padStart(2, '0')}`, on = calendar.filter((x) => x.day === d); return (
          <li key={d} style={i ? undefined : { gridColumnStart: lead + 1 }} data-today={d === now || undefined} data-has={on.length || undefined}>
            <button type="button" aria-label={`Add a bill due ${day(d)}`} onClick={() => { setOnDay(d); setOpen('new'); }}>{i + 1}</button>
            {on.map((x) => <button key={x.billId} type="button" className={s.stub} data-paid={x.paid || undefined} data-late={x.overdue || undefined} aria-pressed={open === x.billId} aria-label={`${x.name}, ${money(x.amount)}, ${x.paid ? 'paid' : x.overdue ? 'late' : 'due'} ${day(d)}`} onClick={() => setOpen(x.billId)}><span>{x.name}</span><span>{money(x.amount, false)}</span></button>)}
          </li>); })}</ol>
        <section className={s.aheadBox}><div className={s.head}><h2>The next 45 days</h2><span className={s.tag}>Estimate</span></div>
          <Line points={next30} dots height={150} label={`From ${money(ahead.startBalance)} in checking to ${money(ahead.finalBalance)}, lowest ${money(ahead.lowestBalance)} on ${day(ahead.lowestDate)}`} />
          {ahead.needsPayDay && <form className={s.pair} onSubmit={send(desk.act, async (v) => { await ask('monthly-income-set', { payDay: num(v.payDay, 'day') }); return 'Your pay is now in the picture.'; })}><label>Which day does your {money(env.monthlyIncome, false)} arrive?<input name="payDay" required inputMode="numeric" pattern="([1-9]|[12][0-9]|3[01])" title="A day from 1 to 31" /></label><button type="submit" className={s.quiet} disabled={desk.busy}>Save</button></form>}
          <ul className={s.basisList}>{ahead.basis.map((b) => <li key={b}>{b}</li>)}</ul></section>
      </section>
      <aside className={s.side}>
        {chosen ? <BillPane key={chosen.id} desk={desk} b={chosen} close={() => setOpen(undefined)} /> : <>
          {adding && <section>{bills.length ? <div className={s.head}><h2>New bill</h2><button type="button" className={s.close} aria-label="Close New bill" onClick={() => setOpen(undefined)}>×</button></div> : <h2>Add your first bill</h2>}<BillForm key={onDay} desk={desk} onDay={onDay} done={() => { setOpen(undefined); setOnDay(undefined); }} /></section>}
          {bills.length > 0 && <section><div className={s.head}><h2>{plural(bills.length, 'bill')}, {money(billsMonthly)} a month</h2>{!adding && <button type="button" className={s.quiet} onClick={() => setOpen('new')}>Add bill</button>}</div>
            <ul className={s.lines}>{bills.map((b) => <li key={b.id}><button type="button" className={s.pick} onClick={() => setOpen(b.id)}><span>{b.name}<small data-owed={b.status === 'overdue' || undefined}>{whenDue(b)}{b.autopay ? ', pays itself' : ''}{b.likelyPayment ? ', looks paid' : ''}</small></span><span className={s.amount}>{money(b.amount)}</span></button></li>)}</ul></section>}
          <p className={s.hint}>Marking a bill paid is your own record. Concord never sends a payment.</p>
        </>}
      </aside>
    </div>
  );
}
