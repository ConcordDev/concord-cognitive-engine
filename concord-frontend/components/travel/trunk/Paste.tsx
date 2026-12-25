'use client';

/** Paste an email, drop a file, or look in Gmail. What was read is shown first; nothing is saved until it is put on the trunk. */
import { useEffect, useRef, useState } from 'react';
import { lensRun } from '@/lib/api/client';
import { openPdf } from '@/components/research/desk/pdf';
import BookingForm from './BookingForm';
import { KINDS, plusDays, run, type Draft, type RoomProps } from './kit';
import css from './trunk.module.css';

type Found = { key: string; draft: Draft; from?: string };
export async function wordsOf(file: File): Promise<string> {
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') return file.text();
  const doc = await openPdf(await file.arrayBuffer());
  try { const pages = await Promise.all(Array.from({ length: Math.min(6, doc.numPages) }, async (_, i) => (await (await doc.getPage(i + 1)).getTextContent()).items.map((x) => ('str' in x ? x.str + (x.hasEOL ? '\n' : ' ') : '')).join(''))); return pages.join('\n'); } finally { void doc.destroy(); }
}
const HEAD: Record<string, string> = { kind: 'type', company: 'provider', name: 'provider', airline: 'provider', hotel: 'provider', 'flight number': 'number', start: 'date', 'start date': 'date', 'check in': 'date', 'check-in': 'date', 'start time': 'time', end: 'endDate', 'end date': 'endDate', 'check out': 'endDate', 'check-out': 'endDate', 'end time': 'endTime', code: 'confirmationCode', confirmation: 'confirmationCode', 'confirmation code': 'confirmationCode', price: 'cost', notes: 'note', enddate: 'endDate', endtime: 'endTime', confirmationcode: 'confirmationCode' };
/** Bookings kept as rows: a spreadsheet saved as CSV, or a trip downloaded from here. Null when the file is something to read instead. */
export function rowsOf(name: string, text: string): Record<string, unknown>[] | null {
  if (/\.json$/i.test(name)) { try { const got = JSON.parse(text).bookings; return Array.isArray(got) ? got.filter((b) => b?.status !== 'cancelled') : null; } catch { return null; } }
  if (!/\.csv$/i.test(name)) return null;
  const lines: string[][] = [[]]; let cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) { const c = text[i]; if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += c; i++; } else quoted = false; } else if (c === '"') quoted = true; else if (c === ',' || c === '\n') { lines.at(-1)!.push(cell.trim()); cell = ''; if (c === '\n') lines.push([]); } else if (c !== '\r') cell += c; }
  lines.at(-1)!.push(cell.trim()); const [head, ...rows] = lines.filter((l) => l.some(Boolean)), keys = (head || []).map((k) => HEAD[k.toLowerCase()] || k.toLowerCase());
  return keys.includes('type') && keys.includes('date') ? rows.map((r) => Object.fromEntries(keys.map((k, i) => [k, k === 'type' ? r[i]?.toLowerCase() : r[i] || undefined]))) : null;
}
/** For the sample trip: an email that fills the night nobody has booked. */
export const sampleEmail = (night: string) => { const d = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }); return `Subject: Your reservation is confirmed\n\nHotel: Pousada da Vila\nAddress: Largo da Vila 3, Sintra\nConfirmation number: PV55310\nCheck-in: ${d(night)}, from 3:00 PM\nCheck-out: ${d(plusDays(night, 1))}, by 11:00 AM\nTotal: €121.00\n\nThank you for booking with us.`; };

export default function Paste({ b, act, busy, sample, go }: RoomProps) {
  const [text, setText] = useState(''); const [found, setFound] = useState<Found[]>([]); const [said, setSaid] = useState(''); const [reading, setReading] = useState(false); const [over, setOver] = useState(false); const [gmail, setGmail] = useState<'ask' | null>(null);
  const area = useRef<HTMLTextAreaElement>(null), n = useRef(0), put = useRef<string[]>([]);
  useEffect(() => { area.current?.focus({ preventScroll: true }); }, []);
  const show = (drafts: { draft: Draft; from?: string }[]) => setFound(drafts.map((d) => ({ ...d, key: `d${++n.current}` })));
  const read = async (words: string) => {
    setReading(true); setSaid(''); setFound([]);
    try { const got = sample ? await act('trunk-read', { tripId: b.trip.id, text: words }, ' ') : await run('trunk-read', { tripId: b.trip.id, text: words }); const list = (got?.bookings || []) as Draft[]; if (list.length) { show(list.map((draft) => ({ draft }))); setSaid(`${list.length === 1 ? 'One booking' : `${list.length} bookings`} read. Check it, then put it on.`); } }
    catch (e) { setSaid((e as Error).message); } finally { setReading(false); }
  };
  const take = async (files: FileList | null) => { const f = files?.[0]; if (!f) return; if (f.size > 8_000_000) { setSaid('That file is over 8 MB. Paste the words instead.'); return; } try { const words = await wordsOf(f), rows = rowsOf(f.name, words); if (rows) { await act('trunk-import', { tripId: b.trip.id, rows }); return; } setText(words.slice(0, 200_000)); await read(words.slice(0, 200_000)); } catch { setSaid('That file could not be opened. Paste the words instead.'); } };
  const inbox = async () => {
    setReading(true); setSaid('Looking through your Gmail…'); setGmail(null);
    try { const r = await run<{ connected: boolean; available: boolean; found: { subject: string; booking: Draft }[]; note: string }>('trunk-inbox', { tripId: b.trip.id }); if (!r.connected && r.available) setGmail('ask'); show(r.found.map((x) => ({ draft: x.booking, from: x.subject }))); setSaid(r.note || `${r.found.length} found. Check each one, then put it on.`); }
    catch (e) { setSaid((e as Error).message); } finally { setReading(false); }
  };
  const connect = async () => { const r = await lensRun('gmail', 'connect', { redirect: '/lenses/travel?room=bookings&open=paste' }).catch(() => null); const url = (r?.data as { result?: { authorizeUrl?: string } } | undefined)?.result?.authorizeUrl; if (url) window.location.href = url; else setSaid('Gmail can’t be connected right now. Paste the words instead.'); };
  const save = async (x: Found, input: Record<string, unknown>) => {
    const r = await act('trunk-booking-save', { tripId: b.trip.id, ...input }); if (!r) return null;
    if (r.labelPasted) put.current.push((r.booking as { id: string }).id);
    const left = found.filter((f) => f.key !== x.key); setFound(left);
    if (!left.length) { setText(''); setSaid(''); if (put.current.length) go('trunk', `new:${put.current.join(',')}`); }
    return r;
  };
  const gap = b.checks.find((c) => c.id.startsWith('bed:'))?.id.slice(4);
  return (
    <section className={css.paste} data-over={over || undefined} aria-label="Paste a confirmation" onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void take(e.dataTransfer.files); }}>
      <h2>Paste a confirmation</h2>
      <p>Open the email from the airline, hotel or railway, copy all of it and paste it here. You can also drop in the PDF, calendar file or saved email, or a spreadsheet of bookings saved as CSV.</p>
      <textarea ref={area} rows={found.length ? 3 : 6} value={text} aria-label="The words of the confirmation" onChange={(e) => setText(e.target.value)} onPaste={(e) => { const words = e.clipboardData.getData('text'); if (words.trim().length > 40 && !text.trim()) { e.preventDefault(); setText(words); void read(words); } }} />
      <div className={css.row}>
        <button type="button" className={css.go} disabled={reading || busy || text.trim().length < 5} onClick={() => void read(text)}>{reading ? 'Reading…' : 'Read it'}</button>
        <label className={css.quiet}>Choose a file<input type="file" className="sr-only" accept=".pdf,.eml,.ics,.txt,.html,.json,.csv,application/pdf,text/*" onChange={(e) => { void take(e.target.files); e.target.value = ''; }} /></label>
        {!sample && <button type="button" className={css.quiet} disabled={reading} onClick={() => void inbox()}>Look in my Gmail</button>}
        {sample && gap && <button type="button" className={css.quiet} disabled={reading || busy} onClick={() => { const t = sampleEmail(gap); setText(t); void read(t); }}>Try it with a sample email</button>}
        {gmail && <button type="button" className={css.go} onClick={() => void connect()}>Connect Gmail</button>}
      </div>
      {said && <p role="status" className={css.heard}>{said}</p>}
      {found.map((x) => <article key={x.key} className={css.found}><h3>{KINDS[x.draft.type]}{x.draft.provider ? `, ${x.draft.provider}` : ''}</h3>{x.from && <p className={css.note}>From “{x.from}”</p>}
        <BookingForm start={x.draft} busy={busy} sample={sample} submit={x.draft.confirmationCode ? 'Put it on the trunk' : 'Save it'} onSave={(input) => save(x, input)} also={<button type="button" className={css.link} onClick={() => setFound((f) => f.filter((y) => y.key !== x.key))}>Not this one</button>} /></article>)}
    </section>
  );
}
