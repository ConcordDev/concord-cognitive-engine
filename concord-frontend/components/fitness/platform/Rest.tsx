'use client';

/** One rest clock. It counts to a moment, so it's still right after the screen has been off. */
import { useEffect, useRef, useState } from 'react';
import { clock } from './say';
import css from './platform.module.css';

export interface Resting { ends: number; total: number; left: number | null }
const SOUND = 'concord.fitness.sound';
/** Two short notes. Browsers allow sound only after a tap, and logging the set was one. */
function chime() {
  try { const c = new AudioContext(); [660, 880].forEach((f, i) => { const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + i * 0.18; o.frequency.value = f; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3); o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.32); }); setTimeout(() => void c.close(), 1200); } catch { /* No sound here. The clock still shows it. */ }
}
export default function Rest({ rest, set, small, next }: { rest: Resting; set: (r: Resting | null) => void; small?: boolean; next?: string | null }) {
  const [now, setNow] = useState(() => Date.now()), rung = useRef(0), [sound, setSound] = useState(() => { try { return localStorage.getItem(SOUND) !== 'off'; } catch { return true; } }), left = rest.left ?? Math.max(0, Math.ceil((rest.ends - now) / 1000)), over = rest.left === null && left === 0;
  useEffect(() => { if (rest.left !== null || over) return; const t = window.setInterval(() => setNow(Date.now()), 250); return () => window.clearInterval(t); }, [rest, over]);
  useEffect(() => { if (over && rung.current !== rest.ends) { rung.current = rest.ends; if (Date.now() - rest.ends < 4000) { navigator.vibrate?.([200, 80, 200]); if (sound) chime(); } } }, [over, rest.ends, sound]);
  if (small) return <span className={css.restsmall}>{over ? 'Rest is over' : `Rest ${clock(left)}`}</span>;
  const add = (s: number) => { const l = Math.max(0, left + s); setNow(Date.now()); set({ ends: Date.now() + l * 1000, total: Math.max(rest.total, l), left: rest.left === null ? null : l }); };
  return (
    <div className={css.rest} data-over={over || undefined}>
      <div className={css.ring} style={{ background: `conic-gradient(var(--turq) ${over ? 360 : (left / Math.max(1, rest.total)) * 360}deg, #3b4144 0)` }}><span>{over ? 'Go' : clock(left)}</span></div>
      <p role={over ? 'status' : undefined}><b>{over ? 'Rest is over' : rest.left !== null ? 'Paused' : 'Rest'}</b>{next && <span>Next: {next}</span>}</p>
      <div className={css.row}>
        {!over && <><button type="button" className={css.quiet} onClick={() => add(-30)}>−30 s</button><button type="button" className={css.quiet} onClick={() => { setNow(Date.now()); set(rest.left === null ? { ...rest, left } : { ...rest, ends: Date.now() + rest.left * 1000, left: null }); }}>{rest.left === null ? 'Pause' : 'Carry on'}</button></>}
        <button type="button" className={css.quiet} onClick={() => add(30)}>+30 s</button>
        <button type="button" className={css.quiet} onClick={() => set(null)}>{over ? 'Clear' : 'Skip rest'}</button>
        <button type="button" className={css.link} aria-pressed={sound} onClick={() => { const v = !sound; setSound(v); try { localStorage.setItem(SOUND, v ? 'on' : 'off'); } catch { /* kept for this visit */ } }}>Sound {sound ? 'on' : 'off'}</button>
      </div>
    </div>
  );
}
