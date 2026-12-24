'use client';

/** Renewals: what ends when, renewing with the old price kept beside the new one, and reminders. */
import { useState } from 'react';
import { day, Field, KindIcon, Remove, renews, run, Sheet, Stamp, yearOn, type PageProps, type Policy } from './kit';
import { RemindMe, ToCalendar } from './CoverPage';
import css from './folder.module.css';

function RenewForm({ p, fmt, act, busy, close }: PageProps & { p: Policy; close: () => void }) {
  const from = p.renewalDate || '';
  const [d, setD] = useState({ effectiveDate: from, renewalDate: from ? yearOn(from) : '', annualPremium: '', policyNumber: p.policyNumber });
  const set = (k: keyof typeof d) => (e: { target: { value: string } }) => setD((x) => ({ ...x, [k]: e.target.value }));
  const diff = d.annualPremium && p.annualPremium ? Number(d.annualPremium) - p.annualPremium : null;
  return (
    <form className={css.inset} onSubmit={(e) => { e.preventDefault(); void act(async () => { await run('policy-renew', { id: p.id, ...d }); close(); return `${p.carrier} runs to ${day(d.renewalDate)}. The earlier term is kept on the policy.`; }); }}>
      <div className={css.pad}>
        <div className={css.grid}>
          <Field label="New term starts"><input type="date" required value={d.effectiveDate} onChange={set('effectiveDate')} /></Field>
          <Field label="New term ends"><input type="date" required min={d.effectiveDate || undefined} value={d.renewalDate} onChange={set('renewalDate')} /></Field>
          <Field label="New premium for a year"><input type="number" min={0} step="any" value={d.annualPremium} onChange={set('annualPremium')} /></Field>
          <Field label="Policy number"><input required maxLength={64} value={d.policyNumber} onChange={set('policyNumber')} /></Field>
        </div>
        {diff !== null && <p role="status">{diff === 0 ? 'Same price as last term.' : `${fmt(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than last term (${diff > 0 ? '+' : '−'}${Math.abs(Math.round((diff / p.annualPremium!) * 1000) / 10)}%).`}</p>}
        <div className={css.row}><button type="submit" className={css.main} disabled={busy}>Save new term</button><button type="button" className={css.link} onClick={close}>Cancel</button></div>
        <p className={css.note}>This updates your record. Agree the renewal itself with {p.carrier}.</p>
      </div>
    </form>
  );
}

export default function RenewalsPage(props: PageProps) {
  const { f, fmt, act, busy, go, open } = props;
  const [title, setTitle] = useState(''); const [due, setDue] = useState('');
  const rows = [...f.policies].sort((a, b) => String(a.renewalDate || '9999').localeCompare(String(b.renewalDate || '9999')));
  return (
    <div className={css.cols}>
      <Sheet title="What renews when">
        <ul className={css.renewals}>
          {rows.map((p) => {
            const last = p.terms?.at(-1);
            const moved = last?.annualPremium != null && p.annualPremium != null ? p.annualPremium - last.annualPremium : null;
            const soon = p.status === 'active' && p.daysUntilRenewal != null && p.daysUntilRenewal <= 30;
            return (
              <li key={p.id} data-soon={soon || undefined}>
                <time dateTime={p.renewalDate || undefined}>{p.renewalDate ? <><b>{Number(p.renewalDate.slice(8))}</b>{new Date(`${p.renewalDate}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', year: '2-digit', timeZone: 'UTC' })}</> : <b>?</b>}</time>
                <div>
                  <button type="button" className={css.name} onClick={() => go('policies', p.id)}><KindIcon kind={p.kind} size={16} /> {p.carrier}</button>
                  <p>{p.status === 'active' ? renews(p.daysUntilRenewal) : <><Stamp status={p.status} /> {p.status === 'expired' && renews(p.daysUntilRenewal)}</>}{p.annualPremium != null && <>, <span className={css.typed}>{fmt(p.annualPremium)}</span> a year</>}{moved ? <span data-up={moved > 0 || undefined}> ({fmt(Math.abs(moved))} {moved > 0 ? 'more' : 'less'} than last term)</span> : null}</p>
                </div>
                <div className={css.row}>{p.renewalDate ? <><RemindMe policy={p} f={f} act={act} busy={busy} /><ToCalendar policy={p} act={act} busy={busy} /></> : <button type="button" className={css.btn} onClick={() => go('policies', p.id, 'edit')}>Add dates</button>}<button type="button" className={css.btn} aria-expanded={open === p.id} onClick={() => go('renewals', open === p.id ? undefined : p.id)}>Renew</button></div>
                {open === p.id && <RenewForm key={p.id} {...props} p={p} close={() => go('renewals')} />}
              </li>);
          })}
          {!rows.length && <li className={css.empty}>Add a policy and its renewal date shows here.</li>}
        </ul>
      </Sheet>
      <Sheet title="Reminders">
        {f.reminders.length > 0 && <ul className={css.lines}>{f.reminders.map((r) => <li key={r.id} className={css.split2}><label className={css.check}><input type="checkbox" checked={r.done} disabled={busy} onChange={() => void act(async () => { await run('reminder-complete', { id: r.id, reopen: r.done }); return r.done ? 'Reminder is back on.' : 'Done.'; })} /><span data-done={r.done || undefined}>{r.title}<small>{r.dueDate ? day(r.dueDate, f.today) : 'No date, so it will not ring'}</small></span></label><Remove what={`reminder ${r.title}`} busy={busy} onYes={() => void act(async () => { await run('reminder-delete', { id: r.id }); return 'Reminder removed.'; })} /></li>)}</ul>}
        <form className={css.pad} onSubmit={(e) => { e.preventDefault(); void act(async () => { await run('reminder-create', { title, dueDate: due }); setTitle(''); setDue(''); return `Reminder set for ${day(due)}.`; }); }}>
          <Field label="Remind me to"><input required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
          <Field label="On"><input type="date" required min={f.today} value={due} onChange={(e) => setDue(e.target.value)} /></Field>
          <button type="submit" className={css.main} disabled={busy}>Set reminder</button>
          <p className={css.note}>It rings on the bell at the top of Concord.</p>
        </form>
      </Sheet>
    </div>
  );
}
