'use client';

/**
 * Forecast — The Barograph (approved look 2026-12-22 11:37 ET).
 * Cream drum paper, brass ends, ink-violet trace. The pen sits at
 * now; the trace beyond is projection inside a hatched confidence
 * band that widens as model confidence decays — less certain later,
 * never one certain number. Drum, ribbon rows and scrubber readout
 * all read ONE hourly series. World-model consistency is labelled
 * model-vs-model with its metric defined; real weather names its
 * source (Open-Meteo) and fetch freshness, or says unavailable.
 * No ensemble members, rain probabilities or pressure are invented
 * for the world model, which carries kind + confidence + humidity.
 * Old forecast panels remain unmounted (do-not-rewire).
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import './barograph.css';

type Room = 'outlook' | 'consistency' | 'alerts' | 'archive' | 'real';
const ROOMS: { id: Room; label: string }[] = [
  { id: 'outlook', label: 'Outlook' }, { id: 'consistency', label: 'Consistency' },
  { id: 'alerts', label: 'Alerts' }, { id: 'archive', label: 'Archive' },
  { id: 'real', label: 'Real Weather' },
];
const VIOLET = 'var(--bo-violet)';
const CITIES = [
  { id: 'poughkeepsie', label: 'Poughkeepsie, NY (US)', lat: 41.7, lon: -73.93 },
  { id: 'sf', label: 'San Francisco (US)', lat: 37.77, lon: -122.42 },
  { id: 'nyc', label: 'New York (US)', lat: 40.71, lon: -74.0 },
  { id: 'london', label: 'London (UK)', lat: 51.51, lon: -0.13 },
  { id: 'tokyo', label: 'Tokyo (JP)', lat: 35.68, lon: 139.69 },
  { id: 'sydney', label: 'Sydney (AU)', lat: -33.87, lon: 151.21 },
  { id: 'lagos', label: 'Lagos (NG)', lat: 6.45, lon: 3.4 },
  { id: 'rio', label: 'Rio de Janeiro (BR)', lat: -22.91, lon: -43.17 },
];

// Every call is an inlineError spec — refusals render in words on
// the drum, the shell never toasts a raw error code.
function baroWords(raw: unknown): string {
  const msg = String(raw || '');
  if (/no_db|no_user|missing_inputs/i.test(msg)) return 'That did not save. Nothing was changed.';
  if (/^[a-z][a-z0-9_]+$/.test(msg.trim())) return 'That did not save. Nothing was changed.';
  return msg || 'That did not save. Nothing was changed.';
}
async function run(name: string, params: Record<string, unknown> = {}) {
  const r: any = await lensRun({ domain: 'forecast', action: name, input: params, inlineError: true });
  const data = r?.data ?? r;
  if (data?.ok === false) throw new Error(baroWords(data.error || data.reason));
  return data?.result ?? data;
}
async function runRaw(name: string, params: Record<string, unknown> = {}) {
  const r: any = await lensRun({ domain: 'forecast', action: name, input: params, inlineError: true });
  const data = r?.data ?? r;
  return data?.result ?? data;
}

const paper: React.CSSProperties = {
  backgroundColor: 'var(--bo-paper)',
  backgroundImage: 'repeating-linear-gradient(0deg, transparent 0 27px, var(--bo-rule) 27px 28px), repeating-linear-gradient(90deg, transparent 0 27px, var(--bo-rule-2) 27px 28px)',
};
const panel = 'rounded-lg border border-[color:var(--bo-line)] bg-[color:var(--bo-card)] shadow-[0_2px_10px_var(--bo-shadow-ink)]';
const inputCls = 'w-full rounded border border-[color:var(--bo-line-2)] bg-[color:var(--bo-field)] px-2.5 py-2 text-sm text-[color:var(--bo-ink)] placeholder:text-[color:var(--bo-mute)] focus:outline-none focus:ring-2 focus:ring-[color:color-mix(in_srgb,var(--bo-violet)_30%,transparent)]';
const labelCls = 'block text-[11px] font-bold uppercase tracking-[0.13em] text-[color:var(--bo-ink-3)]';
const btnMain = 'min-h-11 rounded px-4 py-2 text-sm font-bold text-[color:var(--bo-on-violet)] disabled:opacity-50';
const btnQuiet = 'min-h-10 rounded border border-[color:var(--bo-ink-3)] bg-[color:var(--bo-card)] px-3 py-1.5 text-sm font-medium text-[color:var(--bo-ink)] hover:bg-[color:var(--bo-paper)] disabled:opacity-50';
const btnLink = 'inline-flex min-h-10 items-center text-xs font-medium text-[color:var(--bo-ink-3)] underline-offset-2 hover:underline disabled:opacity-50';
const chip = 'rounded-sm border border-[color:var(--bo-line)] bg-[color:var(--bo-paper)] px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[color:var(--bo-ink-3)]';
const clockLabel = (h: number) => `${((h + 11) % 12) + 1} ${h < 12 ? 'AM' : 'PM'}`;

export default function Barograph() {
  const [room, setRoom] = useState<Room>('outlook');
  const [worldInput, setWorldInput] = useState('concordia-hub');
  const [worldId, setWorldId] = useState('concordia-hub');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [forecast, setForecast] = useState<any>(null);
  const [hourly, setHourly] = useState<any[]>([]);
  const [multi, setMulti] = useState<any[]>([]);
  const [regional, setRegional] = useState<any[]>([]);
  const [decision, setDecision] = useState<any>(null);
  const [accuracy, setAccuracy] = useState<any>(null);
  const [archive, setArchive] = useState<any>(null);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [baro, setBaro] = useState<any>(null);
  const [scrub, setScrub] = useState(0);
  const [unitF, setUnitF] = useState(false);
  const [alertForm, setAlertForm] = useState({ kind: 'weather', minConfidence: '60', weatherKinds: 'rain, storm' });
  const [editAlert, setEditAlert] = useState<any>(null);
  const [confirmRemove, setConfirmRemove] = useState('');
  const [triggered, setTriggered] = useState<any[] | null>(null);
  const [calendarForm, setCalendarForm] = useState({ date: '', title: 'Forecast alert check' });
  const [cityId, setCityId] = useState('poughkeepsie');
  const [placeForm, setPlaceForm] = useState({ name: '', lat: '41.7', lon: '-73.93' });
  const [real, setReal] = useState<any>(null);
  const [realState, setRealState] = useState<'idle' | 'loading' | 'ok' | 'unavailable'>('idle');
  const [obsForm, setObsForm] = useState({ placeName: '', tempC: '', rained: 'unknown', note: '' });

  const temp = useCallback((c: number | null | undefined) => {
    if (c === null || c === undefined || Number.isNaN(Number(c))) return '—';
    return unitF ? `${(Number(c) * 9 / 5 + 32).toFixed(1)}°F` : `${Number(c).toFixed(1)}°C`;
  }, [unitF]);

  const loadAll = useCallback(async (wid: string) => {
    const [recent, hr, md, rg, dec, acc, arc, al, br] = await Promise.all([
      runRaw('recent', { worldId: wid }),
      runRaw('hourly', { worldId: wid, hours: 24 }),
      runRaw('multiDay', { worldId: wid, days: 7 }),
      runRaw('regional', { worldId: wid }),
      runRaw('baroDecision', { worldId: wid }),
      runRaw('accuracy', { worldId: wid, limit: 20 }),
      runRaw('archive', { worldId: wid, limit: 50 }),
      runRaw('listAlerts', { worldId: wid }),
      runRaw('baroBoard', {}),
    ]);
    setForecast(recent?.forecast || hr?.base || null);
    setHourly(hr?.breakdown || []);
    setMulti(md?.outlook || []);
    setRegional(rg?.regions || []);
    setDecision(dec?.decision || null);
    setAccuracy(acc?.ok ? acc : null);
    setArchive(arc?.ok ? arc : null);
    setAlerts(al?.subscriptions || []);
    setBaro(br?.ok ? br : null);
    // A refused read is named inline — never rendered as honest-empty.
    const refused = [recent, hr, md, rg, dec, acc, arc, al, br].find((r: any) => r?.ok === false);
    // A refused read is a read, not a save: say what is missing, never "did not save".
    if (refused) setError('Some forecast records could not be read just now, so nothing is shown in their place. Retry, or load another world.');
    setScrub(0);
  }, []);

  useEffect(() => {
    loadAll(worldId).catch((e) => setError(String(e.message || e))).finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worldId]);

  const act = useCallback(async (fn: () => Promise<any>, reload = true) => {
    setBusy(true); setError('');
    try {
      const r = await fn();
      if (reload) await loadAll(worldId);
      if (typeof r?.note === 'string') setNotice(r.note);
      return r;
    } catch (e: any) {
      setError(String(e.message || e));
      return null;
    } finally { setBusy(false); }
  }, [loadAll, worldId]);

  const composeFresh = () => act(async () => {
    const r = await run('compose', { worldId, persist: true });
    return { ...r, note: `Fresh forecast composed for ${worldId} and archived — the archive row is what Consistency later scores. Composing again in the same second supersedes, never double-counts.` };
  });

  const drum = useMemo(() => {
    const pts = hourly.filter((h) => typeof h.temperature_c === 'number');
    if (pts.length < 2) return null;
    const W = 920, H = 300, padL = 46, padR = 16, padT = 26, padB = 34;
    const temps = pts.map((h) => h.temperature_c);
    const lo = Math.floor(Math.min(...temps) - 4), hi = Math.ceil(Math.max(...temps) + 4);
    const x = (i: number) => padL + (i / (hourly.length - 1)) * (W - padL - padR);
    const y = (t: number) => padT + (1 - (t - lo) / (hi - lo)) * (H - padT - padB);
    const line = hourly.map((h, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(h.temperature_c ?? lo).toFixed(1)}`).join(' ');
    const bandTop = hourly.map((h, i) => `${x(i).toFixed(1)},${y((h.temperature_c ?? lo) + (typeof h.confidence === 'number' ? (1 - h.confidence) * 6 : 0)).toFixed(1)}`);
    const bandBottom = hourly.map((h, i) => `${x(i).toFixed(1)},${y((h.temperature_c ?? lo) - (typeof h.confidence === 'number' ? (1 - h.confidence) * 6 : 0)).toFixed(1)}`).reverse();
    return { W, H, padL, padR, padT, padB, lo, hi, x, y, line, band: [...bandTop, ...bandBottom].join(' ') };
  }, [hourly]);

  if (loading) return <div className="bo-root min-h-full p-6 text-sm text-[color:var(--bo-ink)]" style={paper} role="status">Winding the drum…</div>;

  const w = forecast?.weather;
  const selectedHour = hourly[scrub] || null;
  const city = CITIES.find((c) => c.id === cityId) || CITIES[0];
  const realHourly = (() => {
    const h = real?.data?.hourly;
    if (!h?.time?.length) return [];
    const nowIdx = Math.max(0, h.time.findIndex((t: string) => new Date(t).getTime() >= Date.now() - 3600000));
    return h.time.slice(nowIdx, nowIdx + 24).map((t: string, i: number) => ({
      time: t,
      temp: h.temperature_2m?.[nowIdx + i] ?? null,
      rainPct: h.precipitation_probability?.[nowIdx + i] ?? null,
      wind: h.wind_speed_10m?.[nowIdx + i] ?? null,
      pressure: h.pressure_msl?.[nowIdx + i] ?? null,
    }));
  })();
  const realMaxRain = realHourly.reduce((m: number | null, h: any) => (h.rainPct === null ? m : m === null ? h.rainPct : Math.max(m, h.rainPct)), null);

  const fetchReal = async (lat: number, lon: number, label: string) => {
    setRealState('loading'); setError('');
    const r = await runRaw('realWeather', { lat, lon, preset: 'barograph' });
    if (r?.ok && r.data) {
      setReal({ ...r, label, lat, lon });
      setRealState('ok');
      setNotice(`Real weather for ${label} from Open-Meteo${r.stale ? ' (stale cache — labelled stale)' : ''}, fetched ${r.fetchedAt ? new Date(r.fetchedAt).toLocaleString() : 'time not reported by source'}.`);
    } else {
      setReal({ label, lat, lon, reason: r?.reason || r?.error || 'unavailable', lastOkAt: r?.lastOkAt, attribution: r?.attribution });
      setRealState('unavailable');
    }
  };

  const decisionCards = decision && (
    <div className="space-y-3">
      <div className={`${panel} p-4`}>
        <h3 className="font-bold">Should I carry an umbrella?</h3>
        <p className="mt-1 text-xl font-extrabold" style={{ color: VIOLET }}>{decision.umbrella.answer === 'Yes' ? 'Yes — carry one' : decision.umbrella.answer === 'No' ? 'No — leave it' : decision.umbrella.answer}</p>
        <p className="mt-1 text-sm text-[color:var(--bo-ink-2)]">{decision.umbrella.basis}</p>
      </div>
      <div className={`${panel} p-4`}>
        <h3 className="font-bold">Best dry window</h3>
        {decision.dryWindow ? (
          <>
            <p className="mt-1 text-xl font-extrabold">{clockLabel(decision.dryWindow.startClock)} – {clockLabel(decision.dryWindow.endClock)}</p>
            <p className="mt-1 text-sm text-[color:var(--bo-ink-2)]">Mean humidity {decision.dryWindow.meanHumidity}%{decision.dryWindow.meanTempC !== null ? ` · mean ${temp(decision.dryWindow.meanTempC)}` : ''}. {decision.dryWindow.basis}</p>
          </>
        ) : <p className="mt-1 text-sm text-[color:var(--bo-ink-2)]">No humidity series yet — no window is invented.</p>}
      </div>
      <div className={`${panel} p-4`}>
        <h3 className="font-bold">How sure is this?</h3>
        <p className="mt-1 text-sm text-[color:var(--bo-ink-2)]">{decision.confidence.words}</p>
        <p className="mt-1 text-xs text-[color:var(--bo-ink-3)]">No ensemble members are shown: this source does not publish member traces here, so none are drawn. The hatched band is the confidence decay, labelled.</p>
      </div>
    </div>
  );

  return (
    <div className="bo-root relative min-h-full text-[color:var(--bo-ink)]" style={paper}>
      <div className="relative mx-auto max-w-[1500px] px-3 pb-10 pt-3 sm:px-5">
        <div className="flex flex-wrap items-end gap-2">
          <span className="min-w-[220px]">
            <label className={labelCls} htmlFor="world-id">Concord world</label>
            <input id="world-id" className={inputCls} value={worldInput} onChange={(e) => setWorldInput(e.target.value)} placeholder="concordia-hub" />
          </span>
          <button type="button" disabled={busy || !worldInput.trim()} className={btnQuiet}
            onClick={() => {
              const next = worldInput.trim();
              // The same world again is a refresh: nothing would restart the first load.
              if (next === worldId) void act(async () => null);
              else { setLoading(true); setWorldId(next); }
            }}>
            Load world
          </button>
          <button type="button" disabled={busy} className={btnMain} style={{ backgroundColor: VIOLET }} onClick={composeFresh}>
            Compose fresh forecast
          </button>
          <span className="ml-auto flex items-center gap-2">
            <span className={chip}>{worldId} · world model</span>
            <button type="button" className={btnQuiet} onClick={() => setUnitF(!unitF)} aria-label="Toggle temperature unit">
              {unitF ? '°F' : '°C'}
            </button>
          </span>
        </div>

        <nav aria-label="Forecast rooms" className="mt-3 flex flex-wrap gap-1.5 border-b border-[color:var(--bo-line)]">
          {ROOMS.map((r) => (
            <button key={r.id} type="button" onClick={() => setRoom(r.id)}
              aria-current={room === r.id ? 'page' : undefined}
              className={`relative inline-flex min-h-11 shrink-0 items-center whitespace-nowrap px-3 py-2 text-base transition-colors ${room === r.id ? 'font-bold' : 'text-[color:var(--bo-ink-3)] hover:text-[color:var(--bo-ink)]'}`}
              style={room === r.id ? { color: VIOLET } : undefined}>
              {r.label}
              {/* The violet pen slides along the drum to the chosen room. */}
              {room === r.id && (
                <motion.span layoutId="bo-room-pen" aria-hidden
                  className="absolute inset-x-1 bottom-0 h-[3px] rounded-full bg-[color:var(--bo-violet)]"
                  transition={{ type: 'spring', stiffness: 560, damping: 40 }} />
              )}
            </button>
          ))}
        </nav>

        {error && (
          <p role="alert" className="mt-3 flex flex-wrap items-center gap-3 rounded border border-[color:var(--bo-err-line)] bg-[color:var(--bo-err-bg)] px-3 py-2 text-sm font-medium text-[color:var(--bo-err-ink)]">
            <span className="min-w-0 flex-1">{error}</span>
            <button type="button" disabled={busy} className={btnQuiet}
              onClick={() => { setError(''); setBusy(true); loadAll(worldId).catch((e) => setError(String(e.message || e))).finally(() => setBusy(false)); }}>
              Retry
            </button>
          </p>
        )}
        {notice && !error && <p role="status" className="mt-3 rounded border border-[color:color-mix(in_srgb,var(--bo-violet)_40%,transparent)] bg-[color:var(--bo-card)] px-3 py-2 text-sm font-medium text-[color:var(--bo-violet-deep)]">{notice}</p>}
        <p className="mt-3 text-sm font-medium text-[color:var(--bo-ink-2)]">
          {w
            ? <>Composed outlook for <strong>{worldId}</strong>: <strong>{w.kind ?? 'kind not reported'}</strong>, {temp(w.temperature_c)}, humidity {w.humidity_pct ?? '—'}%, model confidence {typeof w.confidence === 'number' ? `${Math.round(w.confidence * 100)}%` : 'not reported — none invented'} over {forecast.window_hours || 24} hours. World-model weather — real places live in Real Weather with source and freshness.</>
            : <>No composed weather baseline for <strong>{worldId}</strong> yet — the drum stays blank rather than inventing a trace. Compose a fresh forecast, or check the world id.</>}
        </p>

        <AnimatePresence mode="wait" initial={false}>
        <motion.div key={room} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
        {room === 'outlook' && (
          <section aria-label="Outlook" className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
            <div>
              <div className="relative overflow-hidden rounded-xl border border-[color:var(--bo-line-2)] shadow-[0_6px_24px_var(--bo-shadow-ink-2)]" style={paper}>
                <div className="absolute bottom-0 left-0 top-0 w-5" style={{ background: 'linear-gradient(90deg,#8a6d2f,#d9b96a 45%,#8a6d2f)' }} aria-hidden="true" />
                <div className="absolute bottom-0 right-0 top-0 w-5" style={{ background: 'linear-gradient(90deg,#8a6d2f,#d9b96a 45%,#8a6d2f)' }} aria-hidden="true" />
                <div className="px-8 py-4">
                  <p className="flex flex-wrap items-baseline gap-2 text-xs font-bold uppercase tracking-[0.18em] text-[color:var(--bo-ink-3)]">
                    Temperature trace · recorded model baseline & forecast projection
                    <span className="ml-auto font-mono normal-case tracking-normal">ink: violet · band: confidence decay</span>
                  </p>
                  {drum ? (
                    <svg viewBox={`0 0 ${drum.W} ${drum.H}`} className="mt-2 w-full" role="img"
                      aria-label={`Temperature trace for ${worldId}, ${hourly.length} hours, confidence band widening later`}>
                      <defs>
                        <pattern id="baro-hatch" width="7" height="7" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
                          <rect width="7" height="7" fill="var(--bo-hatch)" />
                          <line x1="0" y1="0" x2="0" y2="7" stroke="var(--bo-hatch-line)" strokeWidth="1.4" />
                        </pattern>
                      </defs>
                      {[0, 1, 2, 3, 4].map((k) => Math.round(drum.lo + (drum.hi - drum.lo) * k / 4)).map((t) => (
                        <g key={t}>
                          <line x1={drum.padL} x2={drum.W - drum.padR} y1={drum.y(t)} y2={drum.y(t)} stroke="var(--bo-drum-rule)" />
                          <text x={drum.padL - 6} y={drum.y(t) + 4} textAnchor="end" fontSize="12" fill="var(--bo-ink-3)">{unitF ? Math.round(t * 9 / 5 + 32) : t}°</text>
                        </g>
                      ))}
                      <polygon points={drum.band} fill="url(#baro-hatch)" stroke="var(--bo-band-line)" strokeDasharray="4 3" />
                      <path d={drum.line} fill="none" stroke={VIOLET} strokeWidth="2.6" />
                      <line x1={drum.x(0)} x2={drum.x(0)} y1={drum.padT} y2={drum.H - drum.padB} stroke="var(--bo-ink-3)" strokeDasharray="3 4" />
                      <circle cx={drum.x(0)} cy={drum.y(hourly[0].temperature_c)} r="5" fill={VIOLET} stroke="var(--bo-card)" strokeWidth="2" />
                      <text x={drum.x(0) + 8} y={drum.padT + 4} fontSize="12" fontWeight="bold" fill="var(--bo-ink)">NOW — pen here</text>
                      <text x={drum.W - drum.padR - 8} y={drum.H - drum.padB - 10} textAnchor="end" fontSize="12" fontStyle="italic" fill="var(--bo-violet)">less certain later</text>
                      {selectedHour && (
                        <g>
                          <line x1={drum.x(scrub)} x2={drum.x(scrub)} y1={drum.padT} y2={drum.H - drum.padB} stroke={VIOLET} strokeWidth="1.6" />
                          <circle cx={drum.x(scrub)} cy={drum.y(selectedHour.temperature_c)} r="6" fill="var(--bo-card)" stroke={VIOLET} strokeWidth="2.6" />
                        </g>
                      )}
                      {hourly.map((h, i) => i % 4 === 0 && (
                        <text key={i} x={drum.x(i)} y={drum.H - 10} textAnchor="middle" fontSize="12" fill="var(--bo-ink-3)">
                          {i === 0 ? 'Now' : clockLabel(h.clock_hour)}
                        </text>
                      ))}
                    </svg>
                  ) : (
                    <p className="py-16 text-center text-sm text-[color:var(--bo-ink-3)]">Blank drum — no temperature baseline for this world, so no trace is drawn. Compose a fresh forecast after the world has embodied signals, or load another world.</p>
                  )}
                  {hourly.length > 0 && (
                    <div className="mt-2">
                      <label className={labelCls} htmlFor="scrubber">
                        Scrub the next 24 hours — <span className="normal-case tracking-normal">{selectedHour ? `${scrub === 0 ? 'Now' : clockLabel(selectedHour.clock_hour)} · ${temp(selectedHour.temperature_c)} · humidity ${selectedHour.humidity_pct ?? '—'}% · confidence ${typeof selectedHour.confidence === 'number' ? `${Math.round(selectedHour.confidence * 100)}%` : '— (no baseline)'}` : ''}</span>
                      </label>
                      <input id="scrubber" type="range" min={0} max={hourly.length - 1} step={1} value={scrub}
                        onChange={(e) => setScrub(Number(e.target.value))} className="w-full accent-[color:var(--bo-violet)]" />
                    </div>
                  )}
                </div>
              </div>

              {hourly.length > 0 && (
                <div className={`${panel} mt-4 overflow-x-auto p-3`}>
                  <table className="w-full min-w-[760px] border-collapse text-center text-xs">
                    <tbody>
                      {([
                        ['TIME', hourly.map((h, i) => i === 0 ? 'Now' : clockLabel(h.clock_hour))],
                        [`TEMP ${unitF ? '°F' : '°C'}`, hourly.map((h) => h.temperature_c === null ? '—' : String(unitF ? Math.round(h.temperature_c * 9 / 5 + 32) : Math.round(h.temperature_c)))],
                        ['HUMIDITY %', hourly.map((h) => h.humidity_pct === null ? '—' : String(h.humidity_pct))],
                        ['CONF %', hourly.map((h) => typeof h.confidence === 'number' ? String(Math.round(h.confidence * 100)) : '—')],
                      ] as [string, string[]][]).map(([label, cells]) => (
                        <tr key={label} className="border-b border-[color:var(--bo-line-soft)]">
                          <th className="px-2 py-1.5 text-left font-mono text-[10px] uppercase tracking-wider text-[color:var(--bo-ink-3)]">{label}</th>
                          {cells.map((c, i) => (
                            <td key={i} className={`px-1 py-1.5 ${i === scrub ? 'bg-[color:var(--bo-violet-soft)] font-bold text-[color:var(--bo-violet-deep)]' : ''}`}>{c}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="mt-2 text-xs text-[color:var(--bo-ink-3)]">One hourly series everywhere: drum, scrubber and rows agree. Temperature follows the diurnal model anchored on the measured baseline; humidity is its inverse; confidence decays with lead time. No rain probability or wind exists in this world model, so none is shown.</p>
                </div>
              )}

              <div className="mt-4 grid gap-4 lg:grid-cols-2">
                <div className={`${panel} p-4`}>
                  <h3 className="font-extrabold">Multi-day outlook</h3>
                  {multi.length === 0 ? <p className="mt-2 text-sm text-[color:var(--bo-ink-3)]">No multi-day outlook composed yet.</p> : (
                    <table className="mt-2 w-full text-sm">
                      <tbody>
                        {multi.map((d: any) => (
                          <tr key={d.day_index} className="border-b border-[color:var(--bo-line-soft)]">
                            <td className="py-1.5">{new Date(d.date_ts * 1000).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</td>
                            <td>{d.weather.kind ?? '— no baseline'}</td>
                            <td>{temp(d.weather.temperature_c)}</td>
                            <td className="text-right text-[color:var(--bo-ink-3)]">{typeof d.weather.confidence === 'number' ? `${Math.round(d.weather.confidence * 100)}% conf` : '— conf'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  <p className="mt-2 text-xs text-[color:var(--bo-ink-3)]">Confidence decays about 12% per day, floored — later days are ranges of belief, not promises.</p>
                </div>
                <div className={`${panel} p-4`}>
                  <h3 className="font-extrabold">Districts, drift, events</h3>
                  {regional.length > 0 && (
                    <ul className="mt-2 space-y-1 text-sm">
                      {regional.map((r: any) => (
                        <li key={r.id} className="flex flex-wrap gap-2">
                          <strong>{r.name}</strong>
                          {r.hasData && r.weather
                            ? <span>{r.weather.kind ?? 'kind not reported'} · {temp(r.weather.temperature_c)} · humidity {r.weather.humidity_pct ?? '—'}%</span>
                            : <span className="text-[color:var(--bo-ink-3)]">no embodied signal — nothing invented</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="mt-3 text-sm">
                    Ecology: {forecast?.ecology ? `${forecast.ecology.trend} (score ${forecast.ecology.ecosystem_score})` : 'not reported'} ·
                    Drift: {forecast?.drift ? `${forecast.drift.likely_kind} (${forecast.drift.severity})` : 'none reported'}
                  </p>
                  {forecast?.events?.length > 0 ? (
                    <ul className="mt-2 space-y-1 text-sm">
                      {forecast.events.map((e: any, i: number) => (
                        <li key={i}><span className={chip}>{e.kind}</span> {e.summary} <span className="text-[color:var(--bo-ink-3)]">· {Math.round((e.confidence ?? 0) * 100)}%{e.eta_hours !== null ? ` · in ${Math.round(e.eta_hours)}h` : ''}</span></li>
                      ))}
                    </ul>
                  ) : <p className="mt-2 text-sm text-[color:var(--bo-ink-3)]">No forward events in the composed window.</p>}
                  {forecast?.factions?.length > 0 && (
                    <p className="mt-2 text-xs text-[color:var(--bo-ink-3)]">Faction outlook: {forecast.factions.map((f: any) => `${f.id} → ${f.predicted_kind}`).join(' · ')}</p>
                  )}
                </div>
              </div>
            </div>

            <div className="space-y-4">
              {decisionCards}
              <div className={`${panel} p-4`}>
                <h3 className="font-extrabold">Consistency</h3>
                {accuracy?.summary?.sample_count > 0 ? (
                  <p className="mt-1 text-sm text-[color:var(--bo-ink-2)]">
                    {accuracy.summary.sample_count} scored samples · kind agreement {accuracy.summary.kind_accuracy === null ? '—' : `${Math.round(accuracy.summary.kind_accuracy * 100)}%`} (same kind within 5°C) · mean temp drift {accuracy.summary.mean_temp_error_c === null ? '—' : `${accuracy.summary.mean_temp_error_c}°C`}. Model-vs-model, defined in Consistency.
                  </p>
                ) : <p className="mt-1 text-sm text-[color:var(--bo-ink-2)]">No scored samples yet — a sample exists only when a later forecast lands inside an earlier forecast's 24-hour window. No score is invented.</p>}
                <button type="button" className={`${btnLink} mt-2`} onClick={() => setRoom('consistency')}>Open Consistency</button>
              </div>
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act(() => run('subscribeAlert', { worldId, kind: 'weather', weatherKinds: ['rain', 'storm'], minConfidence: Number(alertForm.minConfidence) / 100 }))
                  .then((r) => r && setNotice(`Rain alert set for ${worldId}: trips when a fresh forecast composes rain/storm at ${alertForm.minConfidence}% confidence or more. Delivery is to your open tabs and the periodic sweep — no push is claimed.`));
              }}>
                <h3 className="font-extrabold">Rain alert</h3>
                <label className={`${labelCls} mt-2`} htmlFor="rain-floor">Confidence floor — {alertForm.minConfidence}%</label>
                <input id="rain-floor" type="range" min={10} max={100} step={5} value={alertForm.minConfidence}
                  onChange={(e) => setAlertForm({ ...alertForm, minConfidence: e.target.value })} className="w-full accent-[color:var(--bo-violet)]" />
                <button type="submit" disabled={busy} className={`${btnMain} mt-2 w-full`} style={{ backgroundColor: VIOLET }}>Set rain alert</button>
                <p className="mt-2 text-xs text-[color:var(--bo-ink-3)]">Next step: manage alerts and add a Calendar alert-check in the Alerts room.</p>
              </form>
            </div>
          </section>
        )}

        {room === 'consistency' && (
          <section aria-label="Consistency" className="mt-4 grid gap-4 lg:grid-cols-2">
            <div className={`${panel} p-4`}>
              <h3 className="text-lg font-extrabold">World-model consistency</h3>
              <p className="mt-1 text-sm text-[color:var(--bo-ink-2)]">
                Metric, defined: each archived forecast is scored against the forecast composed nearest its 24-hour target.
                Agreement means same weather kind <strong>and</strong> temperature drift within 5°C where both are known.
                This is <strong>model-vs-model</strong> consistency, not verification against observed weather.
              </p>
              {accuracy?.summary ? (
                <p className="mt-3 flex flex-wrap gap-2">
                  <span className={chip}>{accuracy.summary.sample_count} samples</span>
                  <span className={chip}>kind agreement {accuracy.summary.kind_accuracy === null ? '—' : `${Math.round(accuracy.summary.kind_accuracy * 100)}%`}</span>
                  <span className={chip}>mean temp drift {accuracy.summary.mean_temp_error_c === null ? '—' : `${accuracy.summary.mean_temp_error_c}°C`}</span>
                </p>
              ) : <p className="mt-3 text-sm text-[color:var(--bo-ink-3)]">No consistency data for this world yet.</p>}
              {accuracy?.comparisons?.length > 0 ? (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[520px] text-left text-sm">
                    <thead><tr className="border-b border-[color:var(--bo-line)] text-xs uppercase tracking-wider text-[color:var(--bo-ink-3)]">
                      <th className="py-1.5 pr-2">Forecast</th><th className="pr-2">Predicted</th><th className="pr-2">Later forecast</th><th className="pr-2">Drift</th><th>Verdict</th>
                    </tr></thead>
                    <tbody>
                      {accuracy.comparisons.map((c: any, i: number) => (
                        <tr key={i} className="border-b border-[color:var(--bo-line-soft)]">
                          <td className="py-1.5 pr-2">{new Date(c.forecast_ts * 1000).toLocaleString()}</td>
                          <td className="pr-2">{c.predicted_kind || '—'} {c.predicted_temp_c !== null ? temp(c.predicted_temp_c) : ''}</td>
                          <td className="pr-2">{c.realized_kind || '—'} {c.realized_temp_c !== null ? temp(c.realized_temp_c) : ''}</td>
                          <td className="pr-2">{c.temp_abs_error_c === null ? '—' : `${c.temp_abs_error_c}°C`}</td>
                          <td>{c.kind_hit === null ? 'unscored' : c.kind_hit ? 'agrees' : 'diverges'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <p className="mt-3 text-sm text-[color:var(--bo-ink-3)]">No comparable pairs yet. Compose forecasts over time; samples appear only when a later forecast lands in an earlier window.</p>}
            </div>
            <div className={`${panel} p-4`}>
              <h3 className="text-lg font-extrabold">Real forecast vs what happened</h3>
              <p className="mt-1 text-sm text-[color:var(--bo-ink-2)]">{baro?.comparisonSummary?.basis || 'Save a real-weather snapshot, then log an observation.'}</p>
              {baro?.comparisonSummary?.paired > 0 && (
                <p className="mt-3 flex flex-wrap gap-2">
                  <span className={chip}>{baro.comparisonSummary.paired} pairings</span>
                  <span className={chip}>mean temp difference {baro.comparisonSummary.meanTempAbsErrorC === null ? '—' : `${baro.comparisonSummary.meanTempAbsErrorC}°C`}</span>
                </p>
              )}
              {baro?.pairs?.length > 0 ? (
                <ul className="mt-3 space-y-2 text-sm">
                  {baro.pairs.map((p: any) => (
                    <li key={p.observationId} className="border-b border-[color:var(--bo-line-soft)] pb-2">
                      <strong>{p.placeName}</strong> — snapshot {p.snapshotTempC === null ? '—' : temp(p.snapshotTempC)}, max rain {p.snapshotMaxRainPct24h ?? '—'}% in next 24h;
                      observed {p.observedTempC === null ? '—' : temp(p.observedTempC)}, {p.rained === null ? 'rain not recorded' : p.rained ? 'it rained' : 'no rain'}.
                      {p.tempAbsErrorC !== null && <> Temperature difference {p.tempAbsErrorC}°C.</>}
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-3 text-sm text-[color:var(--bo-ink-3)]">No pairings yet. In Real Weather: fetch, save a snapshot, later log the observation.</p>}
              <button type="button" className={`${btnLink} mt-3`} onClick={() => setRoom('real')}>Open Real Weather</button>
            </div>
          </section>
        )}

        {room === 'alerts' && (
          <section aria-label="Alerts" className="mt-4 grid gap-4 lg:grid-cols-2">
            <div className="space-y-4">
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                const kinds = alertForm.weatherKinds.split(',').map((x) => x.trim()).filter(Boolean);
                act(() => run('subscribeAlert', { worldId, kind: alertForm.kind, minConfidence: Number(alertForm.minConfidence) / 100, weatherKinds: kinds }))
                  .then((r) => r && setNotice('Alert subscription recorded. It trips on a fresh forecast clearing your floor; delivery is to open tabs plus the periodic sweep — no push notification is claimed.'));
              }}>
                <h3 className="text-lg font-extrabold">New subscription</h3>
                <label className={`${labelCls} mt-3`} htmlFor="alert-kind">Trigger</label>
                <select id="alert-kind" aria-label="Alert trigger" className={`${inputCls} min-h-11`} value={alertForm.kind}
                  onChange={(e) => setAlertForm({ ...alertForm, kind: e.target.value })}>
                  <option value="severe_event">Severe event</option>
                  <option value="drift">Drift (high/critical)</option>
                  <option value="weather">Weather kind</option>
                  <option value="any">Any of the above</option>
                </select>
                {(alertForm.kind === 'weather' || alertForm.kind === 'any') && (
                  <>
                    <label className={`${labelCls} mt-3`} htmlFor="alert-kinds">Weather kinds, comma separated</label>
                    <input id="alert-kinds" className={inputCls} value={alertForm.weatherKinds}
                      onChange={(e) => setAlertForm({ ...alertForm, weatherKinds: e.target.value })} placeholder="rain, storm" />
                  </>
                )}
                <label className={`${labelCls} mt-3`} htmlFor="alert-floor">Min confidence — {alertForm.minConfidence}%</label>
                <input id="alert-floor" type="range" min={10} max={100} step={5} value={alertForm.minConfidence}
                  onChange={(e) => setAlertForm({ ...alertForm, minConfidence: e.target.value })} className="w-full accent-[color:var(--bo-violet)]" />
                <button type="submit" disabled={busy} className={`${btnMain} mt-3`} style={{ backgroundColor: VIOLET }}>Add subscription</button>
                <p className="mt-2 text-xs text-[color:var(--bo-ink-3)]">A weather-kind subscription with no kinds is refused — it could never trip. Confidence floors outside 0–100% refuse rather than clamp.</p>
              </form>
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act(() => run('baroCalendar', { date: calendarForm.date, title: calendarForm.title }));
              }}>
                <h3 className="text-lg font-extrabold">Alert check in Calendar</h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <span>
                    <label className={labelCls} htmlFor="calendar-date">Check date</label>
                    <input id="calendar-date" type="date" required className={inputCls} value={calendarForm.date}
                      onChange={(e) => setCalendarForm({ ...calendarForm, date: e.target.value })} />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="calendar-title">Block title</label>
                    <input id="calendar-title" className={inputCls} value={calendarForm.title}
                      onChange={(e) => setCalendarForm({ ...calendarForm, title: e.target.value })} />
                  </span>
                </div>
                <button type="submit" disabled={busy} className={`${btnQuiet} mt-3`}>Add alert check to Calendar</button>
                <p className="mt-2 text-xs text-[color:var(--bo-ink-3)]">Server-confirmed and deduped by date + title. No push reminder is claimed.</p>
              </form>
            </div>
            <div className={`${panel} p-4`}>
              <h3 className="text-lg font-extrabold">Your subscriptions · {alerts.length}</h3>
              <p className="mt-1 text-sm text-[color:var(--bo-ink-2)]">Live delivery reaches your open tabs; a periodic sweep also evaluates subscriptions. Last-fired stamps are shown when recorded — an unstamped alert has not fired, whatever the weather did.</p>
              <button type="button" disabled={busy} className={`${btnQuiet} mt-3`} onClick={async () => {
                const r = await act(() => run('checkAlerts', { worldId }), false);
                if (r) {
                  setTriggered(r.triggered || []);
                  setNotice(r.subscriptionCount === 0 ? 'No subscriptions to check.' : `Checked against a fresh forecast: ${(r.triggered || []).length} tripped.`);
                  await loadAll(worldId);
                }
              }}>Check against fresh forecast</button>
              {triggered !== null && (
                <p className="mt-2 text-sm">{triggered.length === 0 ? 'Nothing tripped on that fresh forecast.' : triggered.map((t: any) => `${t.kind}: ${t.hits.map((h: any) => h.summary || h.weatherKind || h.driftKind).join(', ')}`).join(' · ')}</p>
              )}
              {alerts.length === 0 && <p className="mt-3 text-sm text-[color:var(--bo-ink-3)]">No subscriptions for {worldId} yet.</p>}
              {alerts.map((a: any) => (
                <div key={a.id} className="mt-3 border-b border-[color:var(--bo-line-soft)] pb-3 text-sm">
                  <p className="flex flex-wrap items-center gap-2">
                    <strong>{a.kind.replace('_', ' ')}</strong>
                    <span className={chip}>≥{Math.round(a.minConfidence * 100)}%</span>
                    {a.weatherKinds?.length > 0 && <span>{a.weatherKinds.join(', ')}</span>}
                    <span className="text-xs text-[color:var(--bo-ink-3)]">{a.lastFiredAt ? `last fired ${new Date(a.lastFiredAt * 1000).toLocaleString()}` : 'never fired'}</span>
                  </p>
                  {editAlert?.id === a.id ? (
                    <form className="mt-2 grid gap-2 sm:grid-cols-3" onSubmit={(e) => {
                      e.preventDefault();
                      act(() => run('updateAlert', {
                        subscriptionId: a.id, kind: editAlert.kind,
                        minConfidence: Number(editAlert.minConfidence) / 100,
                        weatherKinds: editAlert.weatherKinds.split(',').map((x: string) => x.trim()).filter(Boolean),
                      })).then((r) => { if (r) { setEditAlert(null); setNotice('Subscription updated in place — id and fire history preserved.'); } });
                    }}>
                      <select aria-label="Edit trigger" className={`${inputCls} min-h-11`} value={editAlert.kind}
                        onChange={(e) => setEditAlert({ ...editAlert, kind: e.target.value })}>
                        <option value="severe_event">Severe event</option><option value="drift">Drift</option>
                        <option value="weather">Weather kind</option><option value="any">Any</option>
                      </select>
                      <input aria-label="Edit weather kinds" className={inputCls} value={editAlert.weatherKinds}
                        onChange={(e) => setEditAlert({ ...editAlert, weatherKinds: e.target.value })} placeholder="rain, storm" />
                      <input aria-label="Edit confidence floor percent" type="number" min={0} max={100} className={inputCls} value={editAlert.minConfidence}
                        onChange={(e) => setEditAlert({ ...editAlert, minConfidence: e.target.value })} />
                      <span className="flex gap-2">
                        <button type="submit" disabled={busy} className={btnQuiet}>Save alert</button>
                        <button type="button" className={btnLink} onClick={() => setEditAlert(null)}>Cancel</button>
                      </span>
                    </form>
                  ) : (
                    <p className="mt-1 flex gap-3">
                      <button type="button" className={btnLink} onClick={() => setEditAlert({ id: a.id, kind: a.kind, minConfidence: String(Math.round(a.minConfidence * 100)), weatherKinds: (a.weatherKinds || []).join(', ') })}>Edit</button>
                      {confirmRemove === a.id ? (
                        <>
                          <button type="button" disabled={busy} className={btnLink} onClick={() => act(() => run('unsubscribeAlert', { subscriptionId: a.id })).then((r) => { if (r) { setConfirmRemove(''); setNotice('Subscription removed.'); } })}>
                            Confirm remove
                          </button>
                          <button type="button" className={btnLink} onClick={() => setConfirmRemove('')}>Keep</button>
                        </>
                      ) : (
                        <button type="button" className={btnLink} onClick={() => setConfirmRemove(a.id)}>Remove</button>
                      )}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {room === 'archive' && (
          <section aria-label="Archive" className="mt-4 grid gap-4 lg:grid-cols-2">
            <div className={`${panel} p-4`}>
              <h3 className="text-lg font-extrabold">Archived forecasts · {archive?.count ?? 0}</h3>
              <p className="mt-1 text-sm text-[color:var(--bo-ink-2)]">Persisted composes for {worldId}. Rows are the evidence Consistency scores — deleting history to look consistent is not offered here.</p>
              {archive?.trend?.length > 1 && (
                <svg viewBox="0 0 560 90" className="mt-3 w-full" role="img" aria-label="Archived temperature trend">
                  {(() => {
                    const pts = archive.trend.filter((e: any) => typeof e.temperature_c === 'number');
                    if (pts.length < 2) return null;
                    const lo = Math.min(...pts.map((e: any) => e.temperature_c)) - 2;
                    const hi = Math.max(...pts.map((e: any) => e.temperature_c)) + 2;
                    const line = pts.map((e: any, i: number) => `${i === 0 ? 'M' : 'L'}${(20 + i / (pts.length - 1) * 520).toFixed(1)},${(75 - (e.temperature_c - lo) / (hi - lo) * 60).toFixed(1)}`).join(' ');
                    return <path d={line} fill="none" stroke={VIOLET} strokeWidth="2.2" />;
                  })()}
                </svg>
              )}
              {archive?.entries?.length > 0 ? (
                <div className="mt-2 max-h-[420px] overflow-auto">
                  <table className="w-full text-left text-sm">
                    <thead><tr className="border-b border-[color:var(--bo-line)] text-xs uppercase tracking-wider text-[color:var(--bo-ink-3)]">
                      <th className="py-1.5 pr-2">Composed</th><th className="pr-2">Kind</th><th className="pr-2">Temp</th><th className="pr-2">Humidity</th><th>Events</th>
                    </tr></thead>
                    <tbody>
                      {archive.entries.map((e: any, i: number) => (
                        <tr key={i} className="border-b border-[color:var(--bo-line-soft)]">
                          <td className="py-1.5 pr-2">{new Date(e.composed_at * 1000).toLocaleString()}</td>
                          <td className="pr-2">{e.weather_kind || '—'}</td>
                          <td className="pr-2">{temp(e.temperature_c)}</td>
                          <td className="pr-2">{e.humidity_pct === null ? '—' : `${e.humidity_pct}%`}</td>
                          <td>{e.event_count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <p className="mt-3 text-sm text-[color:var(--bo-ink-3)]">No archived forecasts for this world yet — compose one from Outlook.</p>}
              <button type="button" disabled={busy} className={`${btnQuiet} mt-4`} onClick={async () => {
                const r = await act(() => run('baroExport', {}), false);
                if (!r?.content) return;
                const blob = new Blob([r.content], { type: 'application/json' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url; a.download = r.filename || 'forecast-barograph.json'; a.click();
                URL.revokeObjectURL(url);
              }}>Download Barograph export</button>
              <p className="mt-2 text-xs text-[color:var(--bo-ink-3)]">Your places, snapshots, observations, alert subscriptions and own archived forecasts, with provenance.</p>
            </div>
            <div className="space-y-4">
              <div className={`${panel} p-4`}>
                <h3 className="text-lg font-extrabold">Saved snapshots · {baro?.snapshots?.length ?? 0}</h3>
                {baro?.snapshots?.length > 0 ? baro.snapshots.map((s: any) => (
                  <p key={s.id} className="mt-2 border-b border-[color:var(--bo-line-soft)] pb-2 text-sm">
                    <strong>{s.placeName}</strong> — {temp(s.currentTempC)}, max rain {s.maxRainPct24h ?? '—'}% next 24h
                    <span className="block text-xs text-[color:var(--bo-ink-3)]">{s.source} · fetched {new Date(s.fetchedAt).toLocaleString()} · {s.lat}, {s.lon}</span>
                  </p>
                )) : <p className="mt-2 text-sm text-[color:var(--bo-ink-3)]">No snapshots saved yet.</p>}
              </div>
              <div className={`${panel} p-4`}>
                <h3 className="text-lg font-extrabold">Observations · {baro?.observations?.length ?? 0}</h3>
                {baro?.observations?.length > 0 ? baro.observations.map((o: any) => (
                  <p key={o.id} className="mt-2 border-b border-[color:var(--bo-line-soft)] pb-2 text-sm">
                    <strong>{o.placeName}</strong> — {temp(o.tempC)}, {o.rained === null ? 'rain not recorded' : o.rained ? 'rained' : 'no rain'}
                    <span className="block text-xs text-[color:var(--bo-ink-3)]">{new Date(o.observedAt).toLocaleString()}{o.note ? ` · ${o.note}` : ''}</span>
                  </p>
                )) : <p className="mt-2 text-sm text-[color:var(--bo-ink-3)]">No observations logged yet.</p>}
              </div>
            </div>
          </section>
        )}

        {room === 'real' && (
          <section aria-label="Real Weather" className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
            <div className="space-y-4">
              <div className={`${panel} p-4`}>
                <h3 className="text-lg font-extrabold">Real place, real source</h3>
                <div className="mt-3 flex flex-wrap items-end gap-2">
                  <span className="min-w-[220px] flex-1">
                    <label className={labelCls} htmlFor="city">Preset place</label>
                    <select id="city" aria-label="Preset place" className={`${inputCls} min-h-11`} value={cityId}
                      onChange={(e) => { setCityId(e.target.value); const c = CITIES.find((x) => x.id === e.target.value); if (c) setPlaceForm({ name: c.label, lat: String(c.lat), lon: String(c.lon) }); }}>
                      {CITIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                      {(baro?.places || []).map((p: any) => <option key={p.id} value={`saved:${p.id}`}>{p.name} (saved)</option>)}
                    </select>
                  </span>
                  <button type="button" disabled={realState === 'loading'} className={btnMain} style={{ backgroundColor: VIOLET }}
                    onClick={() => {
                      const saved = (baro?.places || []).find((p: any) => `saved:${p.id}` === cityId);
                      if (saved) fetchReal(saved.lat, saved.lon, saved.name);
                      else fetchReal(city.lat, city.lon, city.label);
                    }}>
                    {realState === 'loading' ? 'Fetching…' : 'Fetch real weather'}
                  </button>
                </div>
                <p className="mt-2 text-xs text-[color:var(--bo-ink-3)]">Source: Open-Meteo via the server feed cache — the browser never calls the provider. Freshness and stale state come from the fetch, never assumed. Weather data by Open-Meteo.com (CC BY 4.0). The shell Simulated banner describes the world-model tier; values in this room are provider data when a fetch succeeds.</p>
                {realState === 'unavailable' && (
                  <p role="alert" className="mt-3 rounded border border-[color:var(--bo-warn-line)] bg-[color:var(--bo-warn-bg)] px-3 py-2 text-sm">
                    Real weather for {real?.label} is unavailable right now ({String(real?.reason || 'unavailable').includes('upstream') ? 'provider unreachable from this server' : real?.reason}). Nothing is substituted or invented
                    {real?.lastOkAt ? ` — last good fetch ${new Date(real.lastOkAt).toLocaleString()}` : ''}. The world-model Outlook still works; it is a different thing and labelled as such.
                  </p>
                )}
                {realState === 'ok' && real?.data && (
                  <>
                    <p className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                      <strong className="text-lg">{real.label}</strong>
                      <span className={chip}>{real.lat}, {real.lon}</span>
                      <span className={chip}>Open-Meteo</span>
                      {real.stale && <span className={chip}>stale cache</span>}
                      <span className="text-xs text-[color:var(--bo-ink-3)]">fetched {real.fetchedAt ? new Date(real.fetchedAt).toLocaleString() : 'time not reported'}</span>
                    </p>
                    <p className="mt-2 flex flex-wrap gap-2">
                      <span className={chip}>now {temp(real.data.current?.temperature_2m)}</span>
                      <span className={chip}>pressure {real.data.current?.pressure_msl ?? '—'} hPa</span>
                      <span className={chip}>humidity {real.data.current?.relative_humidity_2m ?? '—'}%</span>
                      <span className={chip}>wind {real.data.current?.wind_speed_10m ?? '—'} km/h</span>
                      <span className={chip}>max rain next 24h {realMaxRain ?? '—'}%</span>
                    </p>
                    {realHourly.length > 0 && (
                      <div className="mt-3 overflow-x-auto">
                        <table className="w-full min-w-[760px] border-collapse text-center text-xs">
                          <tbody>
                            {([
                              ['TIME', realHourly.map((h: any, i: number) => i === 0 ? 'Now' : clockLabel(new Date(h.time).getHours()))],
                              [`TEMP ${unitF ? '°F' : '°C'}`, realHourly.map((h: any) => h.temp === null ? '—' : String(unitF ? Math.round(h.temp * 9 / 5 + 32) : Math.round(h.temp)))],
                              ['RAIN %', realHourly.map((h: any) => h.rainPct === null ? '—' : String(h.rainPct))],
                              ['WIND km/h', realHourly.map((h: any) => h.wind === null ? '—' : String(Math.round(h.wind)))],
                              ['PRESSURE hPa', realHourly.map((h: any) => h.pressure === null ? '—' : String(Math.round(h.pressure)))],
                            ] as [string, string[]][]).map(([label, cells]) => (
                              <tr key={label} className="border-b border-[color:var(--bo-line-soft)]">
                                <th className="px-2 py-1.5 text-left font-mono text-[10px] uppercase tracking-wider text-[color:var(--bo-ink-3)]">{label}</th>
                                {cells.map((c, i) => <td key={i} className="px-1 py-1.5">{c}</td>)}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        <p className="mt-2 text-xs text-[color:var(--bo-ink-3)]">Separate labelled rows from one Open-Meteo hourly series — handle, column and values cannot disagree because there is one source array.</p>
                      </div>
                    )}
                    {real.data.daily?.time?.length > 0 && (
                      <table className="mt-3 w-full text-left text-sm">
                        <tbody>
                          {real.data.daily.time.map((t: string, i: number) => (
                            <tr key={t} className="border-b border-[color:var(--bo-line-soft)]">
                              <td className="py-1.5">{t}</td>
                              <td>{temp(real.data.daily.temperature_2m_min?.[i])} – {temp(real.data.daily.temperature_2m_max?.[i])}</td>
                              <td>rain {real.data.daily.precipitation_probability_max?.[i] ?? '—'}% · {real.data.daily.precipitation_sum?.[i] ?? '—'} mm</td>
                              <td className="text-xs text-[color:var(--bo-ink-3)]">
                                {real.data.daily.sunrise?.[i] ? `sunrise ${String(real.data.daily.sunrise[i]).slice(11, 16)}` : ''}
                                {real.data.daily.sunset?.[i] ? ` · sunset ${String(real.data.daily.sunset[i]).slice(11, 16)}` : ''}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                    <button type="button" disabled={busy} className={`${btnQuiet} mt-4`} onClick={() => act(() => run('baroSnapshotSave', {
                      placeName: real.label, lat: real.lat, lon: real.lon,
                      fetchedAt: real.fetchedAt || Date.now(),
                      currentTempC: real.data.current?.temperature_2m ?? null,
                      maxRainPct24h: realMaxRain, source: 'Open-Meteo',
                    }))}>
                      Save this snapshot
                    </button>
                    <span className="ml-2 text-xs text-[color:var(--bo-ink-3)]">Then log an observation later and Consistency compares the pair.</span>
                  </>
                )}
              </div>
            </div>
            <div className="space-y-4">
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act(() => run('baroPlaceSave', { name: placeForm.name, lat: Number(placeForm.lat), lon: Number(placeForm.lon) }))
                  .then((r) => r && setPlaceForm({ name: '', lat: placeForm.lat, lon: placeForm.lon }));
              }}>
                <h3 className="text-lg font-extrabold">Save a place</h3>
                <label className={`${labelCls} mt-3`} htmlFor="place-name">Place name</label>
                <input id="place-name" className={inputCls} value={placeForm.name} required
                  onChange={(e) => setPlaceForm({ ...placeForm, name: e.target.value })} placeholder="e.g. Home field" />
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <span>
                    <label className={labelCls} htmlFor="place-lat">Latitude</label>
                    <input id="place-lat" type="number" step="any" required className={inputCls} value={placeForm.lat}
                      onChange={(e) => setPlaceForm({ ...placeForm, lat: e.target.value })} />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="place-lon">Longitude</label>
                    <input id="place-lon" type="number" step="any" required className={inputCls} value={placeForm.lon}
                      onChange={(e) => setPlaceForm({ ...placeForm, lon: e.target.value })} />
                  </span>
                </div>
                <button type="submit" disabled={busy} className={`${btnQuiet} mt-3`}>Save place</button>
                {(baro?.places || []).map((p: any) => (
                  <p key={p.id} className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                    <strong>{p.name}</strong> <span className="text-xs text-[color:var(--bo-ink-3)]">{p.lat}, {p.lon}</span>
                    <button type="button" className={`${btnLink} ml-auto`} onClick={() => fetchReal(p.lat, p.lon, p.name)}>Fetch</button>
                    {confirmRemove === `place:${p.id}` ? (
                      <span role="alertdialog" aria-label={`Remove ${p.name}?`} className="flex items-center gap-2 text-xs">
                        Remove {p.name}? Its snapshots and observations stay archived.
                        <button type="button" disabled={busy} className={btnLink}
                          onClick={() => act(() => run('baroPlaceDelete', { placeId: p.id })).then(() => setConfirmRemove(''))}>Remove place</button>
                        <button type="button" className={btnLink} onClick={() => setConfirmRemove('')}>Keep</button>
                      </span>
                    ) : (
                      <button type="button" disabled={busy} className={btnLink} onClick={() => setConfirmRemove(`place:${p.id}`)}>Remove</button>
                    )}
                  </p>
                ))}
              </form>
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act(() => run('baroObservationAdd', {
                  placeName: obsForm.placeName,
                  observedAt: Date.now(),
                  tempC: obsForm.tempC === '' ? null : Number(obsForm.tempC),
                  rained: obsForm.rained === 'yes' ? true : obsForm.rained === 'no' ? false : null,
                  note: obsForm.note || undefined,
                })).then((r) => r && setObsForm({ placeName: obsForm.placeName, tempC: '', rained: 'unknown', note: '' }));
              }}>
                <h3 className="text-lg font-extrabold">Log what actually happened</h3>
                <label className={`${labelCls} mt-3`} htmlFor="obs-place">Place name (match the snapshot)</label>
                <input id="obs-place" className={inputCls} value={obsForm.placeName} required
                  onChange={(e) => setObsForm({ ...obsForm, placeName: e.target.value })} placeholder="e.g. Poughkeepsie, NY (US)" />
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <span>
                    <label className={labelCls} htmlFor="obs-temp">Observed temp °C</label>
                    <input id="obs-temp" type="number" step="any" className={inputCls} value={obsForm.tempC}
                      onChange={(e) => setObsForm({ ...obsForm, tempC: e.target.value })} placeholder="blank if unknown" />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="obs-rained">Did it rain?</label>
                    <select id="obs-rained" aria-label="Did it rain" className={`${inputCls} min-h-11`} value={obsForm.rained}
                      onChange={(e) => setObsForm({ ...obsForm, rained: e.target.value })}>
                      <option value="unknown">Not recorded</option>
                      <option value="yes">Yes, it rained</option>
                      <option value="no">No rain</option>
                    </select>
                  </span>
                </div>
                <label className={`${labelCls} mt-3`} htmlFor="obs-note">Note</label>
                <input id="obs-note" className={inputCls} value={obsForm.note}
                  onChange={(e) => setObsForm({ ...obsForm, note: e.target.value })} placeholder="e.g. showers from 3 PM" />
                <button type="submit" disabled={busy} className={`${btnQuiet} mt-3`}>Log observation</button>
                <p className="mt-2 text-xs text-[color:var(--bo-ink-3)]">Compared with the latest saved snapshot for that place before now — one pairing, basis stated, never inflated into an accuracy score.</p>
              </form>
            </div>
          </section>
        )}

        </motion.div>
        </AnimatePresence>

        <footer className="mt-8 border-t border-[color:var(--bo-line)] pt-3 text-xs text-[color:var(--bo-ink-2)]">
          <p>
            Elsewhere: <Link className="underline" href="/lenses/environment">Field places in Earth</Link> (link only) ·{' '}
            <Link className="underline" href="/lenses/astronomy">Tonight in Sky</Link> (link only) ·{' '}
            <Link className="underline" href="/lenses/ocean">Tides in Ocean</Link> (link only) ·{' '}
            Alerts in Calendar (Alerts room, server-confirmed and deduped). Link-only stops copy nothing automatically.
          </p>
          <p className="mt-1">
            Not in the Barograph yet, named: ensemble member traces (this source publishes none here — the band is confidence decay, labelled),
            push notifications, save-as-DTU/share dialogs and quick capture from the old lens (panels unmounted, records preserved),
            pressure trace for the world model (it carries no pressure), and severe-weather warnings from any authority — alerts here are
            your subscriptions against composed forecasts, not official warnings. Manifest label/tier held for the Home pass.
          </p>
        </footer>
      </div>
    </div>
  );
}
