'use client';
/** What is happening at the chosen place: one card per source, each with when and where from. */
import { useEffect, useState, type ReactNode } from 'react';
import { ago, compass, showFlow, showHeight, showKm, showTemp, showWind, type Now, type Units } from './data';
import type { Earth } from './useEarth';
import css from './flag.module.css';

const NONE = { weather: 'No weather here.', air: 'No air reading here.', river: 'No river gauge within about 39 km. USGS gauges cover the United States.', quakes: 'No earthquake list here.', tide: 'No tide station within 80 km. NOAA stations cover the United States.' };
const WHY: Record<string, string> = { unreachable: 'The source did not answer. Refresh to try again.', still_reading: 'Still reading. This source can take half a minute.', over_limit: 'This source has given out all its free readings for now. Try again later.' };
const clock = (iso: string | null, zone?: string | null) => { if (!iso) return null; try { return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', ...(zone ? { timeZone: zone } : {}) }); } catch { return null; } };

function Card({ title, from, children }: { title: string; from?: { source: string; sourceUrl: string; when: string | null; modelled?: boolean }; children: ReactNode }) {
  return (
    <section className={css.card}>
      <h3>{title}</h3>
      {children}
      {from && <p className={css.from}>{from.when && `${from.when} · `}{from.modelled && 'Modelled · '}<a href={from.sourceUrl} target="_blank" rel="noreferrer">{from.source}</a></p>}
    </section>
  );
}

export function Cards({ now, units, only }: { now: Now; units: Units; only?: (keyof Now['cards'])[] }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 60000); return () => clearInterval(t); }, []); // ages of readings only
  const c = now.cards;
  const off = (k: keyof typeof NONE, reason: string) => <p className={css.none}>{reason === 'none_near' ? NONE[k] : WHY[reason] ?? WHY.unreachable}</p>;
  const all: Record<keyof Now['cards'], ReactNode> = {
    weather: <Card key="weather" title="Weather" from={c.weather.ok ? { ...c.weather, when: ago(c.weather.readAt), modelled: true } : undefined}>{c.weather.ok ? <>
      <p className={css.big}>{showTemp(c.weather.temperatureC, units)}<small>{c.weather.sky}</small></p>
      <dl className={css.facts}>
        {c.weather.feelsLikeC !== null && <div><dt>Feels like</dt><dd>{showTemp(c.weather.feelsLikeC, units)}</dd></div>}
        {c.weather.windKmh !== null && <div><dt>Wind</dt><dd>{showWind(c.weather.windKmh, units)}{c.weather.windFromDeg !== null && ` from ${compass(c.weather.windFromDeg)}`}</dd></div>}
        {c.weather.humidityPct !== null && <div><dt>Humidity</dt><dd>{c.weather.humidityPct}%</dd></div>}
        {c.weather.uvIndex !== null && <div><dt>UV index</dt><dd>{c.weather.uvIndex.toFixed(1)}</dd></div>}
        {c.weather.sunset && <div><dt>Sun</dt><dd>{clock(c.weather.sunrise, c.weather.timeZone)} to {clock(c.weather.sunset, c.weather.timeZone)}</dd></div>}
      </dl></> : off('weather', c.weather.reason)}</Card>,
    air: <Card key="air" title="Air" from={c.air.ok ? { ...c.air, when: c.air.readAtLocal ? `${c.air.readAtLocal.slice(11, 16)} local time` : null, modelled: true } : undefined}>{c.air.ok ? <>
      <p className={css.big}>{c.air.aqi ?? 'No index'}<small>{c.air.category ?? ''}</small></p>
      {c.air.aqi !== null && <div className={css.scale} aria-hidden="true"><i style={{ left: `${Math.min(100, c.air.aqi / 3)}%` }} /></div>}
      <dl className={css.facts}><div><dt>Fine dust, PM2.5</dt><dd>{c.air.pm25 ?? 'none'} µg/m³</dd></div></dl></> : off('air', c.air.reason)}</Card>,
    river: <Card key="river" title="Rivers" from={c.river.ok ? { ...c.river, when: null } : undefined}>{c.river.ok ? <ul className={css.list}>{c.river.gauges.map((g) => <li key={g.id}><a href={g.url} target="_blank" rel="noreferrer">{g.name}</a><b>{g.flowCfs !== undefined ? showFlow(g.flowCfs, units) : showHeight((g.heightFt ?? 0) * 0.3048, units)}</b><small>{showKm(g.km, units)} away · {ago(g.readAt)}</small></li>)}</ul> : off('river', c.river.reason)}</Card>,
    quakes: <Card key="quakes" title="Earthquakes" from={c.quakes.ok ? { ...c.quakes, when: ago(c.quakes.readAt) } : undefined}>{c.quakes.ok ? c.quakes.events.length ? <ul className={css.list}>{c.quakes.events.slice(0, 4).map((q) => <li key={q.id}><a href={q.url ?? undefined} target="_blank" rel="noreferrer">{q.place ?? 'Unnamed spot'}</a><b>M {q.magnitude?.toFixed(1)}</b><small>{ago(q.at)}{q.depthKm !== null && ` · ${showKm(q.depthKm, units)} deep`}</small></li>)}</ul> : <p className={css.none}>None of magnitude 2.5 or more within {showKm(c.quakes.radiusKm, units)} this past week.</p> : off('quakes', c.quakes.reason)}</Card>,
    tide: <Card key="tide" title="Tides" from={c.tide.ok ? { ...c.tide, when: 'Predicted' } : undefined}>{c.tide.ok ? <><ul className={css.list}>{c.tide.next.map((t) => <li key={t.at}><span>{t.kind} tide</span><b>{t.heightM === null ? '' : showHeight(t.heightM, units)}</b><small>{new Date(t.at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</small></li>)}</ul><p className={css.hint}>{c.tide.station.name}, {showKm(c.tide.station.km, units)} away</p></> : off('tide', c.tide.reason)}</Card>,
  };
  return <>{(only ?? (Object.keys(all) as (keyof Now['cards'])[])).map((k) => all[k])}</>;
}

export function UnitSwitch({ earth }: { earth: Earth }) {
  return <div className={css.units} role="group" aria-label="Units">{([['metric', 'Metric'], ['us', 'US']] as const).map(([u, l]) => <button key={u} type="button" aria-pressed={earth.units === u} onClick={() => earth.setUnits(u)}>{l}</button>)}</div>;
}
export function NowHere({ earth, only }: { earth: Earth; only?: (keyof Now['cards'])[] }) {
  if (!earth.chosen) return null;
  if (!earth.now) return <p className={css.none} role="status">{earth.asking ? 'Reading the sources for this place.' : 'Put this place on the map to see its weather, air, rivers, earthquakes and tides.'}</p>;
  if (!earth.now.r) return <div className={css.card}><p className={css.bad} role="alert">{earth.now.error}</p><button type="button" className={css.quiet} onClick={() => void earth.refresh()}>Try again</button></div>;
  const cards = Object.values(earth.now.r.cards);
  if (cards.every((c) => !c.ok && c.reason === 'unreachable')) return <div className={css.card}><p>None of the sources answered. Your places and visits are not affected.</p><button type="button" className={css.quiet} disabled={earth.asking} onClick={() => void earth.refresh()}>{earth.asking ? 'Reading' : 'Try again'}</button></div>;
  return <Cards now={earth.now.r} units={earth.units} only={only} />;
}
