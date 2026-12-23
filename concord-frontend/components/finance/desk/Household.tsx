'use client';
import { useEffect, useState } from 'react';
import { ask, day, money, num, today } from './data';
import { Meter, send, Sure } from './parts';
import type { Act, Ready } from './useDesk';
import s from './desk.module.css';

interface Entry { id: string; name: string; you: boolean; amount: number; note?: string; day?: string; at: string }
interface House {
  id: string; name: string; mine: boolean; members: { userId: string; name: string; role: string; status: string; you: boolean }[];
  sharedBudgets: { id: string; category: string; monthlyTarget: number; spent: number; remaining: number; createdBy: string; contributions: Entry[] }[];
}
interface Answer { household: House | null; invites: { householdId: string; name: string; from: string }[] }

/** Budgets shared with people you live with. They see these and nothing else on your desk. */
export function Household({ desk }: { desk: Ready }) {
  const [a, setA] = useState<Answer | null>(null);
  const [error, setError] = useState('');
  const look = () => ask<Answer>('household-get').then((r) => { setA(r); setError(''); }, (e: Error) => setError(e.message));
  useEffect(() => { void look(); }, [desk.books]);
  const act: Act = async (fn) => { const ok = await desk.act(fn); await look(); return ok; };
  if (error) return <p className={s.bad} role="alert">{error}</p>;
  if (!a) return <p className={s.wait} role="status">Looking…</p>;
  const h = a.household, me = h?.members.find((m) => m.you)?.userId;
  return (
    <section className={s.house} aria-label="Shared budgets">
      {a.invites.map((i) => <div key={i.householdId} className={s.invite}><p><b>{i.from}</b> wants to share budgets with you in “{i.name}”. They will see what you add to shared budgets, and nothing else.</p><div className={s.row}><button type="button" className={s.go} disabled={desk.busy} onClick={() => void act(async () => { await ask('household-respond', { householdId: i.householdId, accept: true }); return `You are in “${i.name}”.`; })}>Join</button><button type="button" className={s.quiet} disabled={desk.busy} onClick={() => void act(async () => { await ask('household-respond', { householdId: i.householdId, accept: false }); return 'You said no.'; })}>No thanks</button></div></div>)}
      {!h ? <form className={s.form} onSubmit={send(act, async (v) => { await ask('household-create', { name: v.name }); return `${v.name} is ready. Invite someone, then make a budget together.`; })}><p>Share a budget with someone you live with. They see the shared budgets only: never your accounts, bills or receipts.</p><label>Name it<input name="name" required maxLength={80} placeholder="Home" /></label><button type="submit" className={s.go} disabled={desk.busy}>Start sharing</button></form> : <>
        <h2>{h.name}</h2>
        <ul className={s.people}>{h.members.map((m) => <li key={m.userId}><span>{m.you ? 'You' : m.name || 'Someone'}{m.status === 'invited' && <small>invited, not joined yet</small>}</span>{h.mine && !m.you && <Sure ask={`Remove ${m.name}`} busy={desk.busy} onYes={() => void act(async () => { await ask('household-remove-member', { memberId: m.userId }); return `${m.name} no longer shares these budgets.`; })}>Remove</Sure>}</li>)}</ul>
        {h.mine && <form className={s.pair} onSubmit={send(act, async (v) => { await ask('household-add-member', { username: v.username.replace(/^@/, '') }); return `${v.username} has an invitation in their Concord messages.`; })}><label>Invite by Concord username<input name="username" required maxLength={60} /></label><button type="submit" className={s.quiet} disabled={desk.busy}>Invite</button></form>}
        {h.sharedBudgets.map((b) => <article key={b.id} className={s.shared}>
          <div className={s.head}><h3>{b.category}</h3><span>{money(b.spent)} of {money(b.monthlyTarget)}</span></div>
          <Meter part={b.spent} whole={b.monthlyTarget} over={b.remaining < 0} label={`${b.category}: ${money(b.spent)} of ${money(b.monthlyTarget)}`} />
          <ul className={s.lines}>{b.contributions.slice(-8).reverse().map((c) => <li key={c.id ?? c.at}><span>{c.note || 'Spent'}<small>{c.you ? 'You' : c.name}, {day(c.day ?? c.at)}</small></span><span className={s.row}>{money(c.amount)}{c.id && (c.you || h.mine) && <Sure ask="Take it back" busy={desk.busy} onYes={() => void act(async () => { await ask('household-budget-delete', { budgetId: b.id, entryId: c.id }); return 'Taken back.'; })}>Undo</Sure>}</span></li>)}</ul>
          <form className={s.pair} aria-label={`Add to ${b.category}`} onSubmit={send(act, async (v) => { const r = await ask<{ remaining: number }>('household-budget-spend', { budgetId: b.id, amount: num(v.amount), note: v.note, date: today() }); return r.remaining < 0 ? `${b.category} is ${money(-r.remaining)} over.` : `${money(r.remaining)} left in ${b.category}.`; })}><label>What for<input name="note" maxLength={120} /></label><label className={s.short}>Amount<input name="amount" required inputMode="decimal" /></label><button type="submit" className={s.quiet} disabled={desk.busy}>Add</button></form>
          {(h.mine || b.createdBy === me) && <Sure ask={`Delete ${b.category} for everyone`} busy={desk.busy} onYes={() => void act(async () => { await ask('household-budget-delete', { budgetId: b.id }); return `${b.category} is no longer shared.`; })}>Delete budget</Sure>}
        </article>)}
        <form className={s.pair} onSubmit={send(act, async (v) => { await ask('household-budget-create', { category: v.category, monthlyTarget: num(v.target) }); return `${v.category} is shared.`; })}><label>New shared budget<input name="category" required maxLength={60} /></label><label className={s.short}>A month<input name="target" required inputMode="decimal" /></label><button type="submit" className={s.quiet} disabled={desk.busy}>Share</button></form>
        {h.mine ? <Sure ask="Close it for everyone" busy={desk.busy} onYes={() => void act(async () => { await ask('household-delete'); return `${h.name} is closed.`; })}>Stop sharing</Sure> : <Sure ask={`Leave ${h.name}`} busy={desk.busy} onYes={() => void act(async () => { await ask('household-remove-member', { memberId: me }); return `You left ${h.name}.`; })}>Leave</Sure>}
      </>}
    </section>
  );
}
