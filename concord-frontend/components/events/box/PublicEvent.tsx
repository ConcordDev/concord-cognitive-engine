'use client';

/** A published event, for anyone with the link. No account. A ticket's secret stays after the # so it never reaches a server log. */
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import GuestPage from './GuestPage';
import { ReplyCard, TicketCard } from './ReplyCard';
import { boxFonts } from './fonts';
import { whole, type Page, type Ticket } from './kit';
import css from './guest.module.css';

type Shown = Page & { ticket: Ticket | null; stale: boolean };
const API = '/api/public-share/event';
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const keep = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private window: the link still works */ } };

export default function PublicEvent({ slug }: { slug: string }) {
  const [p, setP] = useState<Shown | null>(null), [gone, setGone] = useState(''), [r, setR] = useState(''), [edit, setEdit] = useState(false), [said, setSaid] = useState(''), key = `concord-ticket:${slug}`;
  const load = useCallback(async (secret: string) => {
    try { const res = await fetch(`${API}/${encodeURIComponent(slug)}`, { headers: secret ? { 'x-event-ticket': secret } : {}, cache: 'no-store' }), j = await res.json().catch(() => null); if (res.status === 404) { setGone('This page isn’t up. The host may have taken it down, or the link may be missing a piece.'); return; } if (!j?.ok) throw new Error(); setP(j.result); setGone(''); if (j.result.stale) setR(''); }
    catch { setGone((g) => g || 'The page didn’t load. Check your connection and try again.'); }
  }, [slug]);
  useEffect(() => { const s = /[#&]r=([\w-]{10,60})/.exec(window.location.hash)?.[1] || read(key) || ''; setR(s); void load(s); }, [key, load]);
  // A place can come up while the ticket is open in a pocket, so it looks again when it is looked at.
  useEffect(() => { const look = () => { if (document.visibilityState === 'visible' && !edit) void load(r); }; document.addEventListener('visibilitychange', look); return () => document.removeEventListener('visibilitychange', look); }, [r, edit, load]);
  const send = async (input: Record<string, unknown>): Promise<string | null> => {
    try {
      const res = await fetch(`${API}/${encodeURIComponent(slug)}/reply`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...input, ...(r ? { r } : {}) }) }), j = await res.json().catch(() => null);
      if (!j?.ok) return res.status === 429 ? 'That’s a lot of tries. Wait a minute, then send it again.' : j?.error || 'That didn’t send. Try again.';
      const secret = j.result.r || r; setR(secret); keep(key, secret); window.history.replaceState(null, '', `#r=${secret}`); setSaid(j.result.note || ''); setEdit(false); await load(secret); document.getElementById('reply')?.scrollIntoView({ block: 'start', behavior: 'smooth' }); return null;
    } catch { return 'That didn’t send. Check your connection and try again.'; }
  };
  if (!p) return <main className={`${css.wait} ${boxFonts}`}><p role={gone ? 'alert' : 'status'}>{gone || 'Opening the invitation…'}</p>{gone && <button type="button" onClick={() => { setGone(''); void load(r); }}>Try again</button>}</main>;
  const t = p.ticket;
  return (
    <main className={`${css.full} ${boxFonts}`} data-theme={p.design.theme}>
      <GuestPage page={p} photo={p.design.photo ? `${API}/${encodeURIComponent(slug)}/photo?v=${p.design.photo.id}` : null} foot={<>Made with Events on Concord. <Link href="/lenses/events">Put on your own, free</Link></>}>
        <div id="reply">{t && !edit ? <TicketCard page={p} ticket={t} link={whole(`/e/${slug}#r=${r}`)} said={said} onChange={() => { setSaid(''); setEdit(true); }} onStop={(stop) => void send({ stop }).then((bad) => bad && setSaid(bad))} /> : <ReplyCard key={t ? 'edit' : 'new'} page={p} was={t} onSend={send} onClose={t ? () => setEdit(false) : undefined} />}</div>
      </GuestPage>
    </main>
  );
}
