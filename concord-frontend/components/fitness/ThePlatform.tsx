'use client';

/**
 * The Platform. Lifting, runs and rides, a plan that bends, body weight without a diet,
 * a coach who sees only what they're shown, and a club that counts totals. The three
 * lights come on white only when the server has the set. Its records are the fitness
 * domain's floor-* actions (server/lib/fitness).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useGuest } from '@/lib/guest';
import { registerHref } from '@/lib/signup-destination';
import { WorkThread } from '@/components/threads/WorkThread';
import ActivitiesRoom from './platform/ActivitiesRoom';
import BodyRoom from './platform/BodyRoom';
import ClubRoom from './platform/ClubRoom';
import CoachRoom from './platform/CoachRoom';
import type { Call } from './platform/Lamps';
import LiftRoom from './platform/LiftRoom';
import PlanRoom from './platform/PlanRoom';
import Rest, { type Resting } from './platform/Rest';
import SetUp, { FirstChoice } from './platform/SetUp';
import TodayRoom from './platform/TodayRoom';
import { platformFonts } from './platform/fonts';
import { after, apply, keepHeld, readHeld, WAITS, type Held, type Step } from './platform/held';
import { Refused, run, type Act, type Board, type Look, type Room, type Saved } from './platform/kit';
import css from './platform/platform.module.css';

export type { Room } from './platform/kit';
export const ROOMS: { id: Room; label: string }[] = [{ id: 'today', label: 'Today' }, { id: 'lift', label: 'Lift' }, { id: 'activities', label: 'Activities' }, { id: 'plan', label: 'Plan' }, { id: 'body', label: 'Body' }, { id: 'coach', label: 'Coach' }, { id: 'club', label: 'Club' }];
const DARK: Call = { at: 'off', n: 0 };

export default function ThePlatform({ room: asked, open: first = null, take = null, onRoomChange }: { room?: Room; open?: string | null; take?: string | null; onRoomChange?: (r: Room) => void }) {
  const [own, setOwn] = useState<Room>('today'), room = asked ?? own, [board, setBoard] = useState<Board | null>(null), [open, setOpen] = useState<string | null>(first), [setting, setSetting] = useState(false);
  const [failed, setFailed] = useState(''), [said, setSaid] = useState<{ text: string; bad?: boolean; more?: string[] } | null>(null), [busy, setBusy] = useState(false), [stamp, setStamp] = useState(0), [rest, setRest] = useState<Resting | null>(null), [call, setCall] = useState<Call>(DARK), [held, setHeld] = useState<Held | null>(null);
  // A signed-out visitor, or anyone who asks, works a made-up lifter's log. The server replays their steps on it and saves nothing.
  const guest = useGuest(), [look, setLook] = useState(false), sample = guest || look, steps = useRef<Step[]>([]), turn = useRef(0), line = useRef<Promise<unknown>>(Promise.resolve()), top = useRef<HTMLDivElement>(null), mode = useRef(sample);
  useEffect(() => { mode.current = sample; }, [sample]);
  // How far back the lists have been opened, and an old record asked for by its id.
  const want = useRef<{ sessions?: number; activities?: number; id?: string }>({});
  const kept = useRef<Held | null>(null), sending = useRef(false), latest = useRef<Board | null>(null), lit = useRef(0);
  const light = useCallback((at: Call['at'], text?: string, more?: string) => setCall({ at, text, more, n: ++lit.current }), []);

  /** Puts a fresh board up, with whatever hasn't been sent yet done again on top of it. */
  const show = useCallback((next: Board) => {
    latest.current = next; setBoard(next); setFailed(''); const h = kept.current;
    if (h?.me === next.me && h.steps.length) { const live = h.steps.reduce((l, s) => apply(next, l, s), next.live); kept.current = { ...h, live }; setHeld(kept.current); } else { kept.current = null; setHeld(null); }
  }, []);
  const load = useCallback(async () => {
    const mine = ++turn.current, next = sample ? (await run<{ board: Board }>('floor-sample', { steps: steps.current })).board : await run<Board>('floor-board', { show: want.current });
    if (mine === turn.current) { if (!sample && !latest.current) kept.current = readHeld(next.me); show(next); }
    return next;
  }, [sample, show]);

  /** Sends what's waiting, oldest first. A step leaves the list only when the server has answered it. */
  const send = useCallback(async () => {
    if (sending.current || mode.current) return; sending.current = true; let answered = false;
    const next = () => { const h = kept.current; if (!h) return; const left = { ...h, steps: h.steps.slice(1) }; kept.current = left; keepHeld(left); answered = true; };
    try {
      while (kept.current?.steps.length) {
        const s = kept.current.steps[0];
        try {
          const got = await run(s.action, s.input); next(); const words = [got.record?.text, ...(got.records || []).map((r) => r.text)].filter((x): x is string => !!x);
          if (s.action === 'floor-set-save') light('white', got.record ? 'A best' : 'Saved', got.record?.text);
          else if (s.action === 'floor-finish') { setCall(DARK); setRest(null); setSaid({ text: got.note || 'Finished.', more: words }); const id = (got.session as { id?: string } | undefined)?.id; if (id) setOpen(id); }
          else if (s.action !== 'floor-start' && s.action !== 'floor-lift-add') setSaid(got.note ? { text: got.note } : null);
        } catch (e) {
          if (e instanceof Refused && e.unsent) { light('here'); return; }
          const why = (e as Error).message; next(); if (s.action === 'floor-start' && kept.current) { kept.current = { ...kept.current, steps: [] }; keepHeld(kept.current); }
          if (s.action === 'floor-set-save') light('red', 'Not saved', why); else setSaid({ text: why, bad: true });
        }
      }
    } finally { sending.current = false; }
    if (answered) { setStamp((n) => n + 1); await load().catch(() => {}); }
  }, [light, load]);

  useEffect(() => { load().then(() => send()).catch((e: Error) => setFailed(e.message)); }, [load, send]);
  useEffect(() => {
    if (sample) return; const again = () => { if (document.visibilityState !== 'visible') return; if (kept.current?.steps.length) void send(); else void load().catch(() => {}); };
    document.addEventListener('visibilitychange', again); window.addEventListener('online', again); return () => { document.removeEventListener('visibilitychange', again); window.removeEventListener('online', again); };
  }, [load, sample, send]);
  const behind = held?.steps.length || 0; useEffect(() => { if (!behind || call.at !== 'here') return; const t = window.setTimeout(() => void send(), 15_000); return () => window.clearTimeout(t); }, [behind, call, send]);
  // The screen stays on while a session is open, where the phone allows it.
  const b = useMemo(() => (board && held ? { ...board, live: held.live } : board), [board, held]), training = !!b?.live && room === 'lift' && !sample;
  useEffect(() => {
    if (!training || !navigator.wakeLock) return; let lock: WakeLockSentinel | null = null, on = true; const ask = () => { if (document.visibilityState === 'visible') navigator.wakeLock.request('screen').then((l) => { if (on) lock = l; else void l.release(); }, () => {}); };
    ask(); document.addEventListener('visibilitychange', ask); return () => { on = false; document.removeEventListener('visibilitychange', ask); void lock?.release(); };
  }, [training]);

  const act: Act = useCallback((action, given = {}, text) => {
    const { onRefuse, ...input } = given as Record<string, unknown> & { onRefuse?: (m: string) => void };
    const work = async () => {
      if (mode.current !== sample) return null; setBusy(true); setSaid(null); let got: Saved | null = null;
      try {
        if (sample) { const next = [...steps.current, { action, input }], s = await run<{ board: Board; result: Saved }>('floor-sample', { steps: next }); steps.current = next; turn.current++; got = s.result; show(s.board); } else { got = await run(action, input); await load(); }
        const note = (text ?? got?.note ?? '').trim(), more = (got?.records || []).map((r) => r.text); if (note) setSaid({ text: note, more }); setStamp((n) => n + 1); return got;
      } catch (e) { const m = (e as Error).message; if (!got && onRefuse) onRefuse(m); else setSaid({ text: got ? 'Saved, but the page would not refresh. Reload to see it.' : m, bad: true }); return got; }
      finally { setBusy(false); }
    };
    // One at a time and in order, so a quick second change is never dropped.
    const mine = line.current.then(work, work); line.current = mine; return mine;
  }, [load, sample, show]);
  const peek: Look = useCallback(async <T,>(action: string, input: Record<string, unknown> = {}) => (sample ? (await run<{ result: T }>('floor-sample', { steps: [...steps.current, { action, input }] })).result : run<T>(action, input)), [sample]);

  /** Anything done mid-session: shown now, kept here, sent when it can be. */
  const log = useCallback(async (action: string, input: Record<string, unknown>) => {
    const at = latest.current; if (!at || !WAITS.has(action)) return; const step: Step = { action, input: { ...input, ...(action === 'floor-start' || action === 'floor-set-save' || action === 'floor-finish' ? { at: new Date().toISOString() } : {}) } }; setSaid(null);
    if (action === 'floor-set-save') {
      light('sent'); const live = apply(at, kept.current ? kept.current.live : at.live, step), l = live?.lifts.find((x) => x.id === input.liftId);
      if (live && l && input.fresh && input.kind !== 'warmup') { const secs = l.rest ?? at.settings.rest; setRest(after(live, l.id).rest && secs ? { ends: Date.now() + secs * 1000, total: secs, left: null } : null); }
    }
    if (sample) { let why = ''; const got = await act(action, { ...step.input, onRefuse: (m: string) => { why = m; } }, action === 'floor-finish' ? undefined : ''); if (action === 'floor-set-save') light(got ? 'white' : 'red', got?.record ? 'A best' : undefined, got ? got.record?.text : why); else if (why) setSaid({ text: why, bad: true }); if (action === 'floor-finish' && got) { setCall(DARK); setRest(null); setOpen((got.session as { id: string }).id); } return; }
    const h = kept.current, live = apply(at, h ? h.live : at.live, step); kept.current = { me: at.me, steps: [...(h?.steps || []), step], live }; setHeld(kept.current); if (action === 'floor-start') { setCall(DARK); setRest(null); }
    if (!keepHeld(kept.current)) setSaid({ text: 'This browser won’t keep sets while there’s no signal. Leave this page open until the lights come on.', bad: true });
    void send();
  }, [act, light, sample, send]);

  /** Opens a room, sometimes at one record. */
  const go = useCallback((r: Room, at?: string | null) => { setOpen(at || null); setSaid(null); setSetting(false); setOwn(r); onRoomChange?.(r); top.current?.scrollIntoView?.({ block: 'start' }); }, [onRoomChange]);
  const older = useCallback((what: 'sessions' | 'activities', n: number) => { want.current = { ...want.current, [what]: n }; void load().catch((e: Error) => setSaid({ text: e.message, bad: true })); }, [load]);
  useEffect(() => { if (!b || sample || !open || !/\d/.test(open) || open.startsWith('ex:') || want.current.id === open || b.sessions.some((x) => x.id === open) || b.activities.some((x) => x.id === open)) return; want.current = { ...want.current, id: open }; void load().catch(() => {}); }, [b, load, open, sample]);
  // A shared workout, opened from its page: a copy for someone with an account, or one to try in the sample.
  const taken = useRef(false), here = !!b && mode.current === sample;
  useEffect(() => {
    if (!take || !here || taken.current) return; taken.current = true;
    void (async () => {
      let input: Record<string, unknown> = { slug: take };
      if (sample) { const r = await fetch(`/api/public-share/workout/${encodeURIComponent(take)}`).then((x) => (x.ok ? x.json() : null), () => null), w = r?.result?.workout; if (!w) { setSaid({ text: 'That workout isn’t shared any more. Here’s the sample instead.', bad: true }); return; } input = { name: w.name, about: w.about, lifts: w.lifts }; const now = latest.current?.live; if (now) await act('floor-session-delete', { sessionId: now.id }, ''); }
      const got = await act(sample ? 'floor-routine-save' : 'floor-routine-take', input, sample ? 'Here it is, in a sample log. Press Start to try it.' : undefined), id = (got?.routine as { id?: string } | undefined)?.id; if (id) { setOpen(null); setOwn('lift'); onRoomChange?.('lift'); }
    })();
  }, [act, here, onRoomChange, sample, take]);
  const swap = (on: boolean) => { want.current = {}; steps.current = []; mode.current = on; latest.current = null; kept.current = null; setHeld(null); setRest(null); setCall(DARK); setBoard(null); setLook(on); go('today'); };
  const say = useCallback((text: string, bad?: boolean) => setSaid(text ? { text, bad } : null), []);
  // On a phone the strip of rooms is wider than the screen, so the open one is brought into it.
  const strip = useRef<HTMLElement>(null), ready = !!b; useEffect(() => { const n = strip.current, on = n?.querySelector<HTMLElement>('[aria-current]'); if (n && on) n.scrollLeft = on.offsetLeft - n.offsetLeft - (n.clientWidth - on.offsetWidth) / 2; }, [room, ready]);

  if (!b) return <div className={`${css.room} ${platformFonts}`}>{failed ? <p className={css.none} role="alert">The gym would not open. {failed} <button type="button" className={css.quiet} onClick={() => { setFailed(''); load().then(() => send()).catch((e: Error) => setFailed(e.message)); }}>Try again</button></p> : <p className={css.none} role="status">Chalking up…</p>}</div>;
  const props = { b, act, look: peek, busy, go, open, sample, say, older }, on = sample || !open ? null : b.sessions.some((x) => x.id === open) ? `fitness.session:${open}` : b.routines.some((x) => x.id === open) ? `fitness.workout:${open}` : b.activities.some((x) => x.id === open) ? `fitness.activity:${open}` : b.plan.days.some((x) => x.id === open) ? `fitness.day:${open}` : null;
  return (
    <div ref={top} className={`${css.room} ${platformFonts}`} aria-busy={busy}>
      <header className={css.top}>
        <nav ref={strip} aria-label="Fitness rooms">{ROOMS.map((r) => <button key={r.id} type="button" aria-current={room === r.id && !setting ? 'page' : undefined} onClick={() => go(r.id)}>{r.label}</button>)}</nav>
        <div className={css.row}>{b.live && room !== 'lift' && <button type="button" className={css.livepill} onClick={() => go('lift')}>{b.live.name}{rest && <Rest rest={rest} set={setRest} small />}</button>}<button type="button" className={css.units} aria-label="Units and plates" aria-pressed={setting} onClick={() => setSetting(!setting)}>Units<span> and plates</span></button></div>
      </header>
      {sample && <p className={css.sample}><b>This is a sample.</b> Train in it as if it were yours. Nothing here is saved.{guest ? <Link href={registerHref('/lenses/fitness')}>Start your own, free</Link> : <button type="button" onClick={() => swap(false)}>Back to mine</button>}</p>}
      {on && <WorkThread on={on} within="fitness" stamp={String(stamp)} onChange={() => void load()} />}
      {said && <div className={css.said} data-bad={said.bad || undefined} role={said.bad ? 'alert' : 'status'}>{said.text}{said.more?.map((m) => <b key={m}>{m}</b>)}</div>}
      {behind > 0 && call.at === 'here' && room !== 'lift' && <p className={css.said} role="status">{behind} {behind === 1 ? 'change is' : 'changes are'} waiting on this device. They go up when the signal is back. <button type="button" className={css.link} onClick={() => void send()}>Try now</button></p>}
      {setting ? <SetUp {...props} onSample={sample ? undefined : () => swap(true)} onDone={() => setSetting(false)} /> : !b.settings.set ? <FirstChoice {...props} onSample={() => swap(true)} />
        : room === 'today' ? <TodayRoom {...props} log={log} /> : room === 'lift' ? <LiftRoom {...props} log={log} call={call} held={held} rest={rest} setRest={setRest} />
          : room === 'activities' ? <ActivitiesRoom key={open || ''} {...props} /> : room === 'plan' ? <PlanRoom key={open || ''} {...props} log={log} /> : room === 'body' ? <BodyRoom {...props} /> : room === 'coach' ? <CoachRoom {...props} /> : <ClubRoom {...props} />}
    </div>
  );
}
