'use client';

/**
 * The Box Office. A host's events, the page guests reply on, the list, the door, the
 * floor, the run of show and the back office. The sign is lit only while a page is up,
 * and a stub tears only when the server has let someone in. No ticket money is taken.
 * Its records are the events domain's box-* actions (server/lib/events/box.js).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useGuest } from '@/lib/guest';
import { registerHref } from '@/lib/signup-destination';
import { WorkThread } from '@/components/threads/WorkThread';
import DesignRoom from './box/DesignRoom';
import DoorRoom from './box/DoorRoom';
import EventForm from './box/EventForm';
import FloorRoom from './box/FloorRoom';
import GuestsRoom from './box/GuestsRoom';
import LobbyRoom from './box/LobbyRoom';
import Marquee from './box/Marquee';
import OfficeRoom from './box/OfficeRoom';
import ShowRoom from './box/ShowRoom';
import { boxFonts } from './box/fonts';
import { run, when, type Act, type Board, type Room, type Saved } from './box/kit';
import css from './box/box.module.css';

export type { Room } from './box/kit';
export const ROOMS: { id: Room; label: string }[] = [{ id: 'lobby', label: 'Lobby' }, { id: 'page', label: 'Design RSVP' }, { id: 'guests', label: 'Will call' }, { id: 'door', label: 'Door' }, { id: 'floor', label: 'Floor' }, { id: 'show', label: 'Run of show' }, { id: 'office', label: 'Back office' }];
const PAGES = { lobby: LobbyRoom, page: DesignRoom, guests: GuestsRoom, door: DoorRoom, floor: FloorRoom, show: ShowRoom, office: OfficeRoom };
type Empty = Pick<Board, 'today' | 'events' | 'kinds'> & { event: null };

export default function TheBoxOffice({ room: asked, start = null, event: first = null, onRoomChange }: { room?: Room; start?: string | null; event?: string | null; onRoomChange?: (r: Room) => void }) {
  const [own, setOwn] = useState<Room>('lobby'), room = asked ?? own, [eventId, setHand] = useState(first), [b, setB] = useState<Board | Empty | null>(null), [adding, setAdding] = useState(false);
  const [failed, setFailed] = useState(''), [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null), [busy, setBusy] = useState(false), [open, setOpen] = useState<string | null>(start), [stamp, setStamp] = useState(0);
  // A signed-out visitor, or anyone who asks, works a made-up event. The server replays their steps on it and saves nothing.
  const guest = useGuest(), [look, setLook] = useState(false), sample = guest || look, steps = useRef<{ action: string; input: Record<string, unknown> }[]>([]), turn = useRef(0), line = useRef<Promise<unknown>>(Promise.resolve()), top = useRef<HTMLDivElement>(null);
  // Which event is in hand and whose, read when a save lands and not when it was asked for.
  const hand = useRef(first), mode = useRef(sample), setEventId = useCallback((id: string | null) => { hand.current = id; setHand(id); }, []); useEffect(() => { mode.current = sample; }, [sample]);

  const load = useCallback(async (id: string | null = hand.current) => {
    const mine = ++turn.current, next = sample ? (await run<{ board: Board }>('box-sample', { steps: steps.current, eventId: id })).board : await run<Board>('box-board', { eventId: id });
    if (mine === turn.current) { setB(next); setFailed(''); }
    return next;
  }, [sample]);
  useEffect(() => { load().catch((e: Error) => setFailed(e.message)); }, [load, eventId]);
  // Replies come in while this is open, so it looks again when it is looked at.
  useEffect(() => { if (sample) return; const again = () => { if (document.visibilityState === 'visible') void load().catch(() => {}); }; document.addEventListener('visibilitychange', again); return () => document.removeEventListener('visibilitychange', again); }, [load, sample]);

  const act: Act = useCallback((action, given = {}, text) => {
    const { onRefuse, ...input } = given as Record<string, unknown> & { onRefuse?: (m: string) => void };
    const work = async () => {
      if (mode.current !== sample) return null;
      setBusy(true); setSaid(null); let got: Saved | null = null, note = text;
      try {
        if (sample) {
          // Changes to the page run together, so trying looks doesn't use the sample up.
          const last = steps.current.at(-1), together = action === 'box-design-save' && last?.action === action && last.input.eventId === input.eventId, next = together ? [...steps.current.slice(0, -1), { action, input: { ...last.input, ...input } }] : [...steps.current, { action, input }];
          const made = action === 'box-event-save' || action === 'box-event-copy', s = await run<{ board: Board; result: Saved }>('box-sample', { steps: next, eventId: made ? null : hand.current }); steps.current = next; turn.current++; got = s.result; const at = (got?.event as { id?: string } | undefined)?.id;
          if (made && at && at !== s.board.event.id) { setEventId(at); await load(at); } else setB(s.board);
        } else {
          got = await run(action, input); const gone = action === 'box-event-delete', made = (got?.event as { id?: string } | undefined)?.id;
          if (gone) setEventId(null); else if (made) setEventId(made); await load();
        }
        note = (note ?? got?.note ?? '').trim(); if (note) setSaid({ text: note }); setStamp((n) => n + 1); return got;
      } catch (e) { const m = (e as Error).message; if (!got && onRefuse) onRefuse(m); else setSaid({ text: got ? 'Saved, but the box office would not refresh. Reload to see it.' : m, bad: true }); return got; }
      finally { setBusy(false); }
    };
    // One at a time and in order, so a quick second change is never dropped.
    const mine = line.current.then(work, work); line.current = mine; return mine;
  }, [load, sample, setEventId]);

  /** Opens a room, sometimes at one record. "event:<id>" changes which event is in hand. */
  const go = useCallback((r: Room, at?: string | null) => { if (at?.startsWith('event:')) { setEventId(at.slice(6)); setOpen(null); setSaid(null); } else { setOpen(at || null); if (at !== 'lit') setSaid(null); } setOwn(r); onRoomChange?.(r); top.current?.scrollIntoView?.({ block: 'start' }); }, [onRoomChange, setEventId]);
  const swap = (on: boolean) => { steps.current = []; mode.current = on; setSaid(null); setOpen(null); setAdding(false); setB(null); setEventId(null); setLook(on); go('lobby'); };
  const say = useCallback((text: string, bad?: boolean) => setSaid({ text, bad }), []);

  // On a phone the strip of rooms is wider than the screen, so the open one is brought into it.
  const strip = useRef<HTMLElement>(null), ready = !!b; useEffect(() => { const n = strip.current, on = n?.querySelector<HTMLElement>('[aria-current]'); if (n && on) n.scrollLeft = on.offsetLeft - n.offsetLeft - (n.clientWidth - on.offsetWidth) / 2; }, [room, ready, adding]);

  if (!b) return <div className={`${css.room} ${boxFonts}`}>{failed ? <p className={css.none} role="alert">The box office would not open. {failed} <button type="button" className={css.quiet} onClick={() => { setFailed(''); load().catch((e: Error) => setFailed(e.message)); }}>Try again</button></p> : <p className={css.none} role="status">Raising the shutter…</p>}</div>;
  const create = async (f: Record<string, unknown>) => { const r = await act('box-event-save', f); if (r) { setAdding(false); setOpen(null); setOwn('lobby'); onRoomChange?.('lobby'); } return r; };
  const e = b.event, Page = PAGES[room], on = !e || sample ? null : room === 'office' && (b as Board).vendors.some((v) => v.id === open) ? `events.supplier:${open}` : room === 'lobby' ? `events.event:${e.id}` : null;
  return (
    <div ref={top} className={`${css.room} ${boxFonts}`} aria-busy={busy}>
      <header className={css.top}>
        {e && <nav ref={strip} aria-label="Events rooms">{ROOMS.map((r) => <button key={r.id} type="button" aria-current={room === r.id && !adding ? 'page' : undefined} onClick={() => { setAdding(false); go(r.id); }}>{r.label}</button>)}</nav>}
        {e && <div className={css.which}>
          {b.events.length > 1 && <label><span className="sr-only">Event</span><select value={e.id} onChange={(x) => { setAdding(false); go(room, `event:${x.target.value}`); }}>{b.events.map((x) => <option key={x.id} value={x.id}>{x.name}, {when(x)}</option>)}</select></label>}
          <button type="button" aria-pressed={adding} onClick={() => setAdding(!adding)}>New event</button>
        </div>}
      </header>
      {sample && <p className={css.sample}><b>This is a sample event.</b> Work it as if it were yours. Nothing here is saved.{guest ? <Link href={registerHref('/lenses/events')}>Put on your own, free</Link> : <button type="button" onClick={() => swap(false)}>Back to mine</button>}</p>}
      {on && !adding && <WorkThread on={on} within="events" stamp={String(stamp)} onChange={() => void load()} />}
      {said && <p className={css.said} data-bad={said.bad || undefined} role={said.bad ? 'alert' : 'status'}>{said.text}</p>}
      {!e || adding ? (
        <Marquee top="Now booking" name={b.events.length ? 'Your next one' : 'Your name here'} under="" lit={false}>
          <div className={css.begin}><h2>What are you putting on?</h2><EventForm b={b as Board} isNew sample={sample} busy={busy} onSave={create} />
            {!b.events.length && <p>Then design the page people reply on. <button type="button" className={css.link} onClick={() => swap(true)}>Look around a sample first</button></p>}</div></Marquee>
      ) : <Page key={`${room}${e.id}${sample}${room === 'lobby' ? open || '' : ''}`} b={b as Board} act={act} busy={busy} go={go} open={open} sample={sample} say={say} />}
    </div>
  );
}
