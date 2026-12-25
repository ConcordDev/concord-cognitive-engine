'use client';

/** Working sets for each muscle in the last seven days, on a figure and in words. */
import { useEffect, useState } from 'react';
import type { Board } from './say';
import css from './platform.module.css';

interface Side { box: string; parts: [string | null, string][] }
interface Body { front: Side; back: Side }
const got: Record<string, Promise<Body>> = {};
/** The figure draws fewer shapes than the list has names. */
const DRAWN: Record<string, string> = { 'middle back': 'lats', abductors: 'glutes' };
export default function Figure({ b, onFigure }: { b: Board; onFigure: (f: 'm' | 'f') => void }) {
  const f = b.settings.figure, [body, setBody] = useState<Body | null>(null), sets = b.muscles.sets, by: Record<string, number> = {}; for (const [m, n] of Object.entries(sets)) { const k = DRAWN[m] || m; by[k] = Math.max(by[k] || 0, n); }
  useEffect(() => { let on = true; (got[f] ||= fetch(`/fitness/figure-${f}.json`).then((r) => { if (!r.ok) throw new Error(); return r.json() as Promise<Body>; })).then((x) => { if (on) setBody(x); }, () => { delete got[f]; }); return () => { on = false; }; }, [f]);
  const rows = Object.entries(sets).sort((x, y) => y[1] - x[1]), step = (n: number) => (n >= 10 ? 3 : n >= 5 ? 2 : n > 0 ? 1 : 0);
  return (
    <div className={css.figure}>
      {body && <div aria-hidden="true">{[body.front, body.back].map((s) => <svg key={s.box} viewBox={s.box}>{s.parts.map(([m, d], i) => <path key={i} d={d} data-step={m ? step(by[m] || 0) : undefined} />)}</svg>)}</div>}
      {rows.length ? <ul>{rows.slice(0, 9).map(([m, n]) => <li key={m} data-step={step(n)}><span>{m[0].toUpperCase() + m.slice(1)}</span><b>{n}</b></li>)}</ul> : <p className={css.note}>No sets in the last seven days. They show here by muscle as you log them.</p>}
      <p className={css.note}>{rows.length > 0 && 'Working sets in the last 7 days. A muscle that helps counts half. '}{b.muscles.unplaced > 0 && `${b.muscles.unplaced} sets of your own exercises aren’t placed. `}<button type="button" className={css.link} onClick={() => onFigure(f === 'm' ? 'f' : 'm')}>Other figure</button></p>
    </div>
  );
}
