'use client';

/**
 * The Estate Agent Window: the homes one person is looking at, lit up on cards
 * behind bottle-green glass. Asking prices and loan numbers are what they typed.
 * Buying, paying and sending an offer are off, and no room here may suggest
 * otherwise. Do not mount the older valuation, trading or agent panels here.
 */
import { UnlessVisitor } from '@/components/auth/GuestWelcome';
import { useCallback, useEffect, useRef, useState } from 'react';
import CompareRoom from './window/CompareRoom';
import DocumentsRoom from './window/DocumentsRoom';
import ListingsRoom from './window/ListingsRoom';
import OffersRoom from './window/OffersRoom';
import PlacesRoom from './window/PlacesRoom';
import ViewingsRoom from './window/ViewingsRoom';
import { windowFonts } from './window/fonts';
import { clock, day, run, today, type Act, type Go, type Room, type WindowData } from './window/kit';
import css from './window/window.module.css';

export type { Room } from './window/kit';
export const ROOMS: [Room, string][] = [['listings', 'Listings'], ['compare', 'Compare'], ['places', 'Places'], ['viewings', 'Viewings'], ['offers', 'Offers'], ['documents', 'Documents']];
const PAGES = { listings: ListingsRoom, compare: CompareRoom, places: PlacesRoom, viewings: ViewingsRoom, offers: OffersRoom, documents: DocumentsRoom };
const COMMON = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'NZD', 'INR', 'JPY', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'ZAR', 'NGN', 'KES', 'BRL', 'MXN', 'SGD', 'HKD', 'PHP', 'AED'];

export default function AgentWindow({ room = 'listings', onRoomChange, start = null }: { room?: Room; onRoomChange?: (r: Room) => void; start?: string | null }) {
  const [w, setW] = useState<WindowData | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(start);
  const turn = useRef(0);
  const working = useRef(false);

  const load = useCallback(async () => {
    const mine = ++turn.current;
    const next = await run<WindowData>('window-list');
    if (mine === turn.current) { setW(next); setFailed(null); }
  }, []);
  useEffect(() => { load().catch((e: Error) => setFailed(e.message)); }, [load]);

  const act: Act = useCallback(async (fn) => {
    if (working.current) return false;
    working.current = true; setBusy(true); setSaid(null);
    try { const text = await fn(); await load(); if (text) setSaid({ text }); return true; }
    catch (e) { setSaid({ text: e instanceof Error ? e.message : 'That did not work. Try again.', bad: true }); return false; }
    finally { working.current = false; setBusy(false); }
  }, [load]);
  const go: Go = useCallback((r, home) => { setOpen(home || null); if (r !== room) { setSaid(null); onRoomChange?.(r); } }, [onRoomChange, room]);

  const currency = w?.currency || null;
  const money = useCallback((n: number | null) => (Number(n) || 0).toLocaleString(undefined, { ...(currency ? { style: 'currency' as const, currency } : {}), minimumFractionDigits: 0, maximumFractionDigits: 2, ...(Number.isInteger(n) ? {} : { minimumFractionDigits: 2 }) }), [currency]);

  if (!w) return <div className={`${css.window} ${windowFonts}`}>{failed ? <UnlessVisitor because={failed}><p className={css.none} role="alert">Your homes would not load. {failed} <button type="button" onClick={() => { setFailed(null); load().catch((e: Error) => setFailed(e.message)); }}>Try again</button></p></UnlessVisitor> : <p className={css.none} role="status">Lighting the window…</p>}</div>;
  const Page = PAGES[room];
  const next = w.viewings.find((v) => v.status !== 'cancelled' && !v.seen && v.date >= today());
  const prices = w.places.filter((h) => h.price && h.verdict !== 'no').map((h) => h.price as number);
  const short = w.places.filter((h) => h.verdict === 'yes').length;
  return (
    <div className={`${css.window} ${windowFonts}`} aria-busy={busy}>
      <header className={css.sign}>
        <nav aria-label="Real Estate rooms">{ROOMS.map(([id, word]) => <button key={id} type="button" aria-current={room === id ? 'page' : undefined} onClick={() => go(id)}>{word}</button>)}</nav>
        {w.places.length > 0 && <dl>
          <div><dt>Homes</dt><dd>{w.places.length}</dd></div>
          <div><dt>Shortlisted</dt><dd>{short}</dd></div>
          {prices.length > 0 && <div><dt>Asking</dt><dd>{money(Math.min(...prices))}{prices.length > 1 && Math.min(...prices) !== Math.max(...prices) && ` to ${money(Math.max(...prices))}`}</dd></div>}
          <div><dt>Next viewing</dt><dd>{next ? `${next.date === today() ? 'Today' : day(next.date)}${next.time ? `, ${clock(next.time)}` : ''}` : 'None'}</dd></div>
        </dl>}
      </header>
      <div className={css.floor}>
        {(said || failed) && <p className={css.said} role={said && !said.bad ? 'status' : 'alert'}>{said?.text || failed}</p>}
        <Page key={room} w={w} money={money} act={act} busy={busy} go={go} open={open} reload={load} />
        <p className={css.base}><span>Your own records. Concord does not sell homes, send offers or take money here.</span><label>Show amounts in <select value={currency || ''} disabled={busy} onChange={(e) => { const c = e.target.value; void act(async () => { await run('loan-save', { currency: c }); }); }}><option value="">Plain numbers</option>{[...new Set([...COMMON, ...(currency ? [currency] : [])])].map((c) => <option key={c}>{c}</option>)}</select></label></p>
      </div>
    </div>
  );
}
