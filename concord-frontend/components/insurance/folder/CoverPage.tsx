'use client';

/** Cover: the year at a glance, what renews next, and who to call. */
import Link from 'next/link';
import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { day, KindIcon, kindName, renews, run, Sheet, shift, tel, type Folder, type PageProps, type Policy } from './kit';
import css from './folder.module.css';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export interface Bar { policy: Policy; left: number; width: number; start: string; end: string; look: 'solid' | 'ahead' | 'off' }
/** The parts of a year each kind of policy was written down for, past terms included. */
export function barsFor(policies: Policy[], year: number): Bar[] {
  const from = Date.UTC(year, 0, 1); const span = Date.UTC(year + 1, 0, 1) - from;
  return policies.flatMap((p) => [...(p.terms || []).map((t) => ({ ...t, past: true })), { effectiveDate: p.effectiveDate, renewalDate: p.renewalDate, past: false }].flatMap((t) => {
    if (!t.effectiveDate || !t.renewalDate) return [];
    const a = Math.max(0, (Date.parse(t.effectiveDate) - from) / span); const b = Math.min(1, (Date.parse(t.renewalDate) - from) / span);
    if (b <= a) return [];
    const look = !t.past && ['cancelled', 'lapsed', 'pending'].includes(p.status) ? 'off' : !t.past && p.status === 'not_yet_started' ? 'ahead' : 'solid';
    return [{ policy: p, left: a * 100, width: (b - a) * 100, start: t.effectiveDate, end: t.renewalDate, look }];
  }));
}

function Year({ f, go }: { f: Folder; go: PageProps['go'] }) {
  const now = Number(f.today.slice(0, 4));
  const [year, setYear] = useState(now);
  const kinds = [...new Set(f.policies.map((p) => p.kind))].sort((a, b) => kindName(a).localeCompare(kindName(b)));
  const undated = f.policies.filter((p) => !p.effectiveDate || !p.renewalDate);
  const at = ((Date.parse(f.today) - Date.UTC(year, 0, 1)) / (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1))) * 100;
  return (
    <Sheet title="Your year of cover" aside={<div className={css.row}><button type="button" className={css.icon} aria-label="Year before" onClick={() => setYear(year - 1)}><ChevronLeft size={18} aria-hidden /></button><b className={css.typed}>{year}</b><button type="button" className={css.icon} aria-label="Year after" onClick={() => setYear(year + 1)}><ChevronRight size={18} aria-hidden /></button></div>}>
      <div className={css.year}>
        <div className={css.months} aria-hidden>{MONTHS.map((m) => <span key={m}>{m}</span>)}</div>
        {kinds.map((k) => {
          const bars = barsFor(f.policies.filter((p) => p.kind === k), year);
          return (
            <div key={k || 'other'} className={css.kindRow} role="group" aria-label={`${kindName(k)} in ${year}`}>
              <span className={css.kind}><KindIcon kind={k} /> {kindName(k)}</span>
              <div className={css.track}>
                {bars.map((b, i) => <button key={i} type="button" data-look={b.look} style={{ left: `${b.left}%`, width: `${b.width}%` }} title={`${b.policy.carrier}, ${day(b.start)} to ${day(b.end)}`} aria-label={`${b.policy.carrier}, ${day(b.start)} to ${day(b.end)}`} onClick={() => go('policies', b.policy.id)}><span>{b.policy.carrier}</span></button>)}
                {!bars.length && <em>Nothing written down for {year}</em>}
                {year === now && <hr style={{ left: `${at}%` }} aria-hidden />}
              </div>
            </div>
          );
        })}
      </div>
      <p className={css.legend}><i data-k="solid" /> Policy written down <i data-k="gap" /> No policy written down, check your papers <i data-k="now" /> Today, {day(f.today)}</p>
      {undated.length > 0 && <p className={css.foot}>{undated.map((p) => p.carrier).join(', ')} {undated.length === 1 ? 'needs its' : 'need their'} start and renewal dates to show here.</p>}
    </Sheet>
  );
}

export function RemindMe({ policy, f, act, busy, amber }: { policy: Policy; f: Folder; act: PageProps['act']; busy: boolean; amber?: boolean }) {
  const left = policy.daysUntilRenewal ?? 0;
  const ways = [30, 14, 7, 1].filter((n) => left > n);
  const [before, setBefore] = useState(ways[0] ?? 0);
  if (!policy.renewalDate || left < 0) return null;
  const set = f.reminders.find((r) => !r.done && r.policyId === policy.id && r.dueDate && r.dueDate <= policy.renewalDate!);
  if (set) return <span className={css.note}>You will be reminded on {day(set.dueDate, f.today)}</span>;
  const when = shift(policy.renewalDate, -before);
  return (
    <form className={css.remind} onSubmit={(e) => { e.preventDefault(); void act(async () => { await run('reminder-create', { policyId: policy.id, title: `${policy.carrier} policy renews on ${day(policy.renewalDate)}`, dueDate: when, kind: 'renewal' }); return `Reminder set for ${day(when)}. It will ring in Concord that day.`; }); }}>
      {ways.length > 0 && <select aria-label={`When to remind you about ${policy.carrier}`} value={before} onChange={(e) => setBefore(Number(e.target.value))}>{ways.map((n) => <option key={n} value={n}>{n === 1 ? 'The day before' : `${n} days before`}</option>)}<option value={0}>On the day</option></select>}
      <button type="submit" disabled={busy} className={amber ? css.amber : css.btn}>{amber ? 'Add renewal reminder' : 'Remind me'}</button>
    </form>
  );
}
export function ToCalendar({ policy, act, busy }: { policy: Policy; act: PageProps['act']; busy: boolean }) {
  if (!policy.renewalDate || (policy.daysUntilRenewal ?? -1) < 0) return null;
  if (policy.calendar?.date === policy.renewalDate) return <Link className={css.link} href="/lenses/calendar">In your Calendar</Link>;
  return <button type="button" className={css.btn} disabled={busy} onClick={() => void act(async () => { await run('renewal-to-calendar', { id: policy.id }); return `${day(policy.renewalDate)} is in your Calendar.`; })}>{policy.calendar ? 'Move in Calendar' : 'Add to Calendar'}</button>;
}

export default function CoverPage({ f, fmt, act, busy, go }: PageProps) {
  const next = f.nextRenewal && f.policies.find((p) => p.id === f.nextRenewal!.policyId);
  const live = f.policies.filter((p) => !['cancelled', 'expired'].includes(p.status));
  const [who, setWho] = useState(live[0]?.id || '');
  const call = live.find((p) => p.id === who) || live[0];
  const openClaims = f.claims.filter((c) => !['paid', 'closed', 'denied'].includes(c.status));
  return (
    <div className={css.cols}>
      <div className={css.stack}>
        <Year f={f} go={go} />
        <Sheet title="Who to call" aside={<span className={css.note}>Keep these where you can find them in a hurry</span>}>
          <div className={css.scroll}><table className={css.table}>
            <thead><tr><th>Policy</th><th className={css.wide}>Number</th><th>Claims line</th><th>Your agent</th></tr></thead>
            <tbody>{live.map((p) => (
              <tr key={p.id}>
                <td><button type="button" className={css.name} onClick={() => go('policies', p.id)}><KindIcon kind={p.kind} /> {p.carrier}</button></td>
                <td className={`${css.wide} ${css.typed}`}>{p.policyNumber}</td>
                <td>{p.claimsPhone ? <a className={css.typed} href={tel(p.claimsPhone)}>{p.claimsPhone}</a> : <button type="button" className={css.link} onClick={() => go('policies', p.id, 'edit')}>Add number</button>}</td>
                <td>{p.agentPhone ? <a href={tel(p.agentPhone)}>{p.agentName || p.agentPhone}</a> : p.agentName || <span className={css.note}>None</span>}</td>
              </tr>))}</tbody>
          </table></div>
        </Sheet>
      </div>
      <div className={css.stack}>
        <section className={css.next} aria-label="Next renewal">
          {next ? <>
            <p>Next renewal</p>
            <h2>{renews(next.daysUntilRenewal)}</h2>
            <p><KindIcon kind={next.kind} size={16} /> <button type="button" className={css.link} onClick={() => go('policies', next.id)}>{next.carrier}</button> on {day(next.renewalDate)}</p>
            <p className={css.note}>{next.annualPremium == null ? 'Premium not written down' : `${fmt(next.annualPremium)} a year now`}</p>
            <RemindMe policy={next} f={f} act={act} busy={busy} amber />
            <ToCalendar policy={next} act={act} busy={busy} />
          </> : <><p>Next renewal</p><h2>No date ahead</h2><p className={css.note}>Add renewal dates to your policies to see what comes up.</p></>}
        </section>
        {call && <Sheet title="Something happened">
          <div className={css.pad}>
            <label className={css.field}>Which policy?<select value={call.id} onChange={(e) => setWho(e.target.value)}>{live.map((p) => <option key={p.id} value={p.id}>{p.carrier}, {kindName(p.kind).toLowerCase()}</option>)}</select></label>
            <ol className={css.steps}>
              <li>Take photos before anything is moved or repaired.</li>
              <li>{call.claimsPhone ? <>Call <a className={css.typed} href={tel(call.claimsPhone)}>{call.claimsPhone}</a> and give policy <span className={css.typed}>{call.policyNumber}</span>.</> : <>Call {call.carrier} and give policy <span className={css.typed}>{call.policyNumber}</span>.</>}</li>
              <li>Write down what they say and the claim number.</li>
            </ol>
            <button type="button" className={css.main} onClick={() => go('claims', 'new', call.id)}>Start a claim record</button>
          </div>
        </Sheet>}
        {openClaims.length > 0 && <Sheet title="Open claims"><ul className={css.lines}>{openClaims.slice(0, 4).map((c) => <li key={c.id}><button type="button" className={css.name} onClick={() => go('claims', c.id)}>{c.description}</button><span className={css.note}>{c.carrier}{c.incidentDate ? `, ${day(c.incidentDate, f.today)}` : ''}</span></li>)}</ul></Sheet>}
      </div>
    </div>
  );
}
