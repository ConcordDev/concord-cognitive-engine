'use client';
/** One record: what was counted, how, and the three things you can do to it. */
import { useEffect, useRef, useState } from 'react';
import { ask, counted, day, num, today, tonnes, type Activity } from './data';
import type { Act } from './useIce';
import s from './ice.module.css';

export const review = (a: Activity) => (a.reviewStatus === 'self_reviewed' ? 'Reviewed by you' : a.reviewStatus === 'in_review' ? 'In review' : a.reviewStatus === 'rejected' ? 'Rejected by you' : 'Not reviewed');
export const mark = (a: Activity) => (a.status === 'corrected' ? 'Corrected, original kept' : a.status === 'void' ? 'Void, not counted' : a.supersedesId ? 'Correction' : '');

export function Working({ a }: { a: Activity }) {
  const per = a.factor?.co2ePerUnit;
  return (
    <>
      <p className={s.sumLine}><span>{num(a.amount, 4)} {a.unit}</span> × <span>{per == null ? 'factor not recorded' : `${num(per, 5)} kg CO₂e`}</span> = <b>{tonnes(a.co2eTonnes)}</b></p>
      <p className={s.hint}>{a.factor?.source || a.source || 'Factor source not recorded'}{a.factor?.edition ? `, ${a.factor.edition}` : ''}</p>
    </>
  );
}

export function EntryTools({ a, act, onNew }: { a: Activity; act: Act; onNew?: (id: string) => void }) {
  const [open, setOpen] = useState<'fix' | 'void' | null>(null), [busy, setBusy] = useState(false);
  const [amount, setAmount] = useState(String(a.amount)), [date, setDate] = useState(a.date), [why, setWhy] = useState('');
  if (!counted(a)) return <p className={s.hint}>{a.status === 'void' ? `Void${a.voidReason ? `: ${a.voidReason}` : ''}. ` : ''}Kept for the record and left out of every total.</p>;
  const go = async (fn: () => Promise<string>) => { setBusy(true); const ok = await act(fn); setBusy(false); if (ok) { setOpen(null); setWhy(''); } };
  const seen = a.reviewStatus === 'self_reviewed';
  return (
    <div>
      <div className={s.row}>
        <button type="button" className={s.quiet} aria-expanded={open === 'fix'} onClick={() => { setOpen(open === 'fix' ? null : 'fix'); setAmount(String(a.amount)); setDate(a.date); }}>Correct</button>
        <button type="button" className={s.quiet} aria-expanded={open === 'void'} onClick={() => setOpen(open === 'void' ? null : 'void')}>Void</button>
        <button type="button" className={s.quiet} disabled={busy} onClick={() => void go(async () => {
          await ask('activity-set-verification', { id: a.id, status: seen ? 'not_reviewed' : 'self_reviewed' });
          return seen ? 'Review mark removed.' : 'Marked as reviewed by you. It is your own check, not an outside one.';
        })}>{seen ? 'Remove review mark' : 'Mark as reviewed'}</button>
      </div>
      {open === 'fix' && (
        <form className={s.inset} onSubmit={(e) => { e.preventDefault(); void go(async () => {
          const r = await ask<{ activity: Activity }>('activities-correct', { id: a.id, amount: Number(amount), date, reason: why });
          onNew?.(r.activity.id);
          return `Corrected to ${tonnes(r.activity.co2eTonnes)}. The original stays in the core with a drill mark.`;
        }); }}>
          <label>Right amount, {a.unit}<input required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={s.mono} /></label>
          <label>Date<input required type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} /></label>
          <label className={s.wide}>What was wrong<input value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} placeholder="Misread the meter" /></label>
          <button type="submit" className={s.go} disabled={busy || !(Number(amount) > 0)}>{busy ? 'Saving…' : 'Save correction'}</button>
        </form>
      )}
      {open === 'void' && (
        <form className={s.inset} onSubmit={(e) => { e.preventDefault(); void go(async () => { await ask('activities-delete', { id: a.id, reason: why }); return 'Voided. It stays on the record and no longer counts.'; }); }}>
          <label className={s.wide}>Why void it<input value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} placeholder="Entered twice" /></label>
          <button type="submit" className={s.go} disabled={busy}>{busy ? 'Saving…' : 'Void this record'}</button>
        </form>
      )}
    </div>
  );
}

export function EntryCard({ a, act, onClose, onNew }: { a: Activity; act: Act; onClose: () => void; onNew: (id: string) => void }) {
  // On a phone the core is below the figures, so a tapped bubble brings its record into view.
  const card = useRef<HTMLElement>(null);
  useEffect(() => { card.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }); }, [a.id]);
  return (
    <section ref={card} className={s.entry} aria-label="Chosen record">
      <div className={s.head}><h3>{a.label || a.factorKey}</h3><button type="button" className={s.close} aria-label="Close record" onClick={onClose}>×</button></div>
      <p className={s.meta}>{a.periodStart && a.periodEnd ? `${day(a.periodStart)} to ${day(a.periodEnd)}` : day(a.date)}{a.facility ? `, ${a.facility}` : ''}. Scope {a.scope}. {[mark(a), review(a)].filter(Boolean).join('. ')}.</p>
      <Working a={a} />
      {a.correctionReason && <p className={s.hint}>Why it changed: {a.correctionReason}</p>}
      <EntryTools key={a.id} a={a} act={act} onNew={onNew} />
    </section>
  );
}
