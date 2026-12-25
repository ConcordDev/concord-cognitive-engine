'use client';

/**
 * The Steamer Trunk. A trip is a trunk, and a label goes on the lid only when the
 * server has saved a booking with its code. Records only: Concord never books,
 * sells or prices travel, and nobody on a trip is contacted. The records are the
 * travel domain's trunk-* actions (server/lib/travel/trunk.js).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useGuest } from '@/lib/guest';
import { registerHref } from '@/lib/signup-destination';
import { WorkThread } from '@/components/threads/WorkThread';
import BookingsRoom from './trunk/BookingsRoom';
import DaysRoom from './trunk/DaysRoom';
import KnowRoom from './trunk/KnowRoom';
import MoneyRoom from './trunk/MoneyRoom';
import PackRoom from './trunk/PackRoom';
import PapersRoom from './trunk/PapersRoom';
import TripForm from './trunk/TripForm';
import TrunkRoom from './trunk/TrunkRoom';
import { Lid } from './trunk/Labels';
import { trunkFonts } from './trunk/fonts';
import { daysTo, run, span, type Act, type Board, type Room, type Saved } from './trunk/kit';
import css from './trunk/trunk.module.css';

export type { Room } from './trunk/kit';
export const ROOMS: { id: Room; label: string }[] = [{ id: 'trunk', label: 'Trunk' }, { id: 'days', label: 'Days' }, { id: 'bookings', label: 'Bookings' }, { id: 'papers', label: 'Papers' }, { id: 'pack', label: 'Pack' }, { id: 'money', label: 'Money' }, { id: 'know', label: 'Before you go' }];
const PAGES = { trunk: TrunkRoom, days: DaysRoom, bookings: BookingsRoom, papers: PapersRoom, pack: PackRoom, money: MoneyRoom, know: KnowRoom };
type Empty = Omit<Board, 'trip'> & { trip: null };

export default function TheTrunk({ room: asked, start = null, trip: first = null, onRoomChange }: { room?: Room; start?: string | null; trip?: string | null; onRoomChange?: (r: Room) => void }) {
  const [own, setOwn] = useState<Room>('trunk'), room = asked ?? own, [tripId, setTripId] = useState(first), [b, setB] = useState<Board | Empty | null>(null), [adding, setAdding] = useState(false);
  const [failed, setFailed] = useState(''), [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null), [busy, setBusy] = useState(false), [open, setOpen] = useState<string | null>(start), [fresh, setFresh] = useState<string[]>([]), [stamp, setStamp] = useState(0);
  // A signed-out visitor, or anyone who asks, works a made-up trip. The server replays their steps on it and saves nothing.
  const guest = useGuest(), [look, setLook] = useState(false), sample = guest || look, steps = useRef<{ action: string; input: Record<string, unknown> }[]>([]), turn = useRef(0), working = useRef(false), top = useRef<HTMLDivElement>(null);

  const load = useCallback(async (id: string | null = tripId) => {
    const mine = ++turn.current, next = sample ? (await run<{ board: Board }>('trunk-sample', { steps: steps.current, tripId: id })).board : await run<Board>('trunk-board', { tripId: id });
    if (mine === turn.current) { setB(next); setFailed(''); }
    return next;
  }, [sample, tripId]);
  useEffect(() => { load().catch((e: Error) => setFailed(e.message)); }, [load]);

  const act: Act = useCallback(async (action, input, text) => {
    if (working.current) return null;
    working.current = true; setBusy(true); setSaid(null); let got: Saved | null = null, note = text;
    try {
      if (sample) { const next = [...steps.current, { action, input: input || {} }], s = await run<{ board: Board; result: Saved }>('trunk-sample', { steps: next, tripId }); steps.current = next; turn.current++; setB(s.board); got = s.result; }
      else {
        got = await run(action, input); const gone = action === 'trunk-trip-delete' || action === 'trunk-leave', made = (got?.trip as { id?: string } | undefined)?.id;
        await load(gone ? '' : made || undefined); if (gone) setTripId(''); else if (made && made !== tripId) setTripId(made);
      }
      note = (note ?? got?.note ?? '').trim(); if (note) setSaid({ text: note }); setStamp((n) => n + 1); return got;
    } catch (e) { setSaid({ text: got ? 'Saved, but the trunk would not refresh. Reload to see it.' : (e as Error).message, bad: true }); return got; }
    finally { working.current = false; setBusy(false); }
  }, [load, sample, tripId]);

  /** Opens a room. "new:<ids>" lands on the lid with those labels going down. */
  const go = useCallback((r: Room, at?: string | null) => {
    const put = at?.startsWith('new:') ? at.slice(4).split(',') : []; setFresh(put); setOpen(put.length ? null : at || null); if (!put.length) setSaid(null); setOwn(r); onRoomChange?.(r);
    top.current?.scrollIntoView?.({ block: 'start' });
  }, [onRoomChange]);
  const swap = (on: boolean) => { steps.current = []; setSaid(null); setOpen(null); setFresh([]); setAdding(false); setB(null); setTripId(null); setLook(on); go('trunk'); };
  const say = useCallback((text: string, bad?: boolean) => setSaid({ text, bad }), []);

  // The forecast only reaches 16 days, so it is asked for once a trip comes into range, and again when it is half a day old.
  const trip = b?.trip, near = !!trip?.place && !sample && b?.role !== 'viewer' && daysTo(trip.startDate) <= 15 && daysTo(trip.endDate) >= 0, taken = b?.weather?.at, forecast = useRef('');
  useEffect(() => {
    if (!near || !trip || forecast.current === trip.id || (taken && Date.now() - Date.parse(taken) < 43_200_000)) return;
    forecast.current = trip.id; run('trunk-weather', { tripId: trip.id }).then(() => load(trip.id)).catch(() => {});
  }, [near, taken, trip, load]);

  if (!b) return <div className={`${css.room} ${trunkFonts}`}>{failed ? <p className={css.none} role="alert">The trunk would not open. {failed} <button type="button" className={css.quiet} onClick={() => { setFailed(''); load().catch((e: Error) => setFailed(e.message)); }}>Try again</button></p> : <p className={css.none} role="status">Undoing the straps…</p>}</div>;
  const create = async (f: Record<string, unknown>) => { const r = await act('trunk-trip-save', f); if (r) { setAdding(false); setOpen(null); setFresh([]); setOwn('trunk'); onRoomChange?.('trunk'); } return r; };
  const Page = PAGES[room], on = !trip || sample ? null : room === 'bookings' && b.bookings.some((x) => x.id === open) ? `travel.booking:${open}` : room === 'trunk' && b.role === 'owner' ? `travel.trip:${trip.id}` : null;
  return (
    <div ref={top} className={`${css.room} ${trunkFonts}`} aria-busy={busy}>
      <header className={css.top}>
        {trip && <nav aria-label="Travel rooms">{ROOMS.map((r) => <button key={r.id} type="button" aria-current={room === r.id && !adding ? 'page' : undefined} onClick={() => { setAdding(false); go(r.id); }}>{r.label}</button>)}</nav>}
        {trip && <div className={css.which}>
          {b.trips.length > 1 && <label><span className="sr-only">Trip</span><select value={trip.id} onChange={(e) => { setTripId(e.target.value); go('trunk'); }}>{b.trips.map((t) => <option key={t.id} value={t.id}>{t.name}, {span(t.startDate, t.endDate)}{t.from ? `, with ${t.from}` : ''}</option>)}</select></label>}
          {!sample && <button type="button" aria-pressed={adding} onClick={() => setAdding(!adding)}>New trip</button>}
        </div>}
      </header>
      {sample && <p className={css.sample}><b>This is a sample trip.</b> Work it as if it were yours. Nothing here is saved.{guest ? <Link href={registerHref('/lenses/travel')}>Start your own, free</Link> : <button type="button" onClick={() => swap(false)}>Back to mine</button>}</p>}
      {on && <WorkThread on={on} within="travel" stamp={String(stamp)} onChange={() => void load()} />}
      {said && <p className={css.said} data-bad={said.bad || undefined} role={said.bad ? 'alert' : 'status'}>{said.text}</p>}
      {!trip || adding ? (
        <Lid label="A new trunk"><div className={css.begin}><h1>{b.trips.length ? 'Where to next?' : 'Where are you going?'}</h1><TripForm sample={sample} busy={busy} onSave={create} />
          {!b.trips.length && <p>Then paste the emails you got when you booked. <button type="button" className={css.link} onClick={() => swap(true)}>Look around a sample first</button></p>}</div></Lid>
      ) : <Page key={`${room}${trip.id}${sample}`} b={b as Board} act={act} busy={busy} go={go} open={open} sample={sample} fresh={fresh} say={say} />}
    </div>
  );
}
