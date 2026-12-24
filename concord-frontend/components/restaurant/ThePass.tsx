'use client';

/**
 * The Pass: the shelf between the kitchen and the dining room at seven o'clock.
 * Everything that needs someone is a ticket on the rail, and a ticket reaches the
 * spike only when the server has recorded the work. Records only: no payments, and
 * suppliers and guests are never contacted. The old restaurant directory, tips and
 * check-ins in components/food must not be mounted here.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useGuest } from '@/lib/guest';
import { WorkThread } from '@/components/threads/WorkThread';
import { registerHref } from '@/lib/signup-destination';
import FloorRoom from './pass/FloorRoom';
import MenuRoom from './pass/MenuRoom';
import OrderingRoom from './pass/OrderingRoom';
import PageRoom from './pass/PageRoom';
import PassRoom from './pass/PassRoom';
import PrepRoom from './pass/PrepRoom';
import ScheduleRoom from './pass/ScheduleRoom';
import { passFonts } from './pass/fonts';
import { day, moneyIn, plusDays, run, today, type Act, type Board, type Room, type Saved } from './pass/kit';
import css from './pass/pass.module.css';

export type { Room } from './pass/kit';
export const ROOMS: { id: Room; label: string }[] = [
  { id: 'pass', label: 'The Pass' }, { id: 'floor', label: 'Floor' }, { id: 'menu', label: 'Menu & Costs' }, { id: 'ordering', label: 'Ordering' }, { id: 'prep', label: 'Prep' }, { id: 'schedule', label: 'Schedule' }, { id: 'page', label: 'Your Page' },
];
const PAGES = { pass: PassRoom, floor: FloorRoom, menu: MenuRoom, ordering: OrderingRoom, prep: PrepRoom, schedule: ScheduleRoom, page: PageRoom };

export default function ThePass({ room: asked, start = null, onRoomChange }: { room?: Room; start?: string | null; onRoomChange?: (r: Room) => void }) {
  const [own, setOwn] = useState<Room>('pass'); const room = asked ?? own;
  const [b, setB] = useState<Board | null>(null); const [date, setDate] = useState(today);
  const [failed, setFailed] = useState<string | null>(null); const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false); const [open, setOpen] = useState<string | null>(start);
  // A signed-out visitor, or anyone who asks, works a made-up restaurant. The server replays their steps on it and saves nothing.
  const guest = useGuest(); const [look, setLook] = useState(false); const sample = guest || look; const steps = useRef<{ action: string; input: Record<string, unknown> }[]>([]);
  const turn = useRef(0); const working = useRef(false);

  const load = useCallback(async () => {
    const mine = ++turn.current;
    const next = sample ? (await run<{ board: Board }>('pass-sample', { date, steps: steps.current })).board : await run<Board>('pass-board', { date });
    if (mine === turn.current) { setB(next); setFailed(null); }
  }, [date, sample]);
  useEffect(() => { load().catch((e: Error) => setFailed(e.message)); }, [load]);

  const act: Act = useCallback(async (action, input, text) => {
    if (working.current) return null;
    working.current = true; setBusy(true); setSaid(null);
    let r: Saved | null = null;
    try { let got: Saved;
      if (sample) {
        const next = [...steps.current, { action, input: input || {} }]; const s = await run<{ board: Board; result: Saved }>('pass-sample', { date, steps: next });
        steps.current = next; turn.current++; setB(s.board); got = s.result; r = got;
      } else { got = await run(action, input); r = got; await load(); }
      const at = input?.bookingId ?? input?.poId; if (typeof at === 'string') setOpen(at);
      const note = (text || got.note || '').trim(); if (note) setSaid({ text: note }); return got; }
    catch (e) { setSaid({ text: r ? 'Saved, but the board would not refresh. Reload to see it.' : (e as Error).message, bad: true }); return r; }
    finally { working.current = false; setBusy(false); }
  }, [load, sample, date]);
  const swap = (on: boolean) => { steps.current = []; setSaid(null); setOpen(null); setB(null); setLook(on); };
  const go = useCallback((r: Room, at?: string) => { setOpen(at || null); setSaid(null); setOwn(r); onRoomChange?.(r); }, [onRoomChange]);
  const money = useMemo(() => moneyIn(b?.settings.currency || null), [b?.settings.currency]);

  if (!b) return <div className={`${css.kitchen} ${passFonts}`}>{failed ? <p className={css.none} role="alert">The pass would not open. {failed} <button type="button" className={css.quiet} onClick={() => { setFailed(null); load().catch((e: Error) => setFailed(e.message)); }}>Try again</button></p> : <p className={css.none} role="status">Turning the lights on…</p>}</div>;
  const Page = PAGES[room]; const t = b.tonight; const kind = ({ floor: 'booking', ordering: 'order', menu: 'dish' } as Partial<Record<Room, string>>)[room]; const on = kind && open ? `restaurant.${kind}:${open}` : null;
  return (
    <div className={`${css.kitchen} ${passFonts}`} aria-busy={busy}>
      <header className={css.shelfTop}>
        <nav aria-label="Restaurant rooms">{ROOMS.map((r) => <button key={r.id} type="button" aria-current={room === r.id ? 'page' : undefined} onClick={() => go(r.id)}>{r.label}</button>)}</nav>
        <div className={css.service}>
          <div className={css.dates}><button type="button" aria-label="Day before" onClick={() => setDate(plusDays(date, -1))}>‹</button><label><span className="sr-only">Service date</span><input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /><b aria-hidden>{date === today() ? 'Tonight' : day(date)}</b></label><button type="button" aria-label="Day after" onClick={() => setDate(plusDays(date, 1))}>›</button></div>
          <dl><div><dt>Covers</dt><dd>{t.covers}</dd></div>{t.requestedCovers > 0 && <div><dt>Asked for</dt><dd>{t.requestedCovers}</dd></div>}<div><dt>Free tables</dt><dd>{t.tablesFree}<small> of {t.tablesTotal}</small></dd></div></dl>
        </div>
      </header>
      {sample && <p className={css.sample}><b>This is a sample restaurant.</b> Work it as if it were yours. Nothing here is saved.{guest ? <Link href={registerHref('/lenses/restaurant')}>Open your own, free</Link> : <button type="button" onClick={() => swap(false)}>Back to mine</button>}</p>}
      {on && !sample && <WorkThread on={on} within="restaurant" stamp={b.audit[0]?.id || ''} onChange={() => void load()} />}
      {said && <p className={css.said} data-bad={said.bad || undefined} role={said.bad ? 'alert' : 'status'}>{said.text}</p>}
      <Page key={`${room}${sample}`} b={b} act={act} busy={busy} money={money} go={go} open={open} pick={setOpen} setDate={setDate} trySample={sample ? undefined : () => swap(true)} />
    </div>
  );
}
