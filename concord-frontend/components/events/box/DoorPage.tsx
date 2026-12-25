'use client';

/** The door on a helper's phone. The key stays after the # and travels only in the request body. Scans made with no signal wait here and go up in order. */
import { useCallback, useEffect, useRef, useState } from 'react';
import Door, { type DoorGuest, type DoorResult, type DoorSend } from './Door';
import { boxFonts } from './fonts';
import { clock, day, many } from './kit';
import css from './box.module.css';

interface Shown { event: { name: string; venue: string | null; day: string | null; start: string | null; tz: string }; coming: number; arrived: number; guests: DoorGuest[]; last: DoorResult | null }
type Op = Parameters<DoorSend>[0] & { at: string };
const store = (k: string, v?: unknown) => { try { if (v !== undefined) localStorage.setItem(k, JSON.stringify(v)); return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };

export default function DoorPage() {
  const [key, setKey] = useState<string | null>(null), [b, setB] = useState<Shown | null>(null), [gone, setGone] = useState(''), [off, setOff] = useState(false), [wait, setWait] = useState<Op[]>([]), [trouble, setTrouble] = useState<string[]>([]), queue = useRef<Op[]>([]), going = useRef(false), tag = (key || '').slice(0, 12);
  const post = useCallback(async (k: string, op?: Op) => { const r = await fetch('/api/public-share/event-door', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: k, ...op }) }); if (r.status >= 500 || r.status === 429) throw new Error('later'); return (await r.json()) as { ok: boolean; error?: string; result?: Shown; full?: boolean }; }, []);
  const show = useCallback((k: string, s: Shown) => { setB(s); setOff(false); store(`concord-door:${k.slice(0, 12)}`, s); }, []);
  const save = useCallback((k: string, list: Op[]) => { queue.current = list; setWait(list); store(`concord-door-wait:${k.slice(0, 12)}`, list); }, []);
  /** Sends what is waiting, oldest first, then reads the list again. */
  const catchUp = useCallback(async (k: string) => {
    if (going.current) return; going.current = true;
    try {
      while (queue.current.length) { const op = queue.current[0], r = await post(k, op); if (!r.ok) setTrouble((t) => [...t, r.error || 'One scan was refused.']); save(k, queue.current.slice(1)); }
      const r = await post(k); if (r.ok && r.result) show(k, r.result); else setGone(r.error || 'This door link doesn’t work.');
    } catch { setOff(true); } finally { going.current = false; }
  }, [post, save, show]);
  useEffect(() => { const k = window.location.hash.slice(1); setKey(k); if (!k) { setGone('This door link is missing its key. Ask the host to send it again.'); return; } const t = k.slice(0, 12); setB(store(`concord-door:${t}`)); save(k, store(`concord-door-wait:${t}`) || []); void catchUp(k);
    const beat = setInterval(() => { if (document.visibilityState === 'visible') void catchUp(k); }, 8000), back = () => void catchUp(k); window.addEventListener('online', back); return () => { clearInterval(beat); window.removeEventListener('online', back); }; }, [catchUp, save]);
  const send: DoorSend = async (op) => {
    const k = key!, full: Op = { ...op, at: new Date().toISOString() };
    if (!queue.current.length) try { const r = await post(k, full); if (r.result) { show(k, r.result); return { ok: true, ...r.result.last }; } return { ok: false, error: r.error || 'That did not save.', full: r.full }; } catch { setOff(true); }
    // No signal: the phone's own copy of the list decides, and the scan waits its turn.
    const code = op.code?.toUpperCase().replace(/^.*[/=]/, '').replace(/[-\s]/g, ''), g = b?.guests.find((x) => (op.id ? x.id === op.id : x.code.replace('-', '') === code)), left = g ? g.size - g.arrived : 0;
    if (op.do === 'in' && !g) return { ok: false, error: 'No ticket has that code on this phone’s list.' }; if (op.do === 'in' && !left) return { ok: false, error: `${g!.name} is already in.` };
    const n = op.do === 'in' ? op.people || left : op.do === 'walk' ? op.size || 1 : -(g?.arrived || 0), next = { ...b!, arrived: b!.arrived + n, guests: b!.guests.map((x) => (x.id === g?.id ? { ...x, arrived: x.arrived + n, at: full.at } : x)) };
    save(k, [...queue.current, full]); setB(next); store(`concord-door:${tag}`, next); return { ok: true, later: true, name: g?.name || op.name || 'Walk-in', n: Math.abs(n), note: 'Kept on this phone' };
  };
  if (gone || !b) return <main className={`${css.room} ${boxFonts}`}><p className={css.none} role={gone ? 'alert' : 'status'}>{gone || (off ? 'No signal yet. This page needs to load once before it can work without it.' : 'Opening the door…')}</p></main>;
  return (
    <main className={`${css.room} ${css.alone} ${boxFonts}`}>
      <header className={css.doorhead}><h1>{b.event.name}</h1><p>{[b.event.day && day(b.event.day), b.event.start && clock(b.event.start), b.event.venue].filter(Boolean).join(', ')}</p></header>
      {(off || wait.length > 0) && <p className={css.said} role="status">No signal. {wait.length ? `${many(wait.length, 'scan')} kept on this phone. They go up by themselves when it’s back.` : 'You can keep scanning: it all goes up when it’s back.'}</p>}
      {trouble.length > 0 && <p className={css.said} data-bad role="alert">After the signal came back: {trouble.slice(-3).join(' ')} <button type="button" className={css.link} onClick={() => setTrouble([])}>OK</button></p>}
      <Door guests={b.guests} coming={b.coming} arrived={b.arrived} tz={b.event.tz} send={send} />
    </main>
  );
}
