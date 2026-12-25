'use client';

import { useState } from 'react';
import { Card, day, Field, Fold, many, money, num, Remove, run, Slip, today, words, type RoomProps } from './kit';
import css from './trunk.module.css';

export default function MoneyRoom({ b, act, busy, sample, say }: RoomProps) {
  const m = b.money, t = { tripId: b.trip.id }, views = b.role === 'viewer', [rates, setRates] = useState<Record<string, { converted: number; date: string }>>({}), named = [...m.categories, ...Object.keys({ ...m.planned, ...m.spent }).filter((c) => !m.categories.includes(c))], lines = named.filter((c) => m.planned[c] || m.spent[c]), top = Math.max(1, ...lines.flatMap((c) => [m.planned[c] || 0, m.spent[c] || 0]));
  const convert = async (from: string, amount: number) => { try { const r = await run<{ converted: number; date: string }>('currency-convert', { amount, from, to: m.currency }); setRates((x) => ({ ...x, [from]: r })); } catch (e) { say((e as Error).message, true); } };
  return (
    <div className={css.split}>
      <div className={css.col}>
        <Card title="What it comes to" aside={<b className={css.sum}>{money(m.spentTotal, m.currency)}{m.plannedTotal > 0 && <small> of {money(m.plannedTotal, m.currency)} planned</small>}</b>}>
          {!lines.length && <p className={css.none}>Costs on your bookings add up here. Set a plan to see how close you are.</p>}
          <ul className={css.budget}>{lines.map((c) => { const p = m.planned[c] || 0, s = m.spent[c] || 0; return <li key={c}><span>{words(c)}</span><b>{money(s, m.currency)}</b><i aria-hidden><i data-over={(p > 0 && s > p) || undefined} style={{ width: `${(s / top) * 100}%` }} />{p > 0 && <em style={{ left: `${(p / top) * 100}%` }} />}</i>{p > 0 && <small data-bad={s > p || undefined}>{s > p ? `${money(s - p, m.currency)} over the plan` : `${money(p - s, m.currency)} left`}</small>}</li>; })}</ul>
          {m.others.map((o) => <p key={o.currency} className={css.row}>And {money(o.total, o.currency)}{m.currency && !sample && (rates[o.currency] ? <span>about {money(rates[o.currency].converted, m.currency)} at the European Central Bank rate of {day(rates[o.currency].date, {})}</span> : <button type="button" className={css.link} onClick={() => void convert(o.currency, o.total)}>What’s that in {m.currency}?</button>)}</p>)}
          {m.unpriced > 0 && <p className={css.note}>{many(m.unpriced, 'booking')} {m.unpriced === 1 ? 'has' : 'have'} no cost noted.</p>}
          {!views && <Fold title={m.plannedTotal ? 'Change the plan' : 'Set a plan'}>{(close) => <Slip label="Set a plan" keep onSave={async (f) => { const r = await act('trunk-budget-set', { ...t, categories: Object.fromEntries(named.map((c) => [c, f.get(c)])) }); if (r) close(); return r; }}>{named.map((c) => <Field key={c} label={words(c)}><input name={c} type="number" min={0} step="any" defaultValue={m.planned[c] ?? ''} /></Field>)}<button className={css.go} disabled={busy}>Save the plan</button></Slip>}</Fold>}
        </Card>
        {b.people.length > 1 && <Card title="Who owes whom">
          {m.settle.every((s) => !s.pays.length) ? <p className={css.none}>{m.spends.length ? 'All square.' : 'Note what one of you paid for everyone and this works out the rest.'}</p>
            : <ul className={css.owes}>{m.settle.flatMap((s) => s.pays.map((p) => <li key={`${p.from}${p.to}${s.currency}`}><span>{p.from === 'You' ? 'You owe' : `${p.from} owes`} {p.to === 'You' ? 'you' : p.to}</span><b>{money(p.amount, s.currency)}</b></li>))}</ul>}
          <p className={css.note}>A record only. Nothing is paid here, and nobody is asked for money.</p>
        </Card>}
      </div>
      <Card title="Spent along the way">
        {!views && <Slip label="Note a cost" onSave={(f) => act('trunk-spend-add', { ...t, what: f.get('what'), amount: num(f.get('amount')), currency: f.get('currency'), category: f.get('category'), day: f.get('day'), paidBy: f.get('paidBy') || 'You', split: b.people.length > 1 ? f.getAll('split') : undefined })}>
          <Field label="What"><input name="what" required maxLength={120} /></Field><Field label="How much"><input name="amount" type="number" inputMode="decimal" min={0.01} step="any" required /></Field>
          <Field label="Currency"><input name="currency" maxLength={3} defaultValue={m.currency || ''} /></Field><Field label="Kind"><select name="category" defaultValue="food">{m.categories.map((c) => <option key={c} value={c}>{words(c)}</option>)}</select></Field><Field label="Day"><input name="day" type="date" defaultValue={today()} /></Field>
          {b.people.length > 1 && <><Field label="Who paid"><select name="paidBy">{b.people.map((n) => <option key={n}>{n}</option>)}</select></Field><fieldset className={css.among}><legend>Shared between</legend>{b.people.map((n) => <label key={n} className={css.tick}><input type="checkbox" name="split" value={n} defaultChecked />{n}</label>)}</fieldset></>}
          <button className={css.go} disabled={busy}>Note it</button>
        </Slip>}
        <ul className={css.rows}>{m.spends.map((s) => <li key={s.id}><b>{s.what}</b><span>{day(s.day, {})}{b.people.length > 1 ? `, ${s.paidBy === 'You' ? 'you' : s.paidBy} paid${s.split.length < b.people.length ? `, for ${s.split.map((n) => (n === 'You' ? 'you' : n)).join(' and ')}` : ''}` : ''}</span><strong>{money(s.amount, s.currency || m.currency)}</strong>{!views && <Remove what={s.what} busy={busy} onYes={() => void act('trunk-spend-delete', { ...t, id: s.id })} />}</li>)}</ul>
      </Card>
    </div>
  );
}
