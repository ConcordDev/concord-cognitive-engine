'use client';

import { useMemo, useState } from 'react';
import { lensRun } from '@/lib/api/client';
import { Card, Copy, day, download, Field, Fold, many, Remove, REPLIES, run, Slip, whole, type Guest, type Reply, type RoomProps } from './kit';
import css from './box.module.css';

type RowIn = Record<string, string>;
const HEADS: Record<string, RegExp> = { name: /^(full )?name$|^guests?( name)?$|^attendee( name)?$/, first: /^first( name)?$|^given/, last: /^(last|sur|family)( ?name)?$/, email: /e-?mail/, reply: /rsvp|reply|status|attending|response|coming/, size: /party|size|how many|number|seats|quantity|count/, meal: /meal|menu|food|dish/, note: /note|comment|dietary|allerg/ };
/** Reads a pasted list or a spreadsheet: with headings, or just names with an email beside them. */
export function guestsOf(text: string): RowIn[] {
  const src = text.replace(/^\uFEFF/, ''), head = src.split(/\r?\n/, 1)[0], sep = ['\t', ';', ','].map((s) => [s, head.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0], rows: string[][] = [[]]; let cell = '', q = false;
  for (let i = 0; i < src.length; i++) { const c = src[i]; if (q) { if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; } else if (c === '"' && !cell.trim()) { q = true; cell = ''; } else if (c === sep) { rows.at(-1)!.push(cell.trim()); cell = ''; } else if (c === '\n') { rows.at(-1)!.push(cell.trim()); cell = ''; rows.push([]); } else if (c !== '\r') cell += c; }
  rows.at(-1)!.push(cell.trim()); const full = rows.filter((r) => r.some(Boolean)); if (!full.length) return [];
  const keys = full[0].map((h) => Object.keys(HEADS).find((k) => HEADS[k].test(h.toLowerCase().trim())) || ''), headed = keys.includes('name') || keys.includes('first') || (keys.includes('email') && !full[0].some((c) => c.includes('@')));
  if (headed) return full.slice(1).map((r) => { const o: RowIn = {}; keys.forEach((k, i) => { if (k && r[i] && !o[k]) o[k] = r[i]; }); return { ...o, name: o.name || [o.first, o.last].filter(Boolean).join(' ') || o.email || '' }; });
  return full.map((r) => { const line = r.join(' '), email = /[^\s<>,;"()]+@[^\s<>,;"()]+\.[^\s<>,;"()]+/.exec(line)?.[0] || '', plus = /\+\s?(\d{1,2})\b/.exec(line)?.[1], name = line.replace(email, '').replace(/\+\s?\d{1,2}\b/, '').replace(/[<>()"]/g, ' ').replace(/^[\s\-•*]+|[\s,;]+$/g, '').replace(/\s+/g, ' ').trim(); return { name: name || email, email, ...(plus ? { size: String(1 + Number(plus)) } : {}) }; });
}
function GuestForm({ b, g, busy, save }: { b: RoomProps['b']; g?: Guest; busy: boolean; save: (f: Record<string, unknown>) => Promise<unknown> }) {
  const [size, setSize] = useState(g?.size || 1), { meals, questions } = b.design;
  return <Slip label={g ? `Change ${g.name}` : 'Add a guest'} keep={!!g} onSave={async (f) => { const r = await save({ name: f.get('name'), email: f.get('email'), reply: f.get('reply'), size, people: Array.from({ length: size }, (_, i) => ({ name: f.get(i ? `who${i}` : 'name'), meal: f.get(`meal${i}`) || null })), access: f.get('access'), note: f.get('note'), answers: Object.fromEntries(questions.map((q) => [q.id, f.get(`q-${q.id}`)])) }); if (r && !g) setSize(1); return r; }}>
    <Field label="Name" wide><input name="name" required maxLength={120} defaultValue={g?.name} /></Field><Field label="Email" wide><input name="email" type="email" maxLength={200} defaultValue={g?.email || ''} /></Field>
    <Field label="Answer"><select name="reply" defaultValue={g?.reply || 'waiting'}>{Object.entries(REPLIES).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Field>
    <Field label="Party of"><input type="number" min={1} max={50} value={size} onChange={(e) => setSize(Math.min(50, Math.max(1, Number(e.target.value) || 1)))} /></Field>
    {Array.from({ length: size }, (_, i) => (i > 0 || meals.length > 0) && <div key={i} className={css.person} data-wide>{i > 0 && <Field label={`Guest ${i}`}><input name={`who${i}`} maxLength={120} defaultValue={g?.people[i] && !g.people[i].name.includes("'s guest") ? g.people[i].name : ''} /></Field>}{meals.length > 0 && <Field label={i ? 'Their meal' : 'Meal'}><select name={`meal${i}`} defaultValue={g?.people[i]?.meal || ''}><option value="">Not chosen</option>{meals.map((m) => <option key={m}>{m}</option>)}</select></Field>}</div>)}
    <Field label="Access and allergies" wide><input name="access" maxLength={400} defaultValue={g?.access || ''} /></Field>
    {questions.map((q) => <Field key={q.id} label={q.text} wide><input name={`q-${q.id}`} maxLength={300} defaultValue={g?.answers[q.id]} /></Field>)}
    <Field label="Note" wide><input name="note" maxLength={400} defaultValue={g?.note || ''} /></Field>
    <button type="submit" className={css.go} disabled={busy}>{g ? 'Save' : 'Add to the list'}</button></Slip>;
}
type Show = 'all' | Reply | 'queue' | 'seatless';
export default function GuestsRoom({ b, act, busy, open, sample, say }: RoomProps) {
  const { event: e, counts: c, guests } = b, [find, setFind] = useState(''), [show, setShow] = useState<Show>('all'), [letter, setLetter] = useState(''), [on, setOn] = useState<string | null>(open), [list, setList] = useState(''), [gmail, setGmail] = useState(false), id = e.id;
  const initial = (g: Guest) => { const w = g.name.trim().split(/\s+/); return (w.at(-1)?.[0] || '#').normalize('NFD')[0].toUpperCase(); }, letters = useMemo(() => [...new Set(guests.map(initial))].sort(), [guests]);
  const q = find.trim().toLowerCase(), test: Record<Show, (g: Guest) => boolean> = { all: () => true, yes: (g) => g.reply === 'yes' && !g.queued, maybe: (g) => g.reply === 'maybe', no: (g) => g.reply === 'no', waiting: (g) => g.reply === 'waiting', queue: (g) => g.queued, seatless: (g) => g.reply === 'yes' && !g.queued && g.seated < g.size };
  const shown = guests.filter((g) => test[show](g) && (!letter || initial(g) === letter) && (!q || [g.name, g.email, g.code, ...g.people.map((x) => x.name)].some((x) => x?.toLowerCase().includes(q))));
  const read = useMemo(() => guestsOf(list), [list]), tabs = ((([['all', 'Everyone'], ['yes', 'Coming'], ['waiting', 'No answer'], ['maybe', 'Maybe'], ['no', 'Can’t'], ['queue', 'Waiting list'], ['seatless', 'No seat']] as [Show, string][]).map(([k, t]) => [k, t, k === 'seatless' && !b.tables.length ? 0 : guests.filter(test[k]).length])) as [Show, string, number][]).filter(([k, , n]) => k === 'all' || n > 0);
  const csv = async () => { try { const r = sample ? await act('box-export', { eventId: id, format: 'csv' }, ' ') : await run('box-export', { eventId: id, format: 'csv' }); if (r) download(String(r.filename), String(r.content), String(r.mime)); } catch (x) { say((x as Error).message, true); } };
  const connect = async () => { const r = await lensRun('gmail', 'connect', { redirect: '/lenses/events?room=guests' }).catch(() => null), url = (r?.data as { result?: { authorizeUrl?: string } } | undefined)?.result?.authorizeUrl; if (url) window.location.href = url; else say('Gmail can’t be linked right now. Copy the message and the addresses instead.', true); };
  return (
    <div className={css.split}>
      <Card title="Will call" className={css.will} aside={guests.length > 0 && <button type="button" className={css.link} onClick={() => void csv()}>Download the list</button>}>
        <div className={css.tabs} role="group" aria-label="Show">{tabs.map(([k, t, n]) => <button key={k} type="button" aria-pressed={show === k} onClick={() => { setShow(k); setLetter(''); }}>{t} <b>{n}</b></button>)}</div>
        <div className={css.finder}><input type="search" aria-label="Find a guest" placeholder="Find by name, email or code" value={find} onChange={(x) => setFind(x.target.value)} />{guests.length > 14 && <div className={css.az} role="group" aria-label="Last name starts with">{letters.map((l) => <button key={l} type="button" aria-pressed={letter === l} onClick={() => setLetter(letter === l ? '' : l)}>{l}</button>)}</div>}</div>
        <ul className={css.guests}>{shown.slice(0, 200).map((g) => <li key={g.id} data-open={on === g.id || undefined}>
          <button type="button" aria-expanded={on === g.id} onClick={() => setOn(on === g.id ? null : g.id)}><code>{g.code}</code><b>{g.name}{g.size > 1 && <i>+{g.size - 1}</i>}</b><small>{[...new Set(g.people.map((x) => x.meal).filter(Boolean))].join(', ')}</small><em data-reply={g.queued ? 'queue' : g.arrived ? 'in' : g.reply}>{g.queued ? 'Waiting list' : g.arrived ? (g.arrived < g.size ? `${g.arrived} of ${g.size} in` : 'In') : REPLIES[g.reply]}</em></button>
          {on === g.id && <div className={css.open}>
            <p>{[g.email || 'No email', g.seats.length ? g.seats.map((x) => x.label).join(', ') : b.tables.length && g.reply === 'yes' ? 'No seat yet' : null, g.access && `Access: ${g.access}`, ...b.design.questions.map((x) => g.answers[x.id] && `${x.text} ${g.answers[x.id]}`), g.note, g.noMail && 'Asked not to be emailed', { page: 'Replied on your page', door: 'Walked in', import: 'From your list', you: 'Added by you' }[g.source]].filter(Boolean).join('. ')}.</p>
            <div className={css.row}>{g.queued && <button type="button" className={css.go} disabled={busy} onClick={() => void act('box-guest-letin', { eventId: id, id: g.id })}>Give them a place</button>}{g.link && !sample && <Copy text={whole(g.link)} label={g.reply === 'waiting' ? 'Copy their own invitation' : 'Copy their ticket link'} />}<Remove what={g.name} busy={busy} onYes={() => void act('box-guest-delete', { eventId: id, id: g.id })} /></div>
            <GuestForm key={`${g.id}${g.size}${g.reply}`} b={b} g={g} busy={busy} save={(f) => act('box-guest-save', { eventId: id, id: g.id, ...f })} /></div>}</li>)}</ul>
        {shown.length > 200 && <p>{shown.length - 200} more. Search to narrow it down.</p>}
        {!shown.length && <p className={css.none}>{guests.length ? 'Nobody matches that.' : 'The box is empty. Paste your list, add people one at a time, or publish the page and let them reply.'}</p>}
      </Card>
      <div className={css.col}>
        <Card title="Bring in a list"><p>Paste names, one to a line, with emails if you have them. A spreadsheet saved as CSV works too. Anyone already here is updated, not doubled.</p>
          <Field label="Names"><textarea rows={5} value={list} onChange={(x) => setList(x.target.value)} placeholder={'Sam Field, sam@example.com\nAlex Moor +2'} /></Field>
          <div className={css.row}><button type="button" className={css.go} disabled={busy || !read.length} onClick={() => void act('box-guests-import', { eventId: id, rows: read }).then((r) => { if (r && !(r.rejected as unknown[])?.length) setList(''); })}>{read.length ? `Add ${many(read.length, 'name')}` : 'Add them'}</button><label className={css.quiet}>Choose a file<input type="file" className="sr-only" accept=".csv,.tsv,.txt,text/*" onChange={(x) => { const f = x.target.files?.[0]; x.target.value = ''; if (!f) return; if (f.size > 2_000_000) { say('That file is over 2 MB. Paste the names instead.', true); return; } void f.text().then(setList); }} /></label></div></Card>
        <Card title="Add one person"><Fold title="Add a guest"><GuestForm b={b} busy={busy} save={(f) => act('box-guest-save', { eventId: id, ...f })} /></Fold></Card>
        <Card title="Write to your guests">
          {sample ? <p>With your own events, this sends from your Gmail, one email to each person, with their ticket link and a way to stop.</p> : <>
            <p>It goes from your own Gmail, one email to each person, with their ticket link and a way to stop.</p>
            <Slip label="Write to your guests" keep onSave={async (f) => { const r = await act('box-message-send', { eventId: id, subject: f.get('subject'), body: f.get('body'), to: f.get('to'), site: window.location.origin }); if (r) setGmail(String(r.note).includes('isn’t linked') || String(r.note).includes("isn't linked")); return r; }}>
              <Field label="To" wide><select name="to"><option value="coming">Everyone coming</option><option value="waiting">Everyone who hasn’t answered</option><option value="queue">The waiting list</option><option value="everyone">The whole list</option></select></Field>
              <Field label="Subject" wide><input name="subject" required maxLength={200} defaultValue={e.name} /></Field><Field label="Message" wide><textarea name="body" rows={4} required maxLength={4000} /></Field><button type="submit" className={css.go} disabled={busy}>Send it</button></Slip>
            {gmail && <button type="button" className={css.quiet} onClick={() => void connect()}>Link my Gmail</button>}</>}
          {b.messages.length > 0 && <ul className={css.sent}>{b.messages.map((m) => <li key={m.id}><b>{m.subject}</b><span>{m.sent === m.of ? `Sent to ${m.sent}` : m.sent ? `Sent to ${m.sent} of ${m.of}` : 'Not sent'}, {day(m.at.slice(0, 10))}</span><div className={css.row}>{m.copy.length > 0 && <><Copy text={m.copy.join(', ')} label={`Copy ${many(m.copy.length, 'address', 'addresses')}`} /><Copy text={`${m.subject}\n\n${m.body}`} label="Copy the message" /></>}<Remove what={m.subject} busy={busy} onYes={() => void act('box-message-delete', { eventId: id, id: m.id })} /></div></li>)}</ul>}
        </Card>
      </div>
    </div>
  );
}
