'use client';

/**
 * Ocean — The Tide Staff (approved look 2026-12-22 11:08 ET).
 * Rooms once: Tides · Waves & Water · Live Vessels · Logbook · Alerts.
 * Weathered timber staff, enamel white, depth-band blues, harbour
 * red sole action. Waterline rises only to NOAA observed readings;
 * dashed prediction joins NOAA high/low extremes (interpolation
 * labelled); gap computed server-side at the latest reading.
 * No invented station, vessels, weather, or alert state.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import './tidestaff.css';

const TABS = ['Tides', 'Waves & Water', 'Live Vessels', 'Logbook', 'Alerts'] as const;
type Tab = (typeof TABS)[number];
const RED = 'var(--ts-red)';
const DEEP = 'var(--ts-deep)';
const STATION_KEY = 'ocean:station';

function humaniseStaffError(raw: unknown): string {
  const msg = String((raw as any)?.message || raw || 'That did not work.');
  if (/^[a-z][a-z0-9_]*$/.test(msg)) return 'That did not work — nothing was saved. Check the form and try again.';
  if (/unreachable|ECONN|fetch failed|status \d{3}/i.test(msg)) return 'That source is unavailable right now — nothing was estimated in its place.';
  return msg;
}
async function run(action: string, input: Record<string, unknown> = {}) {
  // inlineError always: errors render inline in human words, the shell
  // toast never echoes raw codes or upstream errors.
  const r: any = await lensRun({ domain: 'ocean', action, input, inlineError: true });
  const d = r?.data;
  if (!d || d.ok === false) throw new Error(humaniseStaffError(d?.message || d?.error));
  const payload = d.result ?? d;
  if (payload?.ok === false) throw new Error(humaniseStaffError(payload.message || payload.error));
  return payload;
}
const fmtLocal = (iso: string | null | undefined) => iso
  ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  : '—';
const fmtHeight = (v: number | null | undefined, unit: string) =>
  v == null || !Number.isFinite(v) ? '—' : `${Math.round(v * 100) / 100} ${unit}`;

function interpPrediction(preds: any[], tMs: number): number | null {
  if (!preds.length) return null;
  const before = [...preds].reverse().find((x) => Date.parse(x.time) <= tMs);
  const after = preds.find((x) => Date.parse(x.time) > tMs);
  if (before && after) {
    const frac = (tMs - Date.parse(before.time)) / (Date.parse(after.time) - Date.parse(before.time));
    return before.height + (after.height - before.height) * (1 - Math.cos(Math.PI * frac)) / 2;
  }
  return (before || after)?.height ?? null;
}

function TideChart({ tide, stationName }: { tide: any; stationName: string }) {
  const W = 960, H = 390, x0 = 118, x1 = 930, y0 = 34, y1 = 322;
  const obs: any[] = tide?.observed || [];
  const preds: any[] = tide?.predictions || [];
  const unit = tide?.heightUnit || 'm';
  const centre = tide?.latestObserved ? Date.parse(tide.latestObserved.time)
    : tide?.when ? Date.parse(tide.when) : null;
  const tMin = centre ? centre - 18 * 3600000 : 0;
  const tMax = centre ? centre + 24 * 3600000 : 1;
  const inWindow = (x: any) => { const t = Date.parse(x.time); return t >= tMin && t <= tMax; };
  const obsWindow = centre ? obs.filter(inWindow) : obs;
  const allHeights = [...obsWindow, ...preds.filter(inWindow)].map((x) => x.height).filter(Number.isFinite);
  const hMin = allHeights.length ? Math.floor((Math.min(...allHeights, 0) - 0.3) * 2) / 2 : 0;
  const hMax = allHeights.length ? Math.ceil((Math.max(...allHeights, 1) + 0.3) * 2) / 2 : 4;
  const X = (t: number) => x0 + ((t - tMin) / Math.max(1, tMax - tMin)) * (x1 - x0);
  const Y = (h: number) => y1 - ((h - hMin) / Math.max(1, hMax - hMin)) * (y1 - y0);
  const obsLine = obsWindow.map((x) => `${X(Date.parse(x.time))},${Y(x.height)}`).join(' ');
  const obsArea = obsWindow.length
    ? `M ${X(Date.parse(obsWindow[0].time))} ${y1} L ${obsWindow.map((x) => `${X(Date.parse(x.time))} ${Y(x.height)}`).join(' L ')} L ${X(Date.parse(obsWindow[obsWindow.length - 1].time))} ${y1} Z`
    : '';
  const predPts: string[] = [];
  if (preds.length > 1) {
    const step = Math.max(1, Math.floor((tMax - tMin) / 160));
    for (let t = tMin; t <= tMax; t += step) {
      const h = interpPrediction(preds, t);
      if (h != null) predPts.push(`${X(t)},${Y(h)}`);
    }
  }
  const latest = tide?.latestObserved;
  const marks = [];
  for (let h = Math.ceil(hMin); h <= hMax; h += 1) marks.push(h);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" className="w-full"
      aria-label={latest
        ? `Tide staff for ${stationName}: observed ${fmtHeight(latest.height, unit)} at ${fmtLocal(latest.time)}, gap ${tide.gap == null ? 'unknown' : `${tide.gap} ${unit}`}`
        : 'Tide staff, no observed waterline loaded'}>
      <defs>
        <linearGradient id="staff-timber" x1="0" x2="1">
          <stop offset="0%" stopColor="var(--ts-timber)" /><stop offset="55%" stopColor="var(--ts-timber-dark)" /><stop offset="100%" stopColor="var(--ts-timber)" />
        </linearGradient>
        <linearGradient id="staff-water" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--ts-water-top)" /><stop offset="100%" stopColor={DEEP} />
        </linearGradient>
      </defs>
      <rect x="0" y="0" width={W} height={H} fill="var(--ts-chart-bg)" rx="14" />
      <rect x={x0 - 74} y="14" width="62" height={y1 - 4} fill="url(#staff-timber)" rx="5" />
      {marks.map((h) => (
        <g key={h}>
          <line x1={x0} x2={x1} y1={Y(h)} y2={Y(h)} stroke="var(--ts-grid)" strokeDasharray="3 5" />
          <text x={x0 - 43} y={Y(h) + 4} fontSize="12.5" fontWeight="800" textAnchor="middle" fill="var(--ts-enamel)">{h} {unit}</text>
          <line x1={x0 - 18} x2={x0 - 4} y1={Y(h)} y2={Y(h)} stroke="var(--ts-enamel)" strokeWidth="2.5" />
        </g>
      ))}
      <text x={x0 - 43} y={y1 + 26} fontSize="12" fontWeight="900" textAnchor="middle" fill="var(--ts-timber-dark)">TIDE</text>
      <text x={x0 - 43} y={y1 + 42} fontSize="12" fontWeight="900" textAnchor="middle" fill="var(--ts-timber-dark)">STAFF</text>
      {obsArea && <path d={obsArea} fill="url(#staff-water)" opacity="0.88" />}
      {predPts.length > 1 && (
        <polyline points={predPts.join(' ')} fill="none" stroke={DEEP} strokeWidth="2.6" strokeDasharray="8 6" />
      )}
      {obsWindow.length > 1 && <polyline points={obsLine} fill="none" stroke="var(--ts-ink-deep)" strokeWidth="3.2" />}
      {preds.filter((p) => Date.parse(p.time) >= tMin && Date.parse(p.time) <= tMax).slice(0, 8).map((p) => (
        <g key={p.time + p.type}>
          <circle cx={X(Date.parse(p.time))} cy={Y(p.height)} r="5" fill="var(--ts-dot)" stroke={DEEP} strokeWidth="2.5" />
          <text x={X(Date.parse(p.time))} y={Y(p.height) + (p.type === 'high' ? -14 : 24)}
            fontSize="12.5" fontWeight="800" textAnchor="middle" fill="var(--ts-ink-deep)"
            stroke="var(--ts-chart-bg)" strokeWidth="3.5" paintOrder="stroke">
            {p.type === 'high' ? 'High' : 'Low'} {fmtHeight(p.height, unit)}
          </text>
        </g>
      ))}
      {latest && (
        <g>
          <line x1={X(Date.parse(latest.time))} x2={X(Date.parse(latest.time))} y1={y0} y2={y1} stroke={RED} strokeWidth="2" />
          <circle cx={X(Date.parse(latest.time))} cy={Y(latest.height)} r="6.5" fill={RED} stroke="var(--ts-dot)" strokeWidth="2" />
          <text x={X(Date.parse(latest.time))} y={y0 - 10} fontSize="13" fontWeight="900" textAnchor="middle" fill={RED}>
            Latest {fmtLocal(latest.time)}
          </text>
        </g>
      )}
      {!latest && (
        <text x={(x0 + x1) / 2} y={(y0 + y1) / 2} fontSize="19" fontWeight="800" textAnchor="middle" fill="var(--ts-axis)">
          {tide ? 'No observed waterline from NOAA for this window' : 'Choose a NOAA station — no waterline invented'}
        </text>
      )}
      <g fontSize="13" fontWeight="800" fill="var(--ts-ink-deep)">
        <line x1={x1 - 250} x2={x1 - 214} y1="24" y2="24" stroke="var(--ts-ink-deep)" strokeWidth="3.2" />
        <text x={x1 - 206} y="28">Observed</text>
        <line x1={x1 - 118} x2={x1 - 82} y1="24" y2="24" stroke={DEEP} strokeWidth="2.6" strokeDasharray="8 6" />
        <text x={x1 - 74} y="28">Predicted</text>
      </g>
      <text x={x0} y={H - 12} fontSize="12" fill="var(--ts-axis)">
        Heights {unit}, datum MLLW · times shown in your timezone · dashed line interpolates NOAA high/low extremes
      </text>
    </svg>
  );
}

export function TideStaff() {
  const [board, setBoard] = useState<any>(null);
  const [loadError, setLoadError] = useState('');
  const [tab, setTab] = useState<Tab>('Tides');
  const [busy, setBusy] = useState(false);
  const [confirmKey, setConfirmKey] = useState('');
  const [fetching, setFetching] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [station, setStation] = useState({ id: '', name: '', units: 'metric' });
  const [tide, setTide] = useState<any>(null);
  const [tideError, setTideError] = useState('');
  const [directory, setDirectory] = useState<any>(null);
  const [dirState, setDirState] = useState('');
  const [dirQuery, setDirQuery] = useState('');
  const [coords, setCoords] = useState({ lat: '', lon: '' });
  const [forecast, setForecast] = useState<any>(null);
  const [surf, setSurf] = useState<any>(null);
  const [buoyId, setBuoyId] = useState('');
  const [buoy, setBuoy] = useState<any>(null);
  const [waveForm, setWaveForm] = useState({ height: '', period: '', wind: '' });
  const [wave, setWave] = useState<any>(null);
  const [salinityText, setSalinityText] = useState('');
  const [salinity, setSalinity] = useState<any>(null);
  const [bbox, setBbox] = useState({ lat: '', lon: '', span: '0.5' });
  const [vessels, setVessels] = useState<any>(null);
  const [spotForm, setSpotForm] = useState({ name: '', kind: 'surf', lat: '', lon: '', stationId: '', notes: '' });
  const [sessionForm, setSessionForm] = useState({ spotId: '', date: '', waveHeightM: '', waterTempC: '', conditions: '', rating: '4', notes: '' });
  const [alertForm, setAlertForm] = useState({ stationId: '', stationName: '', tideType: 'both', leadMinutes: '60', label: '' });
  const [alertCheck, setAlertCheck] = useState<any>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try { setBoard(await run('staff-board')); }
    catch (e: any) { setLoadError(humaniseStaffError(e)); }
  }, []);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STATION_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        if (p.id) { setStation({ id: p.id, name: p.name || '', units: p.units || 'metric' }); setAlertForm((f) => ({ ...f, stationId: p.id, stationName: p.name || '' })); }
      }
    } catch { /* no saved station */ }
    void load();
  }, [load]);

  const dirty = Boolean(
    spotForm.name || spotForm.lat || spotForm.lon || spotForm.stationId || spotForm.notes
    || sessionForm.date || sessionForm.waveHeightM || sessionForm.waterTempC
    || sessionForm.conditions || sessionForm.notes || sessionForm.rating !== '4'
    || alertForm.label || alertForm.leadMinutes !== '60'
    || waveForm.height || waveForm.period || waveForm.wind || salinityText);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const act = async (fn: () => Promise<any>, note?: string) => {
    setBusy(true); setError('');
    try {
      const r = await fn();
      if (r?.note) setNotice(r.note); else if (note) setNotice(note);
      if (r?.board) setBoard(r.board); else await load();
      return r;
    } catch (e: any) { setError(humaniseStaffError(e)); return null; }
    finally { setBusy(false); }
  };
  const external = async (label: string, fn: () => Promise<any>, set: (v: any) => void, unavailable: string) => {
    setBusy(true); setError(''); setFetching(label);
    try { set(await fn()); }
    catch { set({ unavailable }); }
    finally { setBusy(false); setFetching(''); }
  };

  if (!board) return <p role={loadError ? 'alert' : 'status'} className="p-4 text-sm">{loadError || 'Raising the tide staff…'}</p>;

  const panel = 'rounded-2xl border border-[color:var(--ts-line)] bg-[color:var(--ts-card)] p-4 shadow-[var(--ts-shadow)]';
  const input = 'w-full min-h-11 rounded-xl border border-[color:var(--ts-line-2)] bg-[color:var(--ts-field)] px-3 py-2 text-sm text-[color:var(--ts-ink)] placeholder:text-[color:color-mix(in_srgb,var(--ts-ink)_40%,transparent)]';
  const primary = 'min-h-11 rounded-full px-5 py-2.5 text-[15px] font-extrabold text-white disabled:opacity-50';
  const ghost = 'min-h-11 rounded-full border-2 border-[color:color-mix(in_srgb,var(--ts-timber-edge)_50%,transparent)] px-4 py-2 text-sm font-extrabold text-[color:var(--ts-ink)] disabled:opacity-50';
  const unit = tide?.heightUnit || (station.units === 'english' ? 'ft' : 'm');
  const nextCheck = alertCheck?.alerts?.filter((a: any) => a.notifyAt)
    ?.sort((a: any, b: any) => String(a.notifyAt).localeCompare(String(b.notifyAt)))[0];

  const fetchTide = async (id: string, name: string, units: string) => {
    setBusy(true); setError(''); setTideError(''); setFetching('tide from NOAA CO-OPS');
    try {
      const r = await run('staff-tide', { stationId: id, units });
      setTide(r);
      try { localStorage.setItem(STATION_KEY, JSON.stringify({ id, name, units })); } catch { /* storage off */ }
      setNotice(`NOAA tide read for station ${id}${name ? ` (${name})` : ''} · fetched ${fmtLocal(r.fetchedAt)}.`);
    } catch {
      setTide(null);
      setTideError('NOAA tide data unreachable from this server — no waterline or prediction shown in its place.');
    } finally { setBusy(false); setFetching(''); }
  };

  // Deletes ask on the page first: one press opens the ask, the second deletes.
  const deleteAsk = (key: string, question: string, onDelete: () => void) => (
    confirmKey === key ? (
      <span role="alertdialog" aria-label={question} className="ml-auto flex flex-wrap items-center gap-2 font-semibold">
        {question}
        <button type="button" disabled={busy} className="min-h-11 rounded-full px-4 py-2 text-[12.5px] font-extrabold text-white"
          style={{ backgroundColor: RED }} onClick={() => { setConfirmKey(''); onDelete(); }}>Delete</button>
        <button type="button" className="min-h-11 px-2 text-[12.5px] font-extrabold underline" onClick={() => setConfirmKey('')}>Keep</button>
      </span>
    ) : (
      <button type="button" disabled={busy} className="ml-auto min-h-11 px-2 text-[12.5px] font-extrabold underline"
        onClick={() => setConfirmKey(key)}>Delete</button>
    )
  );

  return (
    <section aria-label="Ocean The Tide Staff" className="ts-root rounded-[24px] bg-[color:var(--ts-bg)] p-3 text-[color:var(--ts-ink)] sm:p-5"
      style={{ backgroundImage: 'repeating-linear-gradient(0deg, var(--ts-paper-rule) 0 1px, transparent 1px 26px)' }}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <nav aria-label="Tide Staff rooms" className="no-scrollbar flex max-w-full flex-nowrap gap-1 overflow-x-auto pb-1">
          {TABS.map((t) => (
            <button key={t} type="button" onClick={() => setTab(t)} aria-current={tab === t ? 'page' : undefined}
              className={`relative inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full px-4 py-2 text-[14.5px] font-extrabold transition-colors ${tab === t ? 'text-[color:var(--ts-on-deep)]' : 'text-[color:var(--ts-ink)] opacity-75 hover:opacity-100'}`}>
              {/* The deep-water band rises behind the chosen room. */}
              {tab === t && (
                <motion.span layoutId="ts-room-pill" aria-hidden className="absolute inset-0 rounded-full bg-[color:var(--ts-deep)]"
                  transition={{ type: 'spring', stiffness: 520, damping: 38 }} />
              )}
              <span className="relative">{t}</span>
            </button>
          ))}
        </nav>
        <span className="ml-auto text-[13px] font-bold opacity-80">
          {board.counts.spots} spots · {board.counts.sessions} sessions · {board.counts.alertsEnabled}/{board.counts.alerts} alerts on
          {tide?.latestObserved ? ` · observed ${fmtHeight(tide.latestObserved.height, unit)}` : ''}
        </span>
      </div>
      {notice && !error && <p role="status" className="mt-3 rounded-xl border border-[color:var(--ts-line)] bg-[color:var(--ts-card)] px-4 py-2.5 text-sm font-semibold">{notice}</p>}
      {error && <p role="alert" className="mt-3 rounded-xl border-2 border-[color:color-mix(in_srgb,var(--ts-timber-edge)_60%,transparent)] bg-[color:var(--ts-card)] px-4 py-2.5 text-sm font-semibold">{error}</p>}
      {fetching && <p role="status" className="mt-3 text-sm font-bold">Fetching {fetching}…</p>}
      {Array.isArray(board.legacyReconciled) && board.legacyReconciled.length > 0 && (
        <p role="status" className="mt-3 rounded-xl border border-[color:var(--ts-line)] bg-[color:var(--ts-card)] px-4 py-2.5 text-sm font-semibold">
          {board.legacyReconciled.length} legacy record issue(s) reconciled for display — stored records were not rewritten: {board.legacyReconciled.slice(0, 3).join('; ')}
        </p>
      )}

      <AnimatePresence mode="wait" initial={false}>
      <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
        transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
      {tab === 'Tides' && (
        <div className="mt-4 space-y-4">
          <div className={panel}>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h3 className="text-[20px] font-black">{station.name || (station.id ? `Station ${station.id}` : 'No station chosen')} — tide height</h3>
                {tide?.latestObserved ? (
                  <p className="text-[15px]">
                    <strong className="text-[34px] font-black leading-none">{fmtHeight(tide.latestObserved.height, unit)}</strong>{' '}
                    observed at {fmtLocal(tide.latestObserved.time)} · NOAA CO-OPS · station {tide.stationId}
                    {tide.gap != null && tide.predictedAtLatest != null && (
                      <> · <strong>{Math.abs(tide.gap)} {unit} {tide.gap >= 0 ? 'above' : 'below'} prediction</strong>
                      {' '}(predicted {fmtHeight(tide.predictedAtLatest, unit)}, interpolated)</>
                    )}
                  </p>
                ) : (
                  <p className="text-sm opacity-75">Waterline rises only to a NOAA observed reading. Nothing is plotted until a station read succeeds.</p>
                )}
              </div>
              <p className="flex gap-2 text-[13px] font-extrabold">
                <span className="rounded-full bg-[color:var(--ts-water-soft)] px-3 py-2">Next high {tide?.nextHigh ? `${fmtHeight(tide.nextHigh.height, unit)} · ${fmtLocal(tide.nextHigh.time)}` : '—'}</span>
                <span className="rounded-full bg-[color:var(--ts-water-soft)] px-3 py-2">Next low {tide?.nextLow ? `${fmtHeight(tide.nextLow.height, unit)} · ${fmtLocal(tide.nextLow.time)}` : '—'}</span>
              </p>
            </div>
            <div className="mt-3 overflow-hidden rounded-2xl border border-[color:var(--ts-line)]">
              <TideChart tide={tide} stationName={station.name || station.id || 'chosen station'} />
            </div>
            {tideError && <p role="alert" className="mt-3 rounded-xl border-2 px-4 py-2.5 text-sm font-extrabold" style={{ borderColor: RED }}>{tideError}</p>}
            {tide && <p className="mt-2 text-[12px] opacity-65">{tide.basis} {tide.note}</p>}
          </div>

          <div className="grid items-start gap-4 lg:grid-cols-2">
            <form className={panel} onSubmit={async (e) => {
              e.preventDefault();
              if (!station.id.trim()) { setError('Enter a NOAA station ID, or pick one from the directory.'); return; }
              await fetchTide(station.id.trim(), station.name.trim(), station.units);
            }}>
              <h3 className="text-[17px] font-black">NOAA station</h3>
              <p className="text-[12.5px] opacity-70">Saved on this device only. Example from the dossier: Boston 8443970 — entered by you, never assumed.</p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <input aria-label="NOAA station ID" required className={input} value={station.id}
                  onChange={(e) => setStation({ ...station, id: e.target.value })} placeholder="Station ID" />
                <input aria-label="Station name" className={input} value={station.name}
                  onChange={(e) => setStation({ ...station, name: e.target.value })} placeholder="Station name (your label)" />
                <select aria-label="Height units" className={input} value={station.units}
                  onChange={(e) => setStation({ ...station, units: e.target.value })}>
                  <option value="metric">Metric (m)</option>
                  <option value="english">English (ft)</option>
                </select>
              </div>
              <button type="submit" disabled={busy} className={`${primary} mt-3`} style={{ backgroundColor: RED }}>Read tide</button>
              {board.spots.filter((s: any) => s.stationId).length > 0 && (
                <p className="mt-3 flex flex-wrap gap-2">
                  {board.spots.filter((s: any) => s.stationId).map((s: any) => (
                    <button key={s.id} type="button" disabled={busy} className={ghost}
                      onClick={() => { setStation({ ...station, id: s.stationId, name: s.name }); void fetchTide(s.stationId, s.name, station.units); }}>
                      {s.name} · {s.stationId}
                    </button>
                  ))}
                </p>
              )}
            </form>

            <div className={panel}>
              <h3 className="text-[17px] font-black">Station directory</h3>
              <p className="text-[12.5px] opacity-70">NOAA MDAPI tide-prediction stations by state, fetched on request. Distances are not claimed — pick by name/coordinates.</p>
              <form className="mt-2 flex gap-2" onSubmit={async (e) => {
                e.preventDefault();
                await external('station directory from NOAA MDAPI',
                  () => run('noaa-stations', { state: dirState.trim().toUpperCase() || undefined, type: 'tidepredictions' }),
                  setDirectory, 'NOAA station directory unreachable from this server');
              }}>
                <input aria-label="Directory state" className={input} value={dirState}
                  onChange={(e) => setDirState(e.target.value)} placeholder="State, e.g. MA" maxLength={2} />
                <button type="submit" disabled={busy} className={ghost}>Fetch stations</button>
              </form>
              {directory?.unavailable && <p className="mt-2 text-sm font-bold">Directory unavailable: {directory.unavailable}.</p>}
              {directory?.stations && (
                <>
                  <input aria-label="Search stations" className={`${input} mt-2`} value={dirQuery}
                    onChange={(e) => setDirQuery(e.target.value)} placeholder={`Search ${directory.count} stations`} />
                  <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto">
                    {directory.stations
                      .filter((s: any) => `${s.name} ${s.id} ${s.state}`.toLowerCase().includes(dirQuery.toLowerCase()))
                      .slice(0, 30)
                      .map((s: any) => (
                        <li key={s.id}>
                          <button type="button" disabled={busy}
                            className="flex min-h-11 w-full items-center gap-2 rounded-lg bg-[color:var(--ts-row)] px-3 py-1.5 text-left text-[13.5px]"
                            onClick={() => { setStation({ ...station, id: s.id, name: s.name }); void fetchTide(s.id, s.name, station.units); }}>
                            <strong>{s.name}</strong>
                            <span className="opacity-65">{s.state} · {s.id} · {s.latitude}, {s.longitude}</span>
                          </button>
                        </li>
                      ))}
                  </ul>
                  <p className="mt-1 text-[12px] opacity-65">Source NOAA MDAPI · showing up to 30 matches.</p>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'Waves & Water' && (
        <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
          <div className={panel}>
            <h3 className="text-[18px] font-black">Marine forecast</h3>
            <p className="text-[12.5px] opacity-70">Open-Meteo Marine hourly wave/swell/SST at coordinates you enter or a saved spot. Forecast, not observation.</p>
            <form className="mt-2 grid grid-cols-2 gap-2" onSubmit={async (e) => {
              e.preventDefault();
              await external('marine forecast from Open-Meteo',
                () => run('marine-forecast', { lat: Number(coords.lat), lon: Number(coords.lon), hours: 48 }),
                setForecast, 'Open-Meteo Marine unreachable from this server');
            }}>
              <input aria-label="Forecast latitude" type="number" step="any" required className={input} value={coords.lat}
                onChange={(e) => setCoords({ ...coords, lat: e.target.value })} placeholder="Latitude" />
              <input aria-label="Forecast longitude" type="number" step="any" required className={input} value={coords.lon}
                onChange={(e) => setCoords({ ...coords, lon: e.target.value })} placeholder="Longitude" />
              <button type="submit" disabled={busy} className={`${primary} col-span-2`} style={{ backgroundColor: RED }}>Fetch marine forecast</button>
            </form>
            {board.spots.filter((s: any) => s.lat != null && s.lon != null).length > 0 && (
              <p className="mt-2 flex flex-wrap gap-2">
                {board.spots.filter((s: any) => s.lat != null && s.lon != null).map((s: any) => (
                  <button key={s.id} type="button" className={ghost}
                    onClick={() => setCoords({ lat: String(s.lat), lon: String(s.lon) })}>
                    Use {s.name}
                  </button>
                ))}
              </p>
            )}
            {forecast?.unavailable && <p className="mt-3 text-sm font-bold">Forecast unavailable: {forecast.unavailable}. No waves invented.</p>}
            {forecast?.series && (
              <div className="mt-3">
                <p className="text-[14px]"><strong>Peak wave {forecast.peakWaveHeight ?? '—'} m</strong> over {forecast.hours} forecast hours ·
                  first hour wave {forecast.series[0]?.waveHeight ?? '—'} m · period {forecast.series[0]?.wavePeriod ?? '—'} s ·
                  SST {forecast.series.find((x: any) => x.seaSurfaceTemp != null)?.seaSurfaceTemp ?? '—'} °C · source Open-Meteo Marine</p>
                <svg viewBox="0 0 640 150" className="mt-2 w-full" role="img" aria-label="Forecast wave height series">
                  {forecast.series.map((x: any, i: number) => {
                    const max = Math.max(0.5, forecast.peakWaveHeight || 0.5);
                    const h = x.waveHeight == null ? 0 : (x.waveHeight / max) * 118;
                    return <rect key={x.time} x={8 + i * 13} y={132 - h} width="9" height={h} rx="2" fill={DEEP} opacity="0.82" />;
                  })}
                  <text x="8" y="148" fontSize="11" fill="var(--ts-axis)">Hourly forecast wave height (m), GMT series as returned</text>
                </svg>
              </div>
            )}
            <div className="mt-4 border-t border-[color:var(--ts-line)] pt-3">
              <h4 className="text-[15px] font-extrabold">Surf score</h4>
              <p className="text-[12.5px] opacity-70">Derived score from Open-Meteo swell/period/wind/chop at the 12:00 GMT forecast slice: 40% swell height (ideal ~2.5 m) + 30% period + 20% low wind + 10% low chop. A planning score, not a safety verdict. Missing swell or wind data earns no score — nothing is zero-filled.</p>
              <button type="button" disabled={busy || !coords.lat || !coords.lon} className={`${ghost} mt-2`}
                onClick={() => void external('surf score inputs from Open-Meteo',
                  () => run('surf-score', { lat: Number(coords.lat), lon: Number(coords.lon) }),
                  setSurf, 'Open-Meteo unreachable from this server')}>
                Score these coordinates
              </button>
              {surf?.unavailable && <p className="mt-2 text-sm font-bold">Surf score unavailable: {surf.unavailable}.</p>}
              {surf && !surf.unavailable && surf.score == null && (
                <p className="mt-2 text-sm font-bold">{surf.message || 'Surf score not computed — Open-Meteo returned no usable swell/wind data for these coordinates. No score is shown in place of missing data.'}</p>
              )}
              {surf && !surf.unavailable && surf.score != null && (
                <p className="mt-2 text-[14px]"><strong>{surf.score}/100 · {surf.rating}</strong> — swell {surf.components.swellHeightM} m @ {surf.components.swellPeriodS} s ·
                  wind-wave {surf.components.windWaveHeightM} m · wind {surf.components.windSpeedKmh} km/h · source Open-Meteo</p>
              )}
            </div>
          </div>

          <div className="space-y-4">
            <div className={panel}>
              <h3 className="text-[18px] font-black">NDBC buoy</h3>
              <p className="text-[12.5px] opacity-70">NOAA NDBC realtime observation for a buoy ID you enter. Missing fields stay missing.</p>
              <form className="mt-2 flex gap-2" onSubmit={async (e) => {
                e.preventDefault();
                await external('buoy observation from NOAA NDBC',
                  () => run('ndbc-buoy', { buoyId }), setBuoy, 'NOAA NDBC unreachable from this server');
              }}>
                <input aria-label="Buoy ID" required className={input} value={buoyId}
                  onChange={(e) => setBuoyId(e.target.value)} placeholder="Buoy ID" />
                <button type="submit" disabled={busy} className={ghost}>Read buoy</button>
              </form>
              {buoy?.unavailable && <p className="mt-2 text-sm font-bold">Buoy unavailable: {buoy.unavailable}.</p>}
              {buoy && !buoy.unavailable && (
                <p className="mt-2 text-[14px] leading-relaxed">
                  <strong>Buoy {buoy.buoyId}</strong> · observed {fmtLocal(buoy.observedAt)} · wave {buoy.waveHeightM ?? '—'} m ·
                  dominant period {buoy.dominantWavePeriodS ?? '—'} s · wind {buoy.windSpeedMs ?? '—'} m/s ·
                  water {buoy.waterTempC ?? '—'} °C · air {buoy.airTempC ?? '—'} °C · source NOAA NDBC
                </p>
              )}
            </div>
            <div className={panel}>
              <h3 className="text-[18px] font-black">Wave calculator</h3>
              <p className="text-[12.5px] opacity-70">Entered height/period only: wavelength 1.56·T², deep-water speed 1.56·T, energy density from height. Not a forecast.</p>
              <form className="mt-2 grid grid-cols-3 gap-2" onSubmit={async (e) => {
                e.preventDefault();
                const r = await act(() => run('waveAnalysis', {
                  waveHeightMeters: Number(waveForm.height), wavePeriodSeconds: Number(waveForm.period),
                  windSpeedKnots: waveForm.wind === '' ? undefined : Number(waveForm.wind),
                }));
                if (r) setWave(r);
              }}>
                <input aria-label="Wave height metres" type="number" step="any" min="0" required className={input} value={waveForm.height}
                  onChange={(e) => setWaveForm({ ...waveForm, height: e.target.value })} placeholder="Height m" />
                <input aria-label="Wave period seconds" type="number" step="any" min="0" required className={input} value={waveForm.period}
                  onChange={(e) => setWaveForm({ ...waveForm, period: e.target.value })} placeholder="Period s" />
                <input aria-label="Wind knots" type="number" step="any" className={input} value={waveForm.wind}
                  onChange={(e) => setWaveForm({ ...waveForm, wind: e.target.value })} placeholder="Wind kt" />
                <button type="submit" disabled={busy} className={`${ghost} col-span-3`}>Compute wave</button>
              </form>
              {wave && wave.status !== 'NOT_COMPUTED' && (
                <p className="mt-2 text-[14px]">Wavelength {wave.wavelength} · speed {wave.speed} · energy {wave.energyDensity} ·
                  sea state {wave.seaState}{wave.beaufortScale != null ? ` · Beaufort ${wave.beaufortScale}` : ''}. {wave.navigationAdvisory}</p>
              )}
              {wave?.status === 'NOT_COMPUTED' && <p className="mt-2 text-sm font-bold">{wave.message}</p>}
            </div>
            <div className={panel}>
              <h3 className="text-[18px] font-black">Salinity profile</h3>
              <p className="text-[12.5px] opacity-70">One reading per line: depth, salinity, temperature (temperature optional). Lines without depth+salinity are dropped, never defaulted; depth outside 0–11000 m or salinity outside 0–45 is dropped and named, never averaged.</p>
              <form className="mt-2" onSubmit={async (e) => {
                e.preventDefault();
                const readings = salinityText.split('\n').map((line) => {
                  const [depth, salinity, temperature] = line.split(/[,\s]+/).filter(Boolean);
                  return { depth: depth === undefined ? undefined : Number(depth), salinity: salinity === undefined ? undefined : Number(salinity), temperature: temperature === undefined ? undefined : Number(temperature) };
                });
                const r = await act(() => run('salinityProfile', { readings }));
                if (r) setSalinity(r);
              }}>
                <textarea aria-label="Salinity readings" className={`${input} min-h-24`} value={salinityText}
                  onChange={(e) => setSalinityText(e.target.value)} placeholder={'0, 30, 18\n10, 34, 12'} />
                <button type="submit" disabled={busy} className={`${ghost} mt-2`}>Build profile</button>
              </form>
              {salinity?.readings?.length > 0 && (
                <p className="mt-2 text-[14px]">{salinity.readings.length} readings · mean salinity {salinity.avgSalinity} ·
                  max depth {salinity.maxDepth} · halocline {salinity.haloclineDepth} · {salinity.waterMass}. {salinity.basis}</p>
              )}
              {salinity && salinity.readings?.length === 0 && <p className="mt-2 text-sm font-bold">{salinity.message}</p>}
            </div>
          </div>
        </div>
      )}

      {tab === 'Live Vessels' && (
        <div className={`${panel} mt-4`}>
          <h3 className="text-[19px] font-black">Live vessels (AIS)</h3>
          {!board.aisConfigured ? (
            <div className="mt-3 rounded-2xl border-2 border-dashed border-[color:var(--ts-line-2)] bg-[color:var(--ts-chart-bg)] p-5">
              <p className="text-[17px] font-extrabold">AIS feed not connected yet — live positions unavailable.</p>
              <p className="mt-1 text-sm opacity-80">
                No vessel count, dots, or sample traffic are shown. An operator can configure an AISHub
                contributor username on the server (<code>AISHUB_USERNAME</code>); credentials are never
                entered or stored in this lens.
              </p>
            </div>
          ) : (
            <>
              <p className="text-[12.5px] opacity-70">AISHub feed configured on the server. Fetch a bounding box around coordinates you enter; positions are as reported by AIS.</p>
              <form className="mt-2 grid grid-cols-3 gap-2" onSubmit={async (e) => {
                e.preventDefault();
                const lat = Number(bbox.lat), lon = Number(bbox.lon), span = Number(bbox.span) || 0.5;
                await external('vessels from AISHub',
                  () => run('ais-vessels', { latMin: lat - span, latMax: lat + span, lonMin: lon - span, lonMax: lon + span }),
                  setVessels, 'AISHub unreachable from this server');
              }}>
                <input aria-label="Vessel centre latitude" type="number" step="any" required className={input} value={bbox.lat}
                  onChange={(e) => setBbox({ ...bbox, lat: e.target.value })} placeholder="Centre latitude" />
                <input aria-label="Vessel centre longitude" type="number" step="any" required className={input} value={bbox.lon}
                  onChange={(e) => setBbox({ ...bbox, lon: e.target.value })} placeholder="Centre longitude" />
                <input aria-label="Vessel box span degrees" type="number" step="any" min="0.01" className={input} value={bbox.span}
                  onChange={(e) => setBbox({ ...bbox, span: e.target.value })} placeholder="Span °" />
                <button type="submit" disabled={busy} className={`${primary} col-span-3`} style={{ backgroundColor: RED }}>Fetch vessels</button>
              </form>
              {vessels?.unavailable && <p className="mt-3 text-sm font-bold">Vessels unavailable: {vessels.unavailable}.</p>}
              {vessels?.vessels && (
                <div className="mt-3">
                  <p className="font-extrabold">{vessels.count} vessels reported in the box · source AISHub</p>
                  {vessels.vessels.slice(0, 30).map((v: any) => (
                    <p key={v.mmsi} className="mt-1.5 rounded-lg bg-[color:var(--ts-row)] px-3 py-2 text-[13.5px]">
                      <strong>{v.name}</strong> · {v.type} · {v.lat}, {v.lon} · {v.speed} kn · course {v.heading}°
                      {v.destination ? ` · to ${v.destination}` : ''}{v.lastSeen ? ` · last seen ${v.lastSeen}` : ''}
                    </p>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {tab === 'Logbook' && (
        <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
          <div className={panel}>
            <h3 className="text-[18px] font-black">Spots ({board.counts.spots})</h3>
            {board.spots.length === 0 && <p className="mt-2 text-sm opacity-75">No spots yet. Add a harbour, break, dive site, or fishing mark you actually use.</p>}
            {board.spots.map((s: any) => (
              <p key={s.id} className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-[color:var(--ts-row)] px-3 py-2 text-[13.5px]">
                <strong>{s.name}</strong>
                <span className="opacity-70">{s.kind}{s.lat != null ? ` · ${s.lat}, ${s.lon}` : ' · no coordinates'}{s.stationId ? ` · station ${s.stationId}` : ''}</span>
                <span className="font-bold">{s.sessionCount} sessions</span>
                {s.notes && <span className="opacity-70">— {s.notes}</span>}
                {deleteAsk(`spot:${s.id}`, `Delete spot “${s.name}”? Its sessions stay, unassigned.`,
                  () => void act(() => run('spot-delete', { id: s.id }), `Spot “${s.name}” deleted — its sessions stay in the logbook, unassigned.`))}
              </p>
            ))}
            <form className="mt-4 border-t border-[color:var(--ts-line)] pt-3" onSubmit={async (e) => {
              e.preventDefault();
              const r = await act(async () => {
                const res = await run('spot-add', {
                  name: spotForm.name, kind: spotForm.kind,
                  lat: spotForm.lat === '' ? undefined : Number(spotForm.lat),
                  lon: spotForm.lon === '' ? undefined : Number(spotForm.lon),
                  stationId: spotForm.stationId || undefined, notes: spotForm.notes,
                });
                return { ...res, note: `Spot “${res.spot.name}” recorded (${res.spot.kind}).` };
              });
              if (r) setSpotForm({ name: '', kind: 'surf', lat: '', lon: '', stationId: '', notes: '' });
            }}>
              <div className="grid grid-cols-2 gap-2">
                <input aria-label="Spot name" required className={`${input} col-span-2`} value={spotForm.name}
                  onChange={(e) => setSpotForm({ ...spotForm, name: e.target.value })} placeholder="Spot name" />
                <select aria-label="Spot kind" className={input} value={spotForm.kind}
                  onChange={(e) => setSpotForm({ ...spotForm, kind: e.target.value })}>
                  {['surf', 'dive', 'fishing', 'swim', 'other'].map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
                <input aria-label="Spot station ID" className={input} value={spotForm.stationId}
                  onChange={(e) => setSpotForm({ ...spotForm, stationId: e.target.value })} placeholder="NOAA station ID" />
                <input aria-label="Spot latitude" type="number" step="any" className={input} value={spotForm.lat}
                  onChange={(e) => setSpotForm({ ...spotForm, lat: e.target.value })} placeholder="Latitude" />
                <input aria-label="Spot longitude" type="number" step="any" className={input} value={spotForm.lon}
                  onChange={(e) => setSpotForm({ ...spotForm, lon: e.target.value })} placeholder="Longitude" />
                <input aria-label="Spot notes" className={`${input} col-span-2`} value={spotForm.notes}
                  onChange={(e) => setSpotForm({ ...spotForm, notes: e.target.value })} placeholder="Notes" />
              </div>
              <button type="submit" disabled={busy} className={`${primary} mt-3`} style={{ backgroundColor: RED }}>Add spot</button>
            </form>
          </div>

          <div className={panel}>
            <h3 className="text-[18px] font-black">Sessions ({board.counts.sessions})</h3>
            <p className="text-[12.5px] opacity-70">
              {board.avgRating != null ? `Average rating ${board.avgRating}/5 across ${board.ratedCount} rated sessions.` : 'No rated sessions yet.'}
              {' '}Conditions are your record, not a feed.
            </p>
            {board.sessions.slice(0, 12).map((x: any) => (
              <p key={x.id} className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-[color:var(--ts-row)] px-3 py-2 text-[13.5px]">
                <strong>{x.spotName}</strong><span>{x.date}</span>
                {x.rating != null && <span>{'★'.repeat(x.rating)}{'☆'.repeat(5 - x.rating)}</span>}
                {x.waveHeightM != null && <span>wave {x.waveHeightM} m</span>}
                {x.waterTempC != null && <span>water {x.waterTempC} °C</span>}
                {x.conditions && <span className="opacity-70">{x.conditions}</span>}
                {x.notes && <span className="opacity-70">— {x.notes}</span>}
                {deleteAsk(`session:${x.id}`, `Delete the ${x.date} session at ${x.spotName}?`,
                  () => void act(() => run('session-delete', { id: x.id }), 'Session deleted.'))}
              </p>
            ))}
            <form className="mt-4 border-t border-[color:var(--ts-line)] pt-3" onSubmit={async (e) => {
              e.preventDefault();
              const spotId = sessionForm.spotId || board.spots[0]?.id;
              if (!spotId) { setError('Add a spot first.'); return; }
              const r = await act(async () => {
                const res = await run('session-log', {
                  spotId, date: sessionForm.date || undefined,
                  waveHeightM: sessionForm.waveHeightM === '' ? undefined : Number(sessionForm.waveHeightM),
                  waterTempC: sessionForm.waterTempC === '' ? undefined : Number(sessionForm.waterTempC),
                  conditions: sessionForm.conditions, rating: Number(sessionForm.rating), notes: sessionForm.notes,
                });
                return { ...res, note: `Session at ${res.session.spotName} logged for ${res.session.date}.` };
              });
              if (r) setSessionForm({ spotId: '', date: '', waveHeightM: '', waterTempC: '', conditions: '', rating: '4', notes: '' });
            }}>
              <div className="grid grid-cols-2 gap-2">
                <select aria-label="Session spot" className={input} value={sessionForm.spotId}
                  onChange={(e) => setSessionForm({ ...sessionForm, spotId: e.target.value })}>
                  <option value="">First spot</option>
                  {board.spots.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <input aria-label="Session date" type="date" className={input} value={sessionForm.date}
                  onChange={(e) => setSessionForm({ ...sessionForm, date: e.target.value })} />
                <input aria-label="Session wave height" type="number" step="any" className={input} value={sessionForm.waveHeightM}
                  onChange={(e) => setSessionForm({ ...sessionForm, waveHeightM: e.target.value })} placeholder="Wave m (observed)" />
                <input aria-label="Session water temperature" type="number" step="any" className={input} value={sessionForm.waterTempC}
                  onChange={(e) => setSessionForm({ ...sessionForm, waterTempC: e.target.value })} placeholder="Water °C" />
                <input aria-label="Session conditions" className={input} value={sessionForm.conditions}
                  onChange={(e) => setSessionForm({ ...sessionForm, conditions: e.target.value })} placeholder="Conditions" />
                <label className="text-[13px] font-extrabold">Rating 1–5
                  <input aria-label="Session rating" type="number" min="1" max="5" className={`${input} mt-1`} value={sessionForm.rating}
                    onChange={(e) => setSessionForm({ ...sessionForm, rating: e.target.value })} />
                </label>
                <input aria-label="Session notes" className={`${input} col-span-2`} value={sessionForm.notes}
                  onChange={(e) => setSessionForm({ ...sessionForm, notes: e.target.value })} placeholder="Notes" />
              </div>
              <button type="submit" disabled={busy} className={`${ghost} mt-3`}>Log session</button>
            </form>
            <div className="mt-5 border-t border-[color:var(--ts-line)] pt-3">
              <h4 className="text-[15px] font-extrabold">Export / import logbook</h4>
              <p className="mt-2 flex flex-wrap gap-2">
                <button type="button" disabled={busy} className={ghost}
                  onClick={async () => {
                    const r = await act(() => run('staff-export'));
                    if (r) {
                      const url = URL.createObjectURL(new Blob([r.content], { type: 'application/json' }));
                      const a = document.createElement('a'); a.href = url; a.download = r.filename; a.click();
                      URL.revokeObjectURL(url);
                    }
                  }}>
                  Export logbook JSON
                </button>
                {(['csv', 'gpx'] as const).map((format) => (
                  <button key={format} type="button" disabled={busy} className={ghost}
                    onClick={async () => {
                      const r = await act(() => run('session-export', { format }));
                      if (r) {
                        const url = URL.createObjectURL(new Blob([r.content], { type: r.mimeType }));
                        const a = document.createElement('a'); a.href = url; a.download = r.filename; a.click();
                        URL.revokeObjectURL(url);
                        setNotice(`Sessions exported as ${format.toUpperCase()} (${r.count} rows${r.skipped ? `, ${r.skipped} without coordinates skipped` : ''}).`);
                      }
                    }}>
                    Sessions {format.toUpperCase()}
                  </button>
                ))}
                <button type="button" disabled={busy} className={ghost} onClick={() => fileRef.current?.click()}>Import logbook JSON</button>
                <input ref={fileRef} type="file" accept="application/json" aria-label="Import logbook JSON file" className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0]; if (!file) return;
                    await act(async () => run('staff-import', { content: await file.text() }));
                    e.target.value = '';
                  }} />
              </p>
            </div>
          </div>
        </div>
      )}

      {tab === 'Alerts' && (
        <div className="mt-4 space-y-4">
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <div className={panel}>
              <h3 className="text-[18px] font-black">Tide alerts ({board.counts.alertsEnabled} on)</h3>
              <p className="text-[12.5px] opacity-70">
                An alert is a saved rule. Checking re-reads NOAA predictions and computes the notify time;
                nothing is pushed to your phone from here — add the window to Calendar if you want a reminder there.
              </p>
              {board.alerts.length === 0 && <p className="mt-2 text-sm opacity-75">No alerts yet. Set one for a station you launch from.</p>}
              {board.alerts.map((a: any) => (
                <p key={a.id} className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-[color:var(--ts-row)] px-3 py-2 text-[13.5px]">
                  <strong>{a.stationName}</strong>
                  <span className="opacity-70">{a.tideType} tide · {a.leadMinutes} min before · station {a.stationId}{a.label ? ` · ${a.label}` : ''}</span>
                  <button type="button" disabled={busy} aria-pressed={a.enabled}
                    className="ml-auto min-h-11 rounded-full px-4 py-2 text-[13px] font-extrabold text-white"
                    style={{ backgroundColor: a.enabled ? RED : 'var(--ts-off)' }}
                    onClick={() => void act(() => run('staff-alert-toggle', { id: a.id, enabled: !a.enabled }))}>
                    {a.enabled ? 'On' : 'Off'}
                  </button>
                  {deleteAsk(`alert:${a.id}`, `Delete the alert for ${a.stationName}?`,
                    () => void act(() => run('tide-alert-delete', { id: a.id }), `Alert for ${a.stationName} deleted.`))}
                </p>
              ))}
              <button type="button" disabled={busy || board.counts.alertsEnabled === 0}
                className={`${primary} mt-4`} style={{ backgroundColor: RED }}
                onClick={() => void external('alert check from NOAA predictions',
                  () => run('tide-alerts-check', {}), setAlertCheck,
                  'NOAA predictions unreachable from this server')}>
                Check alerts against NOAA
              </button>
              {alertCheck?.unavailable && <p className="mt-2 text-sm font-bold">Alert check unavailable: {alertCheck.unavailable}.</p>}
              {alertCheck?.alerts && (
                <div className="mt-3">
                  <p className="text-[12.5px] opacity-70">Checked {fmtLocal(alertCheck.checkedAt)} · predictions GMT from NOAA, shown in your timezone.</p>
                  {alertCheck.alerts.map((a: any) => (
                    <div key={a.alertId} className="mt-2 rounded-xl bg-[color:var(--ts-row)] px-3 py-2 text-[13.5px]">
                      {a.nextTide ? (
                        <>
                          <p><strong>{a.stationName}</strong> · next {a.nextTide.type} tide {a.nextTide.height} m at {fmtLocal(a.nextTide.time)} ·
                            notify {fmtLocal(a.notifyAt)}{a.due ? ' · due now' : ` · in ${a.minutesUntilNotify} min`}</p>
                          <button type="button" disabled={busy} className={`${ghost} mt-2`}
                            onClick={() => void act(() => run('staff-calendar', {
                              title: `${a.nextTide.type === 'high' ? 'High' : 'Low'} tide ${a.stationName}`,
                              start: a.notifyAt, end: a.nextTide.time,
                              description: `Ocean The Tide Staff: ${a.nextTide.type} tide ${a.nextTide.height} m at ${a.nextTide.time} (NOAA prediction GMT, checked ${alertCheck.checkedAt}). Re-check before launching.`,
                            }))}>
                            Add window to Calendar
                          </button>
                        </>
                      ) : (
                        <p><strong>{a.stationName}</strong> · next tide unavailable from NOAA right now — no time invented.</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
            <form className={panel} onSubmit={async (e) => {
              e.preventDefault();
              const r = await act(async () => {
                const res = await run('tide-alert-add', {
                  stationId: alertForm.stationId, stationName: alertForm.stationName || alertForm.stationId,
                  tideType: alertForm.tideType, leadMinutes: Number(alertForm.leadMinutes), label: alertForm.label,
                });
                return { ...res, note: `Tide alert on for ${res.alert.stationName} (${res.alert.tideType}, ${res.alert.leadMinutes} min before). Check it against NOAA to read the next window.` };
              });
              if (r) setAlertForm({ stationId: station.id, stationName: station.name, tideType: 'both', leadMinutes: '60', label: '' });
            }}>
              <h3 className="text-[18px] font-black">Set tide alert</h3>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <input aria-label="Alert station ID" required className={input} value={alertForm.stationId}
                  onChange={(e) => setAlertForm({ ...alertForm, stationId: e.target.value })} placeholder="NOAA station ID" />
                <input aria-label="Alert station name" className={input} value={alertForm.stationName}
                  onChange={(e) => setAlertForm({ ...alertForm, stationName: e.target.value })} placeholder="Station name" />
                <select aria-label="Alert tide type" className={input} value={alertForm.tideType}
                  onChange={(e) => setAlertForm({ ...alertForm, tideType: e.target.value })}>
                  <option value="both">High and low</option>
                  <option value="high">High only</option>
                  <option value="low">Low only</option>
                </select>
                <label className="text-[13px] font-extrabold">Lead minutes
                  <input aria-label="Alert lead minutes" type="number" min="0" max="720" className={`${input} mt-1`} value={alertForm.leadMinutes}
                    onChange={(e) => setAlertForm({ ...alertForm, leadMinutes: e.target.value })} />
                </label>
                <input aria-label="Alert label" className={`${input} col-span-2`} value={alertForm.label}
                  onChange={(e) => setAlertForm({ ...alertForm, label: e.target.value })} placeholder="Label, e.g. launch window" />
              </div>
              <button type="submit" disabled={busy} className={`${primary} mt-3`} style={{ backgroundColor: RED }}>Set tide alert</button>
            </form>
          </div>
          <p className="rounded-2xl border border-[color:var(--ts-line)] bg-[color:var(--ts-card)] px-4 py-3 text-[15px] font-bold">
            {nextCheck
              ? <>Next: {nextCheck.nextTide.type} tide at {fmtLocal(nextCheck.nextTide.time)} ({nextCheck.stationName}) · notify {fmtLocal(nextCheck.notifyAt)} — from the NOAA check above, re-check before launching.</>
              : <>Next window unknown until alerts are checked against NOAA — no launch window is guessed here.</>}
          </p>
        </div>
      )}

      </motion.div>
      </AnimatePresence>

      <footer className="mt-4 flex flex-wrap justify-between gap-2 border-t border-[color:var(--ts-line)] pt-3 text-[12.5px] font-semibold opacity-85">
        <span>Calendar tide windows in Alerts · Files via logbook export · Earth/Sky link-only, not counted</span>
        <span>{board.note}</span>
      </footer>
      <p className="mt-1 text-[12px] opacity-65">
        Not here, named: map of spots, marine-ecosystem health score (count-based verdict dropped),
        NWS marine-alert feed ingest, Wikipedia panel, realtime/insights furniture (old panels unmounted,
        spots/sessions/alerts preserved); manifest label held for the Home pass.
      </p>
    </section>
  );
}
