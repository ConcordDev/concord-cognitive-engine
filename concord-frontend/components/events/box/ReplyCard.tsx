'use client';

/** Where a guest says whether they are coming, and the ticket they get once the server has their answer. */
import { useState, type FormEvent } from 'react';
import { Admit, Qr } from './Stub';
import { Copy, day, download, many, type Page, type Reply, type Ticket } from './kit';
import css from './guest.module.css';

export type Send = (input: Record<string, unknown>) => Promise<string | null>;
const NONE: never[] = [];
/** `preview` draws the same form for the host with nothing in it to press. */
export function ReplyCard({ page: p, was, onSend, preview, onClose }: { page: Page; was?: Ticket | null; onSend?: Send; preview?: boolean; onClose?: () => void }) {
  const { ask } = p, [reply, setReply] = useState<Reply | null>(was && was.reply !== 'waiting' ? was.reply : preview ? 'yes' : null), [size, setSize] = useState(Math.min(was?.size || 1, 1 + ask.plusOnes)), [busy, setBusy] = useState(false), [bad, setBad] = useState('');
  const people = was?.people || NONE as { name: string; meal: string | null }[], top = 1 + ask.plusOnes, going = reply === 'yes' || reply === 'maybe';
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); if (!onSend || busy) return; if (!reply) { setBad('Say whether you’re coming.'); return; }
    const f = new FormData(e.currentTarget), text = (k: string) => String(f.get(k) || '').trim(), n = going ? size : 1; setBusy(true); setBad('');
    const problem = await onSend({ name: text('name'), email: text('email'), reply, size: n, people: Array.from({ length: n }, (_, i) => ({ name: i ? text(`who${i}`) : text('name'), meal: text(`meal${i}`) || null })), ...(going && ask.access ? { access: text('access') } : {}), answers: Object.fromEntries(ask.questions.map((q) => [q.id, text(`q-${q.id}`)])), note: text('note') });
    setBusy(false); if (problem) setBad(problem);
  };
  const H = preview ? 'h4' : 'h2';
  if (p.closed && !was) return <div className={css.card}><H>{p.event.cancelled ? 'Called off' : 'Replies are closed'}</H><p>{p.closed}</p></div>;
  return (
    <form className={css.card} onSubmit={submit} aria-label={preview ? 'Reply form, as guests see it' : 'Your reply'}><fieldset disabled={preview || busy}>
      <H>{was ? 'Change your reply' : 'Will you be there?'}</H>
      {ask.replyBy && <p>Please reply by {day(ask.replyBy, { weekday: 'long', month: 'long' })}.</p>}
      {p.full && !was && <p className={css.full}>Every place is taken. {p.queue ? 'Say yes and you join the waiting list.' : 'You can still say you can’t make it.'}</p>}
      <div className={css.choice} role="group" aria-label="Your answer">{([['yes', 'Yes'], ...(ask.maybe ? [['maybe', 'Maybe']] : []), ['no', 'Can’t make it']] as [Reply, string][]).map(([k, t]) => <button key={k} type="button" aria-pressed={reply === k} onClick={() => { setReply(k); setBad(''); }}>{t}</button>)}</div>
      <label><span>Your name</span><input name="name" required maxLength={120} autoComplete="name" defaultValue={was?.name} /></label>
      <label><span>Your email, so the host can reach you</span><input name="email" type="email" required maxLength={200} autoComplete="email" defaultValue={was?.email || ''} /></label>
      {going && top > 1 && <div className={css.many}><span id="party">How many of you, counting yourself</span><div role="group" aria-labelledby="party"><button type="button" aria-label="One fewer" disabled={size <= 1} onClick={() => setSize(size - 1)}>−</button><output>{size}</output><button type="button" aria-label="One more" disabled={size >= top} onClick={() => setSize(size + 1)}>+</button></div></div>}
      {going && Array.from({ length: size }, (_, i) => (i > 0 || ask.meals.length > 0) && <div key={i} className={css.person}>
        {i > 0 && <label><span>Guest {i}, their name</span><input name={`who${i}`} maxLength={120} defaultValue={people[i]?.name.includes('’s guest') || people[i]?.name.includes("'s guest") ? '' : people[i]?.name} /></label>}
        {ask.meals.length > 0 && <label><span>{i ? 'Their meal' : 'Your meal'}</span><select name={`meal${i}`} required={reply === 'yes'} defaultValue={people[i]?.meal || ''}><option value="">Choose…</option>{ask.meals.map((m) => <option key={m}>{m}</option>)}</select></label>}</div>)}
      {going && ask.questions.map((q) => <label key={q.id}><span>{q.text}</span><input name={`q-${q.id}`} maxLength={300} defaultValue={was?.answers[q.id]} /></label>)}
      {going && ask.access && <label><span>Anything that would make it easier to come? Access, allergies, seating</span><input name="access" maxLength={400} defaultValue={was?.access || ''} /></label>}
      <label><span>A note to the host, if you like</span><input name="note" maxLength={400} defaultValue={was?.note || ''} /></label>
      {bad && <p role="alert" className={css.bad}>{bad}</p>}
      <button type="submit" className={css.send}>{busy ? 'Sending…' : was ? 'Save my reply' : reply === 'no' ? 'Send my regrets' : p.full && reply === 'yes' ? 'Join the waiting list' : 'Send my reply'}</button>
      {onClose && <button type="button" className={css.link} onClick={onClose}>Leave it as it was</button>}
      {!was && <p className={css.small}>No account needed. Only the host sees your answers.</p>}
    </fieldset></form>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');
const stampOf = (ms: number) => { const d = new Date(ms); return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00Z`; };
/** A calendar file for the guest's own phone. */
export function calendarFile(p: Page, link: string, id: string) {
  const { event: e } = p, flat = (v: string) => v.replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1').replace(/\r?\n/g, '\\n'); if (!e.day) return null; const d = e.day.replace(/-/g, '');
  const long = e.start && e.end ? ((Number(e.end.slice(0, 2)) * 60 + Number(e.end.slice(3)) - Number(e.start.slice(0, 2)) * 60 - Number(e.start.slice(3)) + 1440) % 1440 || 1440) : 180;
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Concord//Events//EN', 'BEGIN:VEVENT', `UID:${id}@concord-events`, `DTSTAMP:${stampOf(Date.now())}`, ...(e.startsAt ? [`DTSTART:${stampOf(e.startsAt)}`, `DTEND:${stampOf(e.startsAt + long * 60000)}`] : [`DTSTART;VALUE=DATE:${d}`]), `SUMMARY:${flat(e.name)}`, `LOCATION:${flat([e.venue, e.address].filter(Boolean).join(', '))}`, `URL:${link}`, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}
export function TicketCard({ page: p, ticket: t, link, onChange, onStop, said }: { page: Page; ticket: Ticket; link: string; onChange: () => void; onStop: (stop: boolean) => void; said?: string }) {
  const save = () => { const c = calendarFile(p, link, t.code || t.name); if (c) download('event.ics', c, 'text/calendar'); }, going = t.reply === 'yes' && !t.inLine, shut = !!p.closed || t.arrived > 0;
  return (
    <div className={css.card}>
      {said && <p role="status" className={css.said}>{said}</p>}
      {going && t.code ? <Admit torn={t.arrived > 0} stub={<b>{t.size === 1 ? 'Admit one' : `Admit ${t.size}`}</b>}>
        <strong>{t.name}</strong><span>{t.arrived ? (t.arrived < t.size ? `${t.arrived} of ${t.size} are in` : 'You’re in. Enjoy it') : 'Show this at the door'}</span><Qr code={t.code} /><code>{t.code}</code>{t.tables.length > 0 && <span>You’re at {t.tables.join(' and ')}</span>}
      </Admit> : <h2>{t.inLine ? `You’re number ${t.inLine} on the waiting list` : { yes: 'You’re coming', maybe: 'You said maybe', no: 'You can’t make it', waiting: `Hello ${t.name}, will you be there?` }[t.reply]}</h2>}
      {t.inLine && <p>If a place comes up, this page turns into your ticket. Look back any time.</p>}
      {t.reply === 'yes' && t.people.some((x) => x.meal) && <ul className={css.meals}>{t.people.map((x, i) => <li key={i}>{x.name}: {x.meal || 'no meal chosen'}</li>)}</ul>}
      {p.closed && <p>{p.closed}</p>}
      <div className={css.acts}>{!shut && <button type="button" className={going ? css.also : css.send} onClick={onChange}>{t.reply === 'waiting' ? 'Reply now' : 'Change my reply'}</button>}{going && !p.closed && p.event.day && <button type="button" className={css.also} onClick={save}>Add to my calendar</button>}<Copy text={link} label="Copy this ticket’s link" className={css.also} /></div>
      <p className={css.small}>Keep this link: it is your ticket, and the way back to change your reply. Concord doesn’t email it to you{t.code && going ? `, so save it or take a picture. This page is for ${many(t.size, 'person', 'people')}.` : '.'} <button type="button" className={css.link} onClick={() => onStop(!t.noMail)}>{t.noMail ? 'Get the host’s emails again' : 'Stop emails about this event'}</button></p>
    </div>
  );
}
