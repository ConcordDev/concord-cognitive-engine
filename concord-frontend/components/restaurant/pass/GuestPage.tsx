'use client';

/** The page a restaurant hands its guests. It opens without an account; asking for a table needs one so the answer can reach them. */
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useGuest } from '@/lib/guest';
import { registerHref } from '@/lib/signup-destination';
import { MenuCard } from './MenuCard';
import { passFonts } from './fonts';
import { Card, Field, Remove, Slip, clock, day, many, moneyIn, num, plusDays, run, today, type Dish } from './kit';
import css from './pass.module.css';

interface Page { name: string; cuisine: string; hours: string; address: string; currency: string | null; menu: Dish[]; average: number | null; yours: boolean; reviews: { id: string; rating: number; text: string; on: string; reply: string | null }[]; requests: { id: string; date: string; time: string; partySize: number; status: string; reviewed: boolean }[] }
const ANSWER: Record<string, string> = { requested: 'Waiting for the restaurant to answer', accepted: 'Your table is booked', seated: 'Enjoy your meal', completed: 'Thanks for coming', cancelled: 'Cancelled', 'no-show': 'Marked as missed' };

export default function GuestPage({ pageId }: { pageId: string }) {
  const signedIn = !useGuest();
  const [p, setP] = useState<Page | null>(null); const [failed, setFailed] = useState(''); const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => setP(await run<Page>('pass-page', { pageId })), [pageId]);
  useEffect(() => { load().catch((e: Error) => setFailed(e.message)); }, [load]);
  const act = async (action: string, input: Record<string, unknown>) => {
    setBusy(true); setSaid(null);
    try { const r = await run(action, { pageId, ...input }); await load(); setSaid({ text: r.note || 'Done.' }); return true; }
    catch (e) { setSaid({ text: (e as Error).message, bad: true }); return false; } finally { setBusy(false); }
  };
  if (!p) return <div className={`${css.kitchen} ${passFonts}`}><p className={css.none} role={failed ? 'alert' : 'status'}>{failed || 'Opening the menu…'}</p></div>;
  return (
    <div className={`${css.kitchen} ${css.guest} ${passFonts}`}>
      <div className={css.split}>
        <MenuCard {...p} dishes={p.menu} money={moneyIn(p.currency)} count={p.reviews.length} />
        <div className={css.col}>
          {said && <p className={css.said} data-bad={said.bad || undefined} role={said.bad ? 'alert' : 'status'}>{said.text}</p>}
          <Card title="Ask for a table">
            {p.yours ? <p>This is your page. Guests ask for a table here. <Link href="/lenses/restaurant?room=floor">Open your book</Link></p> : signedIn ? (
              <Slip label="Ask for a table" onSave={(f) => act('pass-page-request', { guest: f.get('guest'), partySize: num(f.get('party')), date: f.get('date'), time: f.get('time'), notes: f.get('notes') })}>
                <Field label="Your name"><input name="guest" required maxLength={80} /></Field><Field label="How many"><input name="party" type="number" min={1} max={100} defaultValue={2} required /></Field>
                <Field label="Date"><input name="date" type="date" min={today()} max={plusDays(today(), 366)} defaultValue={today()} required /></Field><Field label="Time"><input name="time" type="time" defaultValue="19:00" required /></Field>
                <Field label="Allergies or notes" wide><input name="notes" maxLength={300} /></Field><button className={css.go} disabled={busy}>Ask for a table</button>
              </Slip>
            ) : <><p>Make a free account and the restaurant’s answer will be waiting here. Nothing is paid or held.</p><Link className={css.go} href={registerHref(`/lenses/restaurant?at=${pageId}`)}>Sign up to ask</Link></>}
          </Card>
          {p.requests.length > 0 && <Card title="Your tables"><ul className={css.cards}>{p.requests.map((r) => (
            <li key={r.id}><p className={css.when}><time>{day(r.date)}, {clock(r.time)}</time><span>{many(r.partySize, 'person', 'people')}</span></p><p>{ANSWER[r.status] || r.status}</p>
              {['requested', 'accepted'].includes(r.status) && <Remove what={`${day(r.date)} ${clock(r.time)}`} label="Cancel" busy={busy} onYes={() => void act('pass-page-cancel', { id: r.id })} />}
              {r.status === 'completed' && !r.reviewed && <Slip label="Review your visit" onSave={(f) => act('pass-page-review', { id: r.id, rating: num(f.get('rating')), text: f.get('text') })}><Field label="Out of 5"><input name="rating" type="number" min={1} max={5} defaultValue={5} required /></Field><Field label="How was it?" wide><textarea name="text" rows={2} maxLength={1000} required /></Field><button className={css.go} disabled={busy}>Post review</button></Slip>}</li>
          ))}</ul></Card>}
          {p.reviews.length > 0 && <Card title="From guests"><ul className={css.cards}>{p.reviews.map((r) => <li key={r.id}><p className={css.when}><b>{r.rating} of 5</b><time>{day(r.on)}</time></p><p>{r.text}</p>{r.reply && <blockquote>{r.reply}</blockquote>}</li>)}</ul></Card>}
        </div>
      </div>
    </div>
  );
}
