'use client';
/** Every place side by side. Opening the room reads them all, a few at a time. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { showDay, ago, kitOf, nameOf, pointOf, showFlow, showKm, showTemp, showWind, type Now } from './data';
import { readNow, type Earth } from './useEarth';
import { NowHere, UnitSwitch } from './Rail';
import css from './flag.module.css';

const MOST = 20;
export function WatchRoom({ earth, map }: { earth: Earth; map: ReactNode }) {
  const [rows, setRows] = useState<Record<string, Now | 'bad' | undefined>>({}), [busy, setBusy] = useState(false);
  const turn = useRef(0);
  const placed = earth.places.filter((p) => pointOf(p)).slice(0, MOST);
  const key = placed.map((p) => { const at = pointOf(p)!; return `${p.id}@${at.lat},${at.lon}`; }).join(' ');
  const load = useCallback(async () => {
    const mine = ++turn.current, jobs = key ? key.split(' ') : [];
    setBusy(true);
    await Promise.all([0, 1, 2].map(async () => { for (let j = jobs.shift(); j; j = jobs.shift()) {
      const [id, at] = j.split('@'), [latitude, longitude] = at.split(',').map(Number);
      const live = () => mine === turn.current;
      await readNow({ latitude, longitude }, live, (r) => setRows((x) => ({ ...x, [id]: r }))).catch(() => { if (live()) setRows((x) => ({ ...x, [id]: x[id] ?? 'bad' })); });
      if (!live()) return;
    } }));
    if (mine === turn.current) setBusy(false);
  }, [key]);
  useEffect(() => { void load(); return () => { turn.current++; }; }, [load]);
  if (!earth.places.length) return <div className={`${css.room} ${css.fill}`}><p className={css.none}>Save a place and its readings show here beside your others.</p>{map}</div>;
  return (
    <div className={`${css.room} ${css.fill}`}>
      <div className={css.roomTop}><h2>Every place now</h2><div className={css.row}><UnitSwitch earth={earth} /><button type="button" className={css.quiet} disabled={busy} onClick={() => { void load(); void earth.refresh(); }}>{busy ? 'Reading' : 'Read again'}</button></div></div>
      <div className={css.tableWrap}><table className={css.table}><thead><tr><th>Place</th><th>Weather</th><th>Wind</th><th>Air</th><th>Nearest river</th><th>Earthquakes, 7 days</th><th>Last visit</th></tr></thead><tbody>
        {earth.places.map((p) => { const r = rows[p.id], c = r && r !== 'bad' ? r.cards : null, last = earth.visits.find((v) => v.data.placeId === p.id), dash = !pointOf(p) ? 'Not on the map' : r === 'bad' ? 'No answer' : !c ? (busy ? 'Reading' : '') : null;
          return <tr key={p.id} data-chosen={p.id === earth.chosen?.id || undefined}><th scope="row"><button type="button" className={css.placeName} style={{ '--band': kitOf(p.data.kit).band } as React.CSSProperties} onClick={() => earth.choose(p.id)}><i />{nameOf(p)}</button></th>
            {dash !== null ? <td colSpan={5} className={css.muted}>{dash}</td> : <>
              <td data-label="Weather">{c!.weather.ok ? <><b>{showTemp(c!.weather.temperatureC, earth.units)}</b> {c!.weather.sky}</> : 'No answer'}</td>
              <td data-label="Wind">{c!.weather.ok && c!.weather.windKmh !== null ? showWind(c!.weather.windKmh, earth.units) : 'No answer'}</td>
              <td data-label="Air">{c!.air.ok ? <><b>{c!.air.aqi}</b> {c!.air.category}</> : 'No answer'}</td>
              <td data-label="Nearest river">{c!.river.ok ? <><b>{c!.river.gauges[0].flowCfs !== undefined ? showFlow(c!.river.gauges[0].flowCfs, earth.units) : `${c!.river.gauges[0].heightFt} ft`}</b> {showKm(c!.river.gauges[0].km, earth.units)} away</> : c!.river.reason === 'none_near' ? 'None near' : c!.river.reason === 'still_reading' ? 'Reading' : 'No answer'}</td>
              <td data-label="Earthquakes">{c!.quakes.ok ? c!.quakes.events.length ? <><b>{c!.quakes.events.length}</b> latest {ago(c!.quakes.events[0].at)}</> : 'None' : 'No answer'}</td></>}
            <td data-label="Last visit">{last ? showDay(last.data.date) : 'Never'}</td></tr>; })}
      </tbody></table></div>
      {earth.places.filter((p) => pointOf(p)).length > MOST && <p className={css.hint}>Live readings cover your first {MOST} places on the map.</p>}
      {earth.chosen && <><h2 className={css.placeName}>{nameOf(earth.chosen)}</h2><div className={css.board}><NowHere earth={earth} /></div></>}
      {map}
    </div>
  );
}
