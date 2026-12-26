'use client';

/**
 * The Steamer Trunk. A trip is a trunk, and a label goes on the lid only when the
 * server has saved a booking with its code. Records only: Concord never books,
 * sells or prices travel, and nobody on a trip is contacted. The records are the
 * travel domain's trunk-* actions (server/lib/travel/trunk.js).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useAppBoard, type BoardPlan } from '@/lib/app-board';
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
import { daysTo, run, span, type Board, type Room } from './trunk/kit';
import css from './trunk/trunk.module.css';

export type { Room } from './trunk/kit';
export const ROOMS: { id: Room; label: string }[] = [{ id: 'trunk', label: 'Trunk' }, { id: 'days', label: 'Days' }, { id: 'bookings', label: 'Bookings' }, { id: 'papers', label: 'Papers' }, { id: 'pack', label: 'Pack' }, { id: 'money', label: 'Money' }, { id: 'know', label: 'Before you go' }];
const PAGES = { trunk: TrunkRoom, days: DaysRoom, bookings: BookingsRoom, papers: PapersRoom, pack: PackRoom, money: MoneyRoom, know: KnowRoom };
type Empty = Omit<Board, 'trip'> & { trip: null };
const PLAN: BoardPlan<Board | Empty> = {
  run, name: 'the trunk', read: 'trunk-board', sample: 'trunk-sample', idKey: 'tripId', idOf: (b) => b.trip?.id,
  made: (r) => (r?.trip as { id?: string } | undefined)?.id, gone: (action) => action === 'trunk-trip-delete' || action === 'trunk-leave',
};

export default function TheTrunk({ room: asked, start = null, trip: first = null, onRoomChange }: { room?: Room; start?: string | null; trip?: string | null; onRoomChange?: (r: Room) => void }) {
  const [own, setOwn] = useState<Room>('trunk'), room = asked ?? own, [adding, setAdding] = useState(false), [open, setOpen] = useState<string | null>(start), [fresh, setFresh] = useState<string[]>([]);
  // A signed-out visitor, or anyone who asks, works a made-up trip. The server replays their steps on it and saves nothing.
  const { b, choose, guest, sample, swap: turnTo, act, busy, stamp, said, say, hush, failed, retry, load } = useAppBoard(PLAN, first), top = useRef<HTMLDivElement>(null);

  /** Opens a room. "new:<ids>" lands on the lid with those labels going down. */
  const go = useCallback((r: Room, at?: string | null) => {
    const put = at?.startsWith('new:') ? at.slice(4).split(',') : []; setFresh(put); setOpen(put.length ? null : at || null); if (!put.length) hush(); setOwn(r); onRoomChange?.(r);
    top.current?.scrollIntoView?.({ block: 'start' });
  }, [onRoomChange, hush]);
  const swap = (on: boolean) => { setOpen(null); setFresh([]); setAdding(false); go('trunk'); turnTo(on); };

  // The forecast only reaches 16 days, so it is asked for once a trip comes into range, and again when it is half a day old.
  const trip = b?.trip, near = !!trip?.place && !sample && b?.role !== 'viewer' && daysTo(trip.startDate) <= 15 && daysTo(trip.endDate) >= 0, taken = b?.weather?.at, forecast = useRef('');
  useEffect(() => {
    if (!near || !trip || forecast.current === trip.id || (taken && Date.now() - Date.parse(taken) < 43_200_000)) return;
    forecast.current = trip.id; run('trunk-weather', { tripId: trip.id }).then(() => load(trip.id)).catch(() => {});
  }, [near, taken, trip, load]);

  if (!b) return <div className={`${css.room} ${trunkFonts}`}>{failed ? <p className={css.none} role="alert">The trunk would not open. {failed} <button type="button" className={css.quiet} onClick={retry}>Try again</button></p> : <p className={css.none} role="status">Undoing the straps…</p>}</div>;
  const create = async (f: Record<string, unknown>) => { const r = await act('trunk-trip-save', f); if (r) { setAdding(false); setOpen(null); setFresh([]); setOwn('trunk'); onRoomChange?.('trunk'); } return r; };
  const Page = PAGES[room], on = !trip || sample ? null : room === 'bookings' && b.bookings.some((x) => x.id === open) ? `travel.booking:${open}` : room === 'trunk' && b.role === 'owner' ? `travel.trip:${trip.id}` : null;
  return (
    <div ref={top} className={`${css.room} ${trunkFonts}`} aria-busy={busy}>
      <header className={css.top}>
        {trip && <nav aria-label="Travel rooms">{ROOMS.map((r) => <button key={r.id} type="button" aria-current={room === r.id && !adding ? 'page' : undefined} onClick={() => { setAdding(false); go(r.id); }}>{r.label}</button>)}</nav>}
        {trip && <div className={css.which}>
          {b.trips.length > 1 && <label><span className="sr-only">Trip</span><select value={trip.id} onChange={(e) => { choose(e.target.value); go('trunk'); }}>{b.trips.map((t) => <option key={t.id} value={t.id}>{t.name}, {span(t.startDate, t.endDate)}{t.from ? `, with ${t.from}` : ''}</option>)}</select></label>}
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
