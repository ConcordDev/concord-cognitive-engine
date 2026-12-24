'use client';
/** One kit at a time: what is live here, then the field tools that go with it. */
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { KITS, kitOf, nameOf, pointOf, type KitId, type Now } from './data';
import { ask, plain, type Earth } from './useEarth';
import { Field, KitPick } from './Bits';
import { NowHere } from './Rail';
import css from './flag.module.css';

type Line = [label: string, value: string];
interface Answer { lines: Line[]; note?: string }
interface Tool {
  id: string; kit: KitId; title: string; what: string; action: string; here?: boolean;
  fields: { key: string; label: string; unit?: string; text?: boolean; from?: (n: Now) => number | null | undefined }[];
  read: (r: Record<string, unknown>) => Answer;
}
const s = (v: unknown) => (typeof v === 'number' ? v.toLocaleString('en-US', { maximumFractionDigits: 2 }) : String(v ?? ''));
const wx = (pick: (w: Extract<Now['cards']['weather'], { ok: true }>) => number | null) => (n: Now) => (n.cards.weather.ok ? pick(n.cards.weather) : null);
interface Bed { name: string; lithology: string | null; ageInterval: string | null; ageTop: number; ageBottom: number }

export const TOOLS: Tool[] = [
  { id: 'gauge', kit: 'air-water', title: 'Any river gauge', what: 'Type a USGS gauge number to read one that is further away.', action: 'environment.usgs-water-realtime', fields: [{ key: 'siteCode', label: 'Gauge number', text: true }],
    read: (r) => ({ lines: ((r.series as { siteName: string; parameterName: string; latest?: { value: number; dateTime: string }; unit: string }[]) ?? []).slice(0, 4).map((x) => [x.parameterName?.split(',')[0] ?? 'Reading', x.latest ? `${s(x.latest.value)} ${x.unit}` : 'No reading'] as Line), note: 'USGS Water Services' }) },
  { id: 'bedrock', kit: 'rocks', title: 'Rock under this place', what: 'The mapped bedrock where you are standing.', action: 'geology.rock-units-here', here: true, fields: [],
    read: (r) => { const beds = (r.bedrock as Bed[]) ?? []; return beds.length ? { lines: beds.slice(0, 3).flatMap((b) => [['Unit', b.name], ...(b.lithology ? [['Rock', b.lithology]] : []), ['Age', `${b.ageInterval ?? ''} ${s(b.ageTop)} to ${s(b.ageBottom)} million years`]] as Line[]), note: 'Macrostrat geologic maps' } : { lines: [], note: 'No geologic map covers this spot.' }; } },
  { id: 'shaking', kit: 'rocks', title: 'Design earthquake shaking', what: 'The USGS figures engineers start from. United States only.', action: 'geology.usgs-seismic-hazard', here: true, fields: [{ key: 'siteClass', label: 'Ground, site class A to E', text: true }],
    read: (r) => ({ lines: [['Short period, SDS', `${s(r.sds)} g`], ['One second, SD1', `${s(r.sd1)} g`], ['Design category', s(r.sdc)], ['Site class used', s(r.siteClass)]], note: 'USGS, ASCE 7-22. A licensed engineer decides what a building needs.' }) },
  { id: 'waves', kit: 'sea', title: 'Waves here', what: 'Leave both blank to use the current sea state at this place.', action: 'ocean.waveAnalysis', here: true, fields: [{ key: 'waveHeightMeters', label: 'Wave height', unit: 'm' }, { key: 'wavePeriodSeconds', label: 'Time between waves', unit: 's' }],
    read: (r) => (r.status === 'NOT_COMPUTED' ? { lines: [], note: 'No sea reading here. Type the height and the time between waves.' } : { lines: [['Height', s(r.significantWaveHeight)], ['Period', s(r.period)], ['Wavelength', s(r.wavelength)], ['Energy', s(r.energyDensity)], ['Sea state', s(r.seaState)]], note: `${r.provenance ? 'Open-Meteo Marine model. ' : ''}Check the marine forecast before you go out.` }) },
  { id: 'heat', kit: 'desert', title: 'Heat index', what: 'Filled in from the weather here. Type over it with what you measure.', action: 'desert.heatStressIndex', fields: [{ key: 'temperatureCelsius', label: 'Temperature', unit: '°C', from: wx((w) => w.temperatureC) }, { key: 'humidityPercent', label: 'Humidity', unit: '%', from: wx((w) => w.humidityPct) }, { key: 'windSpeedKmh', label: 'Wind', unit: 'km/h', from: wx((w) => w.windKmh) }],
    read: (r) => (r.status === 'NOT_COMPUTED' ? { lines: [], note: 'Heat index needs all three numbers.' } : { lines: [['Feels like', `${s(r.heatIndex)} °C`], ['Risk', s(r.riskLevel).replace(/-/g, ' ')]], note: 'Shade values. Full sun can feel up to 8 °C hotter.' }) },
  { id: 'water', kit: 'desert', title: 'Water budget', what: 'Rain in against evaporation out, over a year.', action: 'desert.waterBudget', fields: [{ key: 'annualRainfallMm', label: 'Rain a year', unit: 'mm' }, { key: 'evaporationMm', label: 'Evaporation a year', unit: 'mm' }, { key: 'areaHectares', label: 'Area', unit: 'ha' }],
    read: (r) => (r.netBalance === undefined ? { lines: [], note: 'Fill in all three numbers.' } : { lines: [['Water in', s(r.waterInflow)], ['Water lost', s(r.waterLoss)], ['Left over', s(r.netBalance)]], note: s(r.lossBasis) }) },
  { id: 'timber', kit: 'woods', title: 'Timber volume', what: 'A rough stand estimate from species, age and tree count.', action: 'forestry.timberVolume', fields: [{ key: 'species', label: 'Species', text: true }, { key: 'acres', label: 'Area', unit: 'acres' }, { key: 'avgAgeYears', label: 'Average age', unit: 'years' }, { key: 'treeCount', label: 'Trees' }],
    read: (r) => (r.boardFeet === undefined ? { lines: [], note: s(r.message) } : { lines: [['Board feet', s(r.boardFeet)], ['Per acre', s(r.boardFeetPerAcre)], ['Per tree', s(r.boardFeetPerTree)]], note: 'A yield curve, not a cruise. Forestry has plot-by-plot cruising.' }) },
];

function ToolCard({ tool, earth }: { tool: Tool; earth: Earth }) {
  const now = earth.now?.r, [d, setD] = useState<Record<string, string>>({}), [a, setA] = useState<Answer | null>(null), [bad, setBad] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const at = pointOf(earth.chosen), spot = at ? `${at.lat},${at.lon}` : '';
  useEffect(() => { setA(null); setBad(null); setD({}); }, [spot]);
  // Typed numbers stand on their own; only a lookup of this spot needs a place.
  const needsPlace = !!tool.here && !at && !(tool.fields.length > 1 && tool.fields.every((f) => d[f.key]?.trim()));
  const value = (f: Tool['fields'][number]) => d[f.key] ?? (now && f.from ? String(f.from(now) ?? '') : '');
  const run = async () => {
    const input: Record<string, unknown> = {};
    for (const f of tool.fields) { const v = value(f).trim(); if (!v) continue; if (!f.text && !Number.isFinite(Number(v))) { setBad(`${f.label} needs a number.`); return; } input[f.key] = f.text ? v : Number(v); }
    if (tool.id === 'gauge' && !/^\d{8,15}$/.test(String(input.siteCode ?? ''))) { setBad('A USGS gauge number has 8 to 15 digits.'); return; }
    if (tool.here && at) Object.assign(input, { lat: at.lat, lon: at.lon, latitude: at.lat, longitude: at.lon });
    setBad(null); setBusy(true);
    const [domain, name] = tool.action.split('.');
    try { setA(tool.read(await ask<Record<string, unknown>>(domain, name, input))); } catch (e) { setA(null); setBad(plain((e as Error).message)); }
    setBusy(false);
  };
  return (
    <form className={css.card} aria-label={tool.title} onSubmit={(e) => { e.preventDefault(); void run(); }}>
      <h3>{tool.title}</h3><p className={css.hint}>{tool.what}</p>
      {tool.fields.length > 0 && <div className={css.toolFields}>{tool.fields.map((f) => <Field key={f.key} label={f.unit ? `${f.label}, ${f.unit}` : f.label}>{(p) => <input {...p} className={f.text ? undefined : css.mono} inputMode={f.text ? 'text' : 'decimal'} value={value(f)} onChange={(e) => { setA(null); setD((x) => ({ ...x, [f.key]: e.target.value })); }} />}</Field>)}</div>}
      {bad && <p className={css.bad} role="alert">{bad}</p>}
      {a && <div role="status">{a.lines.length > 0 && <dl className={css.facts}>{a.lines.map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}{a.note && <p className={css.from}>{a.note}</p>}</div>}
      <button type="submit" className={css.quiet} disabled={busy || needsPlace}>{busy ? 'Working' : needsPlace ? 'Pick a place first' : tool.fields.length && tool.id !== 'gauge' && tool.id !== 'shaking' ? 'Work it out' : 'Look it up'}</button>
    </form>
  );
}
const LIVE: Record<KitId, (keyof Now['cards'])[]> = { 'air-water': ['air', 'river'], rocks: ['quakes'], sea: ['tide', 'weather'], desert: ['weather'], woods: ['weather', 'air'] };
export function KitsRoom({ earth, map }: { earth: Earth; map: ReactNode }) {
  const [kit, setKit] = useState<KitId>(earth.chosen?.data.kit ?? 'air-water');
  const k = KITS.find((x) => x.id === kit)!;
  return (
    <div className={`${css.room} ${css.fill}`}>
      <div className={css.roomTop}><KitPick value={kit} onChange={setKit} />{!!earth.places.length && <select aria-label="Place for this kit" value={earth.chosen?.id ?? ''} onChange={(e) => earth.choose(e.target.value || null)}><option value="">Pick a place</option>{earth.places.map((p) => <option key={p.id} value={p.id}>{nameOf(p)}</option>)}</select>}{k.lens && <Link className={css.link} href={k.lens[0]}>Open {k.lens[1]}</Link>}</div>
      <div className={css.board} style={{ '--band': kitOf(kit).band } as React.CSSProperties}><NowHere earth={earth} only={LIVE[kit]} />{TOOLS.filter((t) => t.kit === kit).map((t) => <ToolCard key={t.id} tool={t} earth={earth} />)}</div>
      {map}
    </div>
  );
}
