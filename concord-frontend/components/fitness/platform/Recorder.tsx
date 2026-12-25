'use client';

/** Recording with this phone. A browser stops getting places when the screen locks, so it keeps the screen on and says so. */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Point } from './files';
import { Card, clock, Course, far, Field, MOVES, speed, type Line, type RoomProps } from './kit';
import css from './platform.module.css';

const KEY = 'concord.fitness.recording';
interface Kept { kind: string; points: Point[]; ran: number }
const kept = (): Kept | null => { try { const k = JSON.parse(localStorage.getItem(KEY) || 'null') as Kept | null; return k && k.points.length > 1 ? k : null; } catch { return null; } };
const metres = (a: Point, b: Point) => { const r = Math.PI / 180, x = (b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r), y = (b.lat - a.lat) * r; return Math.hypot(x, y) * 6_371_000; };
const lineOf = (p: Point[]): Line => { if (p.length < 2) return null; const k = Math.cos((p[0].lat * Math.PI) / 180), xs = p.map((q) => q.lon * k), ys = p.map((q) => -q.lat), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0, size = Math.max(w, h) || 1; return p.map((_, i) => [(xs[i] - x0 + (size - w) / 2) / size, (ys[i] - y0 + (size - h) / 2) / size]); };
export default function Recorder({ b, act, go, busy, sample }: RoomProps) {
  const [was] = useState(kept), [kind, setKind] = useState(was?.kind || 'run'), [on, setOn] = useState(false), [points, setPoints] = useState<Point[]>(was?.points || []), [ran, setRan] = useState(was?.ran || 0), [why, setWhy] = useState(''), [near, setNear] = useState<number | null>(null), dist = b.settings.dist;
  // Moving time is kept apart from the clock on the wall, so a pause doesn't count.
  const from = useRef(0), before = useRef(was?.ran || 0), broke = useRef(false), km = points.reduce((n, p, i) => (i && !(p as Point & { gap?: boolean }).gap ? n + metres(points[i - 1], p) : n), 0) / 1000;
  useEffect(() => {
    if (!on) return; from.current = Date.now(); broke.current = true;
    const watch = navigator.geolocation.watchPosition((g) => { const c = g.coords; setNear(Math.round(c.accuracy)); setWhy(''); if (c.accuracy > 40) return; const p: Point & { gap?: boolean } = { lat: Math.round(c.latitude * 1e6) / 1e6, lon: Math.round(c.longitude * 1e6) / 1e6, ele: c.altitude === null ? null : Math.round(c.altitude * 10) / 10, t: g.timestamp }; if (broke.current) { p.gap = true; broke.current = false; } setPoints((l) => { const last = l.at(-1); return last && !p.gap && metres(last, p) < 3 ? l : [...l, p]; }); },
      (e) => setWhy(e.code === 1 ? 'This browser isn’t allowed to see where you are. Allow location for this site, then start again.' : 'No place yet. It works best outside with a clear sky.'), { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 });
    const t = window.setInterval(() => setRan(before.current + (Date.now() - from.current) / 1000), 500); let lock: WakeLockSentinel | null = null; const ask = () => { if (document.visibilityState === 'visible') navigator.wakeLock?.request('screen').then((l) => { lock = l; }, () => {}); }; ask(); document.addEventListener('visibilitychange', ask);
    return () => { navigator.geolocation.clearWatch(watch); window.clearInterval(t); document.removeEventListener('visibilitychange', ask); void lock?.release(); before.current += (Date.now() - from.current) / 1000; };
  }, [on]);
  const keep = useCallback(() => { try { if (points.length > 1) localStorage.setItem(KEY, JSON.stringify({ kind, points, ran: Math.round(ran) })); } catch { /* Too long to keep a copy. The recording carries on. */ } }, [kind, points, ran]), held = useRef(0);
  useEffect(() => { if (points.length - held.current >= 10 || !on) { held.current = points.length; keep(); } }, [points, on, keep]);
  const drop = () => { setOn(false); setPoints([]); setRan(0); before.current = 0; try { localStorage.removeItem(KEY); } catch { /* nothing kept */ } };
  const save = async () => { setOn(false); const r = await act('floor-activity-save', { kind, points: points.map(({ lat, lon, ele, t }) => ({ lat, lon, ele, t })), secs: Math.round(ran), start: points[0]?.t ? new Date(points[0].t).toISOString() : undefined, fileDay: b.today, recorded: true }), id = (r?.activity as { id?: string } | undefined)?.id; if (id) { drop(); go('activities', id); } };
  if (sample) return <Card title="Record now"><p className={css.note}>With your own account this phone can record a walk, a run or a ride.</p></Card>;
  if (typeof navigator !== 'undefined' && !navigator.geolocation) return <Card title="Record now"><p className={css.note}>This browser can’t tell where it is. Open a file from a watch or another app.</p></Card>;
  return (
    <section className={css.track} aria-label="Record now"><div className={css.call}><div><p>{on ? 'Recording' : points.length ? 'Paused' : 'Ready'}</p><h1>{far(km, dist)}</h1><p>{clock(ran)}{km > 0.05 && ` · ${speed({ kind, km, secs: ran }, dist)}`}</p></div>{!on && !points.length && <Field label="What"><select name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>{['run', 'ride', 'walk', 'hike', 'ski', 'row'].map((k) => <option key={k} value={k}>{MOVES[k]}</option>)}</select></Field>}</div>
      {points.length > 1 && <div className={css.ground}><Course line={lineOf(points)} label="Where you’ve been so far" /></div>}
      <div className={css.row}><button type="button" className={css.go} onClick={() => setOn(!on)}>{on ? 'Pause' : points.length ? 'Carry on' : 'Start'}</button>{!on && points.length > 1 && <><button type="button" className={css.quiet} disabled={busy} onClick={() => void save()}>Save it</button><button type="button" className={css.link} onClick={drop}>Throw it away</button></>}</div>
      {on && near !== null && <p className={css.note}>{near > 40 ? 'Still finding you. Distance starts when it’s sure.' : `Good to about ${near} m.`}</p>}{why && <p className={css.warn} role="alert">{why}</p>}{was && !on && points === was.points && <p role="status">This one was left open. Carry on or save it.</p>}
      <p className={css.note}>Keep this screen on. Browsers stop following you when the phone locks. For anything long, record on a watch and open the file here.</p>
    </section>
  );
}
