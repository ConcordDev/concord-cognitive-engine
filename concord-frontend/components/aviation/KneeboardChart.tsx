'use client';

/**
 * Aviation — The Kneeboard Chart.
 * Sectional-style schematic chart drawn only from saved flight plans
 * whose endpoint coordinates came from a named source. A route line
 * appears only when a flight plan is saved; drafts and unsourced plans
 * draw nothing, and no airspace, TFR, terrain, or aircraft position is
 * ever invented. Briefing weather is aviationweather.gov raw reports
 * with source + report time, or plain unavailable. Filing records are
 * rehearsals — nothing is filed with ATC. Currency is a labelled
 * simplified day-count model, not a legal determination. W&B checks
 * only against recorded limits; missing limits cannot pass.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  CalendarPlus, CloudSun, Download, Gauge, Map as MapIcon, Plane,
  Radar, Route, Scale, Search, ShieldAlert, Trash2, Upload, Wind,
} from 'lucide-react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import { AviationTools } from './AviationTools';
import './kneeboard.css';

export const ROOMS = [
  ['chart', 'Chart'], ['briefing', 'Briefing'], ['aircraft', 'Aircraft'],
  ['logbook', 'Logbook'], ['currency', 'Currency'], ['traffic', 'Traffic'],
  ['tools', 'Flight bag'],
] as const;
export type Room = (typeof ROOMS)[number][0];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Rec = Record<string, any>;
interface Board {
  basis: string; safety: string; counts: Rec;
  plans: Rec[]; routeLines: Rec[]; aircraft: Rec[]; logbook: Rec[];
  totals: Rec; currency: Rec; currencyEvents: Rec[]; tracks: Rec[];
  watched: Rec[]; filings: Rec[]; endorsements: Rec[]; ratings: Rec[];
}

const MAGENTA = '#c2187a';
const inputCls = 'min-h-11 w-full min-w-0 rounded-lg border border-[color:var(--kb-line-2)] bg-[color:var(--kb-card)] px-3 py-2 text-sm text-[color:var(--kb-ink)] placeholder:text-[color:var(--kb-faint)] focus:border-[color:var(--kb-brass)] focus:outline-none';
const btnCls = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-[color:var(--kb-line-2)] bg-[color:var(--kb-card)] px-3 py-2 text-sm font-medium text-[color:var(--kb-ink-2)] hover:bg-[color:var(--kb-wash)] disabled:opacity-50';
const cardCls = 'min-w-0 rounded-xl border border-[color:var(--kb-line)] bg-[color:var(--kb-card)] p-4 shadow-[0_1px_2px_rgba(90,74,30,0.08)]';

// External sources get a hard client timeout: a hanging upstream must
// surface as plain unavailable, never a forever-pending briefing.
async function externalRun(action: string, input: Rec) {
  try {
    return await lensRun({ domain: 'aviation', action, input, inlineError: true, signal: AbortSignal.timeout(25000) });
  } catch {
    return { data: { ok: false, result: null, error: 'source timed out' } };
  }
}
function cleanError(raw: unknown): string {
  const s = String(raw || 'Something went wrong — nothing was recorded.');
  if (/[A-Z_]{3,}(_KEY|_SECRET|_TOKEN|_ID)\b|api\.|https?:\/\/|\b\d{3}\b.*\b(host|status)\b/i.test(s)) {
    return 'That source is unavailable right now — no data was loaded, and absence here does not mean absence in the real world. Check official sources.';
  }
  return s.slice(0, 300);
}
function fmtWhen(v: unknown): string {
  if (!v) return '—';
  // TAF validity arrives as epoch seconds; never print raw epoch numbers.
  const n = typeof v === 'number' ? v : /^\d{10}$/.test(String(v)) ? Number(v) : null;
  const d = n !== null ? new Date(n * 1000) : new Date(String(v));
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
function toMs(v: unknown): number {
  if (v == null || v === '') return NaN;
  const n = typeof v === 'number' ? v : /^\d{10}$/.test(String(v)) ? Number(v) : null;
  return n !== null ? n * 1000 : new Date(String(v)).getTime();
}
/**
 * How old a METAR is, from its observation time. A report up to ten
 * minutes ahead of this clock is clock drift, not the future.
 */
export function ageWords(v: unknown, now = Date.now()): string {
  const t = toMs(v);
  if (!Number.isFinite(t)) return '';
  const mins = Math.round((now - t) / 60000);
  if (mins < -10) return 'time is ahead of this clock — check the raw report';
  if (mins < 1) return 'just now';
  if (mins < 90) return `${mins} min old`;
  const hrs = Math.round(mins / 60);
  return hrs < 48 ? `${hrs} h old — stale for flight decisions` : `${Math.round(hrs / 24)} days old — stale`;
}
/**
 * A TAF is current until its validity ends or a newer one is due
 * (they are issued every 6 hours), so a 5-hour-old TAF is not stale.
 */
export function tafAgeWords(issued: unknown, validTo: unknown, now = Date.now()): string {
  const t = toMs(issued);
  if (!Number.isFinite(t)) return '';
  const hrs = Math.max(0, Math.round((now - t) / 3600000));
  const end = toMs(validTo);
  if (Number.isFinite(end) && now > end) return 'validity ended — stale';
  if (hrs > 7) return `${hrs} h old — a newer forecast should exist`;
  return hrs < 1 ? 'issued within the hour' : `issued ${hrs} h ago`;
}
function num(v: unknown, digits = 0): string {
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits }) : '—';
}
function Lbl({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-[color:var(--kb-muted)]">{label}</span>
      {children}
    </label>
  );
}
function Section({ title, sub, children, action }: { title: string; sub?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className={cardCls} aria-label={title}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-[color:var(--kb-ink)]">{title}</h3>
          {sub ? <p className="mt-0.5 text-sm text-[color:var(--kb-muted)]">{sub}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-lg bg-[color:var(--kb-wash)] px-3 py-3 text-sm text-[color:var(--kb-muted-2)]">{children}</p>;
}
function ArmDelete({ label, consequence, onConfirm }: { label: string; consequence: string; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  if (!armed) {
    return (
      <button type="button" aria-label={label} className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-sm text-[color:var(--kb-red-ink)] hover:bg-[color:var(--kb-red-wash)]" onClick={() => setArmed(true)}>
        <Trash2 className="h-4 w-4" aria-hidden /> Delete
      </button>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className="text-sm text-[color:var(--kb-red-ink)]">{consequence}</span>
      <button type="button" aria-label={`Confirm ${label}`} className="min-h-11 rounded-lg bg-red-700 px-3 py-2 text-sm font-medium text-white" onClick={onConfirm}>Confirm delete</button>
      <button type="button" className={btnCls} onClick={() => setArmed(false)}>Keep</button>
    </span>
  );
}

/** Schematic kneeboard chart: lat/lng grid + saved route lines only. */
function ChartHero({ board, selectedPlanId, onSelect }: { board: Board; selectedPlanId: string | null; onSelect: (id: string) => void }) {
  const lines = board.routeLines;
  const W = 720; const H = 440; const PAD = 56;
  let bounds: { minLat: number; maxLat: number; minLng: number; maxLng: number } | null = null;
  const routePoints = (l: Rec) => (Array.isArray(l.routeCoords) && l.routeCoords.length >= 2 ? l.routeCoords : [l.fromCoords, l.toCoords]);
  const routeIdents = (l: Rec) => [l.from, ...(l.waypoints || []), l.to];
  if (lines.length) {
    const lats = lines.flatMap((l) => routePoints(l).map((c: Rec) => c.lat));
    const lngs = lines.flatMap((l) => routePoints(l).map((c: Rec) => c.lng));
    const latPad = Math.max(0.35, (Math.max(...lats) - Math.min(...lats)) * 0.25);
    const lngPad = Math.max(0.45, (Math.max(...lngs) - Math.min(...lngs)) * 0.25);
    bounds = {
      minLat: Math.min(...lats) - latPad, maxLat: Math.max(...lats) + latPad,
      minLng: Math.min(...lngs) - lngPad, maxLng: Math.max(...lngs) + lngPad,
    };
  }
  const x = (lng: number) => bounds ? PAD + ((lng - bounds.minLng) / (bounds.maxLng - bounds.minLng)) * (W - PAD * 2) : 0;
  const y = (lat: number) => bounds ? H - PAD - ((lat - bounds.minLat) / (bounds.maxLat - bounds.minLat)) * (H - PAD * 2) : 0;
  const gridSteps = [0, 0.25, 0.5, 0.75, 1];
  return (
    <figure className="min-w-0 overflow-hidden rounded-xl border border-[#cfc39f] bg-[#f7f1dc] shadow-inner" aria-label="Kneeboard chart">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={lines.length ? `Schematic chart with ${lines.length} saved route line${lines.length === 1 ? '' : 's'}` : 'Schematic chart with no saved route lines'}>
        <defs>
          <pattern id="kb-paper" width="36" height="36" patternUnits="userSpaceOnUse">
            <path d="M36 0H0V36" fill="none" stroke="#e7dcbc" strokeWidth="1" />
          </pattern>
        </defs>
        <rect width={W} height={H} fill="#f7f1dc" />
        <rect width={W} height={H} fill="url(#kb-paper)" />
        {bounds ? gridSteps.map((t) => {
          const lat = bounds!.minLat + t * (bounds!.maxLat - bounds!.minLat);
          const lng = bounds!.minLng + t * (bounds!.maxLng - bounds!.minLng);
          return (
            <g key={t} fontSize="11" fill="#8a7a4a">
              <line x1={PAD} x2={W - PAD} y1={y(lat)} y2={y(lat)} stroke="#cbbd8f" strokeDasharray="3 5" />
              <line x1={x(lng)} x2={x(lng)} y1={PAD} y2={H - PAD} stroke="#cbbd8f" strokeDasharray="3 5" />
              <text x={8} y={y(lat) + 4}>{lat.toFixed(2)}°</text>
              <text x={x(lng) - 18} y={H - 14}>{lng.toFixed(2)}°</text>
            </g>
          );
        }) : null}
        {lines.map((l) => {
          const selected = l.planId === selectedPlanId;
          const pts = routePoints(l);
          const idents = routeIdents(l);
          const mid = pts[Math.floor(pts.length / 2)];
          return (
            <g key={l.planId}>
              <polyline points={pts.map((c: Rec) => `${x(c.lng)},${y(c.lat)}`).join(' ')} fill="none"
                stroke={MAGENTA} strokeWidth={selected ? 4 : 2.5} strokeLinecap="round" strokeLinejoin="round" opacity={selected ? 1 : 0.55} />
              {pts.map((c: Rec, i: number) => [idents[i] || '', c] as [string, Rec]).map(([ident, c]: [string, Rec]) => (
                <g key={`${l.planId}-${ident}`}>
                  <circle cx={x(c.lng)} cy={y(c.lat)} r="13" fill="none" stroke="#5b4a1f" strokeWidth="1.6" />
                  <path d={`M${x(c.lng) - 8} ${y(c.lat)}h16M${x(c.lng)} ${y(c.lat) - 8}v16`} stroke="#5b4a1f" strokeWidth="1.2" />
                  <text x={x(c.lng) + 17} y={y(c.lat) - 8} fontSize="15" fontWeight="700" fill="#3d3212">{ident}</text>
                  <text x={x(c.lng) + 17} y={y(c.lat) + 10} fontSize="10" fill="#8a7a4a">{c.lat.toFixed(3)}, {c.lng.toFixed(3)}</text>
                </g>
              ))}
              <text x={x(mid.lng)} y={y(mid.lat) - 10}
                textAnchor="middle" fontSize="12" fontWeight="600" fill={MAGENTA}>
                {l.distance_nm != null ? `${l.distance_nm} NM ${(l.waypoints || []).length ? 'route' : 'direct'}` : 'distance not computed'}
                {l.ete_minutes != null ? ` · ${l.ete_minutes} min still-air` : ''}
              </text>
              <rect x={Math.min(...pts.map((c: Rec) => x(c.lng)))} y={Math.min(...pts.map((c: Rec) => y(c.lat))) - 14}
                width={Math.max(44, Math.max(...pts.map((c: Rec) => x(c.lng))) - Math.min(...pts.map((c: Rec) => x(c.lng))))}
                height={Math.max(44, Math.max(...pts.map((c: Rec) => y(c.lat))) - Math.min(...pts.map((c: Rec) => y(c.lat))) + 28)}
                fill="transparent" style={{ cursor: 'pointer' }} onClick={() => onSelect(l.planId)}>
                <title>{`Select saved plan ${l.from} to ${l.to}`}</title>
              </rect>
            </g>
          );
        })}
        {!lines.length ? (
          <g textAnchor="middle">
            <text x={W / 2} y={H / 2 - 12} fontSize="19" fontWeight="600" fill="#6b5a2a">No saved route on this chart</text>
            <text x={W / 2} y={H / 2 + 16} fontSize="13" fill="#8a7a4a">
              {board.counts.draftPlans > 0
                ? `${board.counts.draftPlans} draft plan${board.counts.draftPlans === 1 ? '' : 's'} on the kneeboard — drafts draw no line.`
                : board.counts.savedPlansWithoutCoords > 0
                  ? 'Saved plans exist, but route coordinates were not sourced for every leg — no line is guessed.'
                  : 'Save a flight plan with sourced airport coordinates and its route line appears here.'}
            </text>
          </g>
        ) : null}
        <g fontSize="11" fill="#6b5a2a">
          <rect x={14} y={14} width="252" height="64" rx="8" fill="#fffdf6" stroke="#cfc39f" />
          <line x1={26} x2={62} y1={36} y2={36} stroke={MAGENTA} strokeWidth="3.5" strokeLinecap="round" />
          <text x={70} y={40}>Saved route (legs summed, sourced coords)</text>
          <circle cx={44} cy={60} r="8" fill="none" stroke="#5b4a1f" strokeWidth="1.4" />
          <text x={70} y={64}>Airport at recorded coordinates</text>
        </g>
        <text x={W - 14} y={28} textAnchor="end" fontSize="11" fill="#8a7a4a">SCHEMATIC — not a sectional chart</text>
        <text x={W - 14} y={46} textAnchor="end" fontSize="11" fill="#8a7a4a">No airspace / TFR / terrain layer loaded</text>
      </svg>
      <figcaption className="border-t border-[color:var(--kb-line)] bg-[color:var(--kb-card)] px-4 py-2.5 text-sm text-[color:var(--kb-ink-3)]">
        A route line appears only when a flight plan is saved.
        {lines.length ? <> Coordinates: {Array.from(new Set(lines.map((l) => l.coordSource).filter(Boolean))).join('; ') || 'source not recorded'}.</> : null}
        {' '}This schematic is drawn from your saved plans — it is not an FAA sectional and shows no airspace, TFRs, or terrain.
      </figcaption>
    </figure>
  );
}

export default function KneeboardChart({ room, onRoomChange }: { room: Room; onRoomChange: (r: Room) => void }) {
  const [board, setBoard] = useState<Board | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [planSearch, setPlanSearch] = useState('');
  const [showAllPlans, setShowAllPlans] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);

  // Plan form
  const [pf, setPf] = useState({ from: '', to: '', waypoints: '', alternates: '', altitude: '', tas: '', fuelGallons: '', fuelBurnGph: '', reserveMinutes: '', aircraftId: '', departureAt: '', notes: '' });
  const [airportIdent, setAirportIdent] = useState('');
  const [airportResult, setAirportResult] = useState<Rec | null>(null);
  const [airportError, setAirportError] = useState<string | null>(null);
  // Briefing
  const [briefIds, setBriefIds] = useState('');
  const [metars, setMetars] = useState<Rec | null>(null);
  const [tafs, setTafs] = useState<Rec | null>(null);
  const [briefError, setBriefError] = useState<string | null>(null);
  const [notamResult, setNotamResult] = useState<string | null>(null);
  const [tfrResult, setTfrResult] = useState<Rec | string | null>(null);
  const [windsResult, setWindsResult] = useState<Rec | string | null>(null);
  const [platesResult, setPlatesResult] = useState<Rec | string | null>(null);
  const [catalogResult, setCatalogResult] = useState<Rec | string | null>(null);
  // Aircraft / W&B / perf / fuel
  const [acForm, setAcForm] = useState({ tail: '', make: '', model: '', cruiseKts: '', fuelBurnGph: '', fuelCapacityGal: '', maxTakeoffWeightLbs: '', emptyWeightLbs: '', hobbsHours: '' });
  const [wb, setWb] = useState({ emptyWeight: '', emptyArm: '', pilotWeight: '', pilotArm: '', copilotWeight: '', copilotArm: '', fuelWeight: '', fuelArm: '', cargoWeight: '', cargoArm: '', maxGross: '', fwdCGLimit: '', aftCGLimit: '' });
  const [wbResult, setWbResult] = useState<Rec | null>(null);
  const [perf, setPerf] = useState({ pressureAlt: '', oat: '', weight: '', headwind: '' });
  const [perfResult, setPerfResult] = useState<Rec | null>(null);
  const [fuelForm, setFuelForm] = useState({ aircraftId: '', totalDistanceNm: '', reserveMinutes: '' });
  const [fuelResult, setFuelResult] = useState<Rec | null>(null);
  // Logbook / tracks / endorsements
  const [logForm, setLogForm] = useState({ aircraftId: '', date: '', from: '', to: '', totalHours: '', pic: '', night: '', crossCountry: '', instrument: '', dayLandings: '', nightLandings: '', remarks: '' });
  const [trackForm, setTrackForm] = useState({ aircraftId: '', from: '', to: '', lat: '', lng: '', altitudeFt: '', groundSpeedKts: '' });
  const [endorseForm, setEndorseForm] = useState({ kind: 'complex', cfiName: '', date: '', notes: '' });
  const [ratingForm, setRatingForm] = useState({ kind: 'private_pilot', date: '', notes: '' });
  // Currency / traffic / filing rehearsal
  const [currForm, setCurrForm] = useState({ kind: 'flight_review', date: '', cfi: '', notes: '' });
  const [watchIdent, setWatchIdent] = useState('');
  const [feedResult, setFeedResult] = useState<string | null>(null);
  const [fileForm, setFileForm] = useState({ pilotName: '', departureTime: '', flightRules: 'VFR', soulsOnBoard: '' });

  const load = useCallback(async () => {
    const r = await lensRun({ domain: 'aviation', action: 'kneeboard-board', input: {}, inlineError: true });
    if (r.data?.ok && r.data.result) {
      setBoard(r.data.result as Board);
      setLoadError(null);
    } else {
      setLoadError(cleanError(r.data?.error));
    }
    // On reload failure the last loaded board stays visible below a
    // may-be-stale banner (rendered when loadError && board).
  }, []);
  useEffect(() => { void load(); }, [load]);

  const run = useCallback(async (action: string, input: Rec, successNote?: string) => {
    setBusy(true);
    try {
      const r = await lensRun({ domain: 'aviation', action, input, inlineError: true });
      if (!r.data?.ok) {
        setNotice(cleanError(r.data?.error || r.data?.message));
        return null;
      }
      if (successNote) setNotice(successNote);
      else if (r.data.result?.note) setNotice(String(r.data.result.note));
      await load();
      return r.data.result as Rec;
    } finally {
      setBusy(false);
    }
  }, [load]);

  const selectedPlan = useMemo(
    () => board?.plans.find((p) => p.id === selectedPlanId) || board?.plans.find((p) => p.status === 'saved') || board?.plans[0] || null,
    [board, selectedPlanId],
  );
  const filteredPlans = useMemo(() => {
    if (!board) return [];
    const q = planSearch.trim().toLowerCase();
    return q ? board.plans.filter((p) => `${p.from} ${p.to} ${(p.waypoints || []).join(' ')} ${p.status}`.toLowerCase().includes(q)) : board.plans;
  }, [board, planSearch]);

  if (!board) {
    return (
      <div className="kb-root min-w-0 bg-[color:var(--kb-bg)] p-4 sm:p-6">
        <div className="rounded-xl border border-[color:var(--kb-line)] bg-[color:var(--kb-card)] p-4 text-sm text-[color:var(--kb-ink-3)]" role="status">
          <p>{loadError ? `Kneeboard could not load: ${loadError} Counts are unknown — this is not an empty kneeboard.` : 'Loading the kneeboard…'}</p>
          {loadError ? <button type="button" className={`${btnCls} mt-2`} onClick={() => void load()}>Retry loading</button> : null}
        </div>
      </div>
    );
  }
  const c = board.counts;
  const tailFor = (id: string | null) => board.aircraft.find((a) => a.id === id)?.tail || null;

  async function savePlan(status: 'saved' | 'draft') {
    const numOrUndef = (v: string) => (v.trim() === '' ? undefined : Number(v));
    const res = await run('plan-create', {
      from: pf.from.trim().toUpperCase(), to: pf.to.trim().toUpperCase(),
      waypoints: pf.waypoints.split(/[,\s]+/).map((s) => s.trim().toUpperCase()).filter(Boolean),
      alternates: pf.alternates.split(/[,\s]+/).map((s) => s.trim().toUpperCase()).filter(Boolean),
      altitude: numOrUndef(pf.altitude), tas: numOrUndef(pf.tas),
      fuelGallons: numOrUndef(pf.fuelGallons), fuelBurnGph: numOrUndef(pf.fuelBurnGph),
      reserveMinutes: numOrUndef(pf.reserveMinutes),
      aircraftId: pf.aircraftId || undefined,
      departureAt: pf.departureAt ? new Date(pf.departureAt).toISOString() : undefined,
      notes: pf.notes, status,
    });
    if (res?.plan) {
      setSelectedPlanId(res.plan.id);
      const missing = (res.plan.missingInputs || []).join(', ');
      const fuelWarn = (res.plan.fuelIssues || []).join('; ');
      setNotice(status === 'draft'
        ? `Draft plan ${res.plan.from} → ${res.plan.to} recorded — drafts draw no route line.${missing ? ` Missing inputs: ${missing}.` : ''}${fuelWarn ? ` Fuel warning: ${fuelWarn}.` : ''}`
        : `Flight plan saved: ${res.plan.from} → ${res.plan.to}.${res.plan.distance_nm != null ? ` Route ${res.plan.distance_nm} NM from sourced coordinates (legs summed over waypoints).` : ' Route coordinates were not sourced, so no route line or distance is guessed.'}${missing ? ` Missing inputs: ${missing}.` : ''}${fuelWarn ? ` Fuel warning: ${fuelWarn}.` : ''} Not filed with ATC.`);
      setPf({ from: '', to: '', waypoints: '', alternates: '', altitude: '', tas: '', fuelGallons: '', fuelBurnGph: '', reserveMinutes: '', aircraftId: '', departureAt: '', notes: '' });
    }
  }

  async function lookupAirport() {
    setAirportError(null); setAirportResult(null);
    const r = await externalRun('airport-lookup', { ident: airportIdent.trim().toUpperCase() });
    if (r.data?.ok && r.data.result?.airport) setAirportResult(r.data.result);
    else setAirportError(`No airport record returned for “${airportIdent.trim().toUpperCase()}” — it may not exist in the source, or the source is unavailable. Nothing is guessed.`);
  }

  async function fetchBriefing() {
    const ids = (briefIds.trim() || (selectedPlan ? `${selectedPlan.from},${selectedPlan.to}` : '')).toUpperCase();
    if (!ids) { setBriefError('Enter station idents (e.g. KPOU,KALB) or save/select a plan first.'); return; }
    setBriefError(null); setMetars(null); setTafs(null);
    const [m, t] = await Promise.all([
      externalRun('weather-metar', { ids }),
      externalRun('weather-taf', { ids }),
    ]);
    if (m.data?.ok) setMetars(m.data.result); else setBriefError('METAR source unavailable — no weather is shown rather than guessed. Check aviationweather.gov or your official briefing source.');
    if (t.data?.ok) setTafs(t.data.result);
    else if (m.data?.ok) setBriefError('TAF source unavailable — METARs below are shown with their report times; absence of a TAF here is not a forecast.');
  }

  async function exportBoard() {
    const r = await lensRun({ domain: 'aviation', action: 'kneeboard-export', input: {}, inlineError: true });
    if (!r.data?.ok || !r.data.result?.export) { setNotice(cleanError(r.data?.error)); return; }
    const blob = new Blob([JSON.stringify(r.data.result.export, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'aviation-kneeboard-export.json'; a.click();
    URL.revokeObjectURL(url);
    setNotice('Export downloaded — domain records only; certificate numbers and filing rehearsals excluded. Importing it back dedupes by record id.');
  }
  async function importFile(file: File) {
    try {
      const parsed = JSON.parse(await file.text());
      await run('kneeboard-import', { export: parsed });
    } catch {
      setNotice('That file is not a readable Kneeboard Chart export — nothing was imported.');
    }
  }

  const planList = showAllPlans ? filteredPlans : filteredPlans.slice(0, 6);

  return (
    <div className="kb-root min-w-0 overflow-x-clip bg-[color:var(--kb-bg)] text-[color:var(--kb-ink)]">
      <div className="mx-auto min-w-0 max-w-[1500px] px-3 py-4 sm:px-5">
        <nav aria-label="Aviation rooms" className="no-scrollbar mb-3 flex max-w-full flex-nowrap gap-1.5 overflow-x-auto">
          {ROOMS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={room === id} onClick={() => onRoomChange(id)}
              className={`relative inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold transition-colors ${room === id ? 'text-[color:var(--kb-on-tab)]' : 'border border-[color:var(--kb-line-2)] bg-[color:var(--kb-card)] text-[color:var(--kb-ink-3)] hover:bg-[color:var(--kb-wash)]'}`}>
              {/* The kneeboard clip slides to the open room. */}
              {room === id && (
                <motion.span layoutId="kb-room-clip" aria-hidden className="absolute inset-0 rounded-full bg-[color:var(--kb-tab)]"
                  transition={{ type: 'spring', stiffness: 500, damping: 40 }} />
              )}
              <span className="relative">{label}</span>
            </button>
          ))}
        </nav>

        <p className="mb-3 flex items-start gap-2 rounded-xl border border-[color:var(--kb-amber-line)] bg-[color:var(--kb-amber-wash)] px-4 py-3 text-sm font-medium text-[color:var(--kb-amber-ink)]" role="note">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>Planning aid — check official sources before flight. Not filed with ATC unless filing is confirmed by the filing service itself; Concord filing records are rehearsals and transmit nothing.</span>
        </p>
        {loadError ? (
          <p className="mb-3 rounded-xl border border-[color:var(--kb-amber-line)] bg-[color:var(--kb-amber-wash)] px-4 py-3 text-sm font-medium text-[color:var(--kb-amber-ink)]" role="alert">
            Reload failed ({loadError}) — showing the last loaded kneeboard, which may be stale.{' '}
            <button type="button" className="font-semibold underline" onClick={() => void load()}>Retry</button>
          </p>
        ) : null}
        {notice ? (
          <p className="mb-3 rounded-xl border border-[color:var(--kb-line-2)] bg-[color:var(--kb-card)] px-4 py-3 text-sm text-[color:var(--kb-ink-2)]" role="status">{notice}</p>
        ) : null}

        <AnimatePresence mode="wait" initial={false}>
        <motion.div key={room} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
        {room === 'chart' ? (
          <div className="grid min-w-0 gap-4 xl:grid-cols-[300px_minmax(0,1fr)_320px]">
            <div className="min-w-0 space-y-4">
              <Section title="Flight plans" sub={`${c.savedPlans} saved · ${c.draftPlans} draft · ${c.routeLines} route line${c.routeLines === 1 ? '' : 's'} on chart`}>
                <div className="relative mb-2">
                  <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-[color:var(--kb-faint)]" aria-hidden />
                  <input aria-label="Search flight plans" className={`${inputCls} pl-9`} placeholder="Search plans (KPOU, draft…)" value={planSearch} onChange={(e) => setPlanSearch(e.target.value)} />
                </div>
                {planList.length ? (
                  <ul className="space-y-2">
                    {planList.map((p) => (
                      <li key={p.id} className={`rounded-lg border p-3 ${selectedPlan?.id === p.id ? 'border-[#c2187a] bg-[color:var(--kb-card)]' : 'border-[color:var(--kb-line)] bg-[color:var(--kb-card)]/70'}`}>
                        <button type="button" className="min-h-11 w-full text-left" aria-label={`Select plan ${p.from} to ${p.to}`} onClick={() => setSelectedPlanId(p.id)}>
                          <span className="font-semibold">{p.from} → {p.to}</span>
                          <span className="ml-2 text-sm text-[color:var(--kb-muted-2)]">{p.status === 'draft' ? 'Draft — no route line' : 'Saved'}</span>
                          <span className="block text-sm text-[color:var(--kb-muted-2)]">
                            {p.distance_nm != null ? `${p.distance_nm} NM ${(p.waypoints || []).length ? 'route' : 'direct'}` : 'distance not computed'}
                            {p.ete_minutes != null ? ` · ${p.ete_minutes} min still-air` : ''}
                            {p.altitude != null ? ` · ${num(p.altitude)} ft` : ' · altitude not recorded'}
                            {tailFor(p.aircraftId) ? ` · ${tailFor(p.aircraftId)}` : ''}
                          </span>
                          {p.missingInputs?.length ? <span className="block text-sm text-[color:var(--kb-amber-ink)]">Missing: {p.missingInputs.join(', ')}</span> : null}
                          {p.fuelIssues?.length ? <span className="block text-sm font-medium text-[color:var(--kb-red-ink)]">Fuel: {p.fuelIssues.join('; ')}</span> : null}
                        </button>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {p.status === 'draft' ? (
                            <button type="button" className={btnCls} disabled={busy} onClick={() => void run('plan-set-status', { id: p.id, status: 'saved' })}>Save plan</button>
                          ) : (
                            <button type="button" className={btnCls} disabled={busy} onClick={() => void run('plan-set-status', { id: p.id, status: 'draft' })}>Back to draft</button>
                          )}
                          {p.status !== 'draft' ? (
                            <button type="button" className={btnCls} disabled={busy} aria-label={`Send plan ${p.from} to ${p.to} to Calendar`} onClick={() => void run('kneeboard-calendar-plan', { planId: p.id })}>
                              <CalendarPlus className="h-4 w-4" aria-hidden /> Calendar
                            </button>
                          ) : null}
                          <ArmDelete label={`Delete plan ${p.from} to ${p.to}`} consequence="Delete this plan record? Filing rehearsals naming it stay as history and will say the plan record was deleted."
                            onConfirm={() => void run('plan-delete', { id: p.id }, `Plan ${p.from} → ${p.to} deleted.`)} />
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : <Empty>{board.plans.length ? 'No plans match that search.' : 'No flight plans yet. Fill in the plan form — saving draws the route line when airport coordinates are sourced; a draft draws nothing.'}</Empty>}
                {filteredPlans.length > planList.length ? (
                  <button type="button" className={`${btnCls} mt-2 w-full`} onClick={() => setShowAllPlans(true)}>
                    +{filteredPlans.length - planList.length} more — show all, or search to narrow
                  </button>
                ) : null}
              </Section>

              <Section title="Fleet" sub={`${c.aircraft} aircraft record${c.aircraft === 1 ? '' : 's'} — status words come from records, never dots`}>
                {board.aircraft.length ? (
                  <ul className="space-y-2 text-sm">
                    {board.aircraft.map((a) => (
                      <li key={a.id} className="rounded-lg border border-[color:var(--kb-line)] bg-[color:var(--kb-card)]/70 p-3">
                        <span className="font-semibold">{a.tail}</span> {a.make} {a.model}
                        <span className="block text-[color:var(--kb-muted-2)]">
                          {a.cruiseKts ? `${a.cruiseKts} kt cruise` : 'cruise not recorded'} · {a.fuelBurnGph ? `${a.fuelBurnGph} gph` : 'burn not recorded'} · Hobbs {a.hobbsHours != null ? num(a.hobbsHours, 1) : 'not recorded'}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : <Empty>No aircraft records. Add one in the Aircraft room — performance figures stay “not recorded” until you enter them from the POH.</Empty>}
                <button type="button" className={`${btnCls} mt-2`} onClick={() => onRoomChange('aircraft')}><Plane className="h-4 w-4" aria-hidden /> Aircraft room</button>
              </Section>

              <Section title="Airports" sub="Lookup from FAA NASR via aviationapi.com, OurAirports CC0 fallback — source named on every result">
                <div className="flex gap-2">
                  <input aria-label="Airport ident" className={inputCls} placeholder="KPOU" value={airportIdent} onChange={(e) => setAirportIdent(e.target.value)} />
                  <button type="button" className={btnCls} disabled={busy || !airportIdent.trim()} onClick={() => void lookupAirport()}>Look up</button>
                </div>
                {airportError ? <p className="mt-2 text-sm text-[color:var(--kb-amber-ink)]">{airportError}</p> : null}
                {airportResult ? (
                  <div className="mt-2 rounded-lg bg-[color:var(--kb-wash)] p-3 text-sm">
                    <p className="font-semibold">{airportResult.airport.ident} — {airportResult.airport.name}</p>
                    <p className="text-[color:var(--kb-muted-2)]">{airportResult.airport.city} · {num(airportResult.airport.elev_ft)} ft · {airportResult.airport.lat?.toFixed?.(3)}, {airportResult.airport.lng?.toFixed?.(3)}</p>
                    {airportResult.airport.runways?.length ? <p className="text-[color:var(--kb-muted-2)]">Runways: {airportResult.airport.runways.map((r: Rec) => `${r.id} ${num(r.length)} ft ${r.surface}`).join('; ')}</p> : <p className="text-[color:var(--kb-muted-2)]">Runways not in this source record.</p>}
                    {Object.entries(airportResult.airport.frequencies || {}).filter(([, v]) => v).length ? <p className="text-[color:var(--kb-muted-2)]">Frequencies: {Object.entries(airportResult.airport.frequencies).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(' · ')}</p> : null}
                    {airportResult.airport.fuel?.length ? <p className="text-[color:var(--kb-muted-2)]">Fuel types listed by source: {airportResult.airport.fuel.join(', ')} (availability/price not confirmed)</p> : null}
                    {airportResult.note ? <p className="mt-1 text-sm font-medium text-[color:var(--kb-amber-ink)]">{airportResult.note}</p> : null}
                    <p className="mt-1 text-xs text-[color:var(--kb-muted)]">Source: {airportResult.source}. Verify in the Chart Supplement before flight.</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button type="button" className={btnCls} onClick={() => setPf((s) => ({ ...s, from: airportResult.airport.ident }))}>Use as departure</button>
                      <button type="button" className={btnCls} onClick={() => setPf((s) => ({ ...s, to: airportResult.airport.ident }))}>Use as destination</button>
                    </div>
                  </div>
                ) : null}
              </Section>
            </div>

            <div className="min-w-0 space-y-4">
              <ChartHero board={board} selectedPlanId={selectedPlan?.id || null} onSelect={setSelectedPlanId} />
              <Section title="New flight plan" sub="Blank fields stay blank — missing inputs are named on the saved plan, never filled with assumed cruise, fuel, or altitude">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <Lbl label="From (ICAO)"><input aria-label="From airport" className={inputCls} placeholder="KPOU" value={pf.from} onChange={(e) => setPf({ ...pf, from: e.target.value })} /></Lbl>
                  <Lbl label="To (ICAO)"><input aria-label="To airport" className={inputCls} placeholder="KALB" value={pf.to} onChange={(e) => setPf({ ...pf, to: e.target.value })} /></Lbl>
                  <Lbl label="Aircraft">
                    <select aria-label="Plan aircraft" className={inputCls} value={pf.aircraftId} onChange={(e) => setPf({ ...pf, aircraftId: e.target.value })}>
                      <option value="">Not assigned</option>
                      {board.aircraft.map((a) => <option key={a.id} value={a.id}>{a.tail} — {a.make} {a.model}</option>)}
                    </select>
                  </Lbl>
                  <Lbl label="Waypoints (comma separated)"><input aria-label="Waypoints" className={inputCls} placeholder="KPSF, KORE" value={pf.waypoints} onChange={(e) => setPf({ ...pf, waypoints: e.target.value })} /></Lbl>
                  <Lbl label="Alternates"><input aria-label="Alternates" className={inputCls} placeholder="KSWF" value={pf.alternates} onChange={(e) => setPf({ ...pf, alternates: e.target.value })} /></Lbl>
                  <Lbl label="Departure date/time (for Calendar)"><input aria-label="Departure date and time" type="datetime-local" className={inputCls} value={pf.departureAt} onChange={(e) => setPf({ ...pf, departureAt: e.target.value })} /></Lbl>
                  <Lbl label="Altitude ft"><input aria-label="Altitude feet" type="number" className={inputCls} placeholder="e.g. 5500" value={pf.altitude} onChange={(e) => setPf({ ...pf, altitude: e.target.value })} /></Lbl>
                  <Lbl label="TAS kt"><input aria-label="True airspeed knots" type="number" className={inputCls} placeholder="e.g. 110" value={pf.tas} onChange={(e) => setPf({ ...pf, tas: e.target.value })} /></Lbl>
                  <Lbl label="Fuel on board gal"><input aria-label="Fuel gallons" type="number" className={inputCls} placeholder="e.g. 40" value={pf.fuelGallons} onChange={(e) => setPf({ ...pf, fuelGallons: e.target.value })} /></Lbl>
                  <Lbl label="Fuel burn gph"><input aria-label="Fuel burn gallons per hour" type="number" className={inputCls} placeholder="e.g. 8.5" value={pf.fuelBurnGph} onChange={(e) => setPf({ ...pf, fuelBurnGph: e.target.value })} /></Lbl>
                  <Lbl label="Reserve minutes"><input aria-label="Reserve minutes" type="number" className={inputCls} placeholder="e.g. 45" value={pf.reserveMinutes} onChange={(e) => setPf({ ...pf, reserveMinutes: e.target.value })} /></Lbl>
                  <Lbl label="Notes"><input aria-label="Plan notes" className={inputCls} placeholder="Notes for this plan" value={pf.notes} onChange={(e) => setPf({ ...pf, notes: e.target.value })} /></Lbl>
                </div>
                <p className="mt-2 text-sm text-[color:var(--kb-muted-2)]">Distance and ETE sum the great-circle legs over departure, every waypoint, and destination from sourced coordinates; an unresolved waypoint is named unchecked, never read as direct. ETE is still-air at your stated TAS with no wind correction. Reserve guidance: 14 CFR 91.151 (30 min day VFR / 45 min night) — you enter the reserve, nothing is assumed.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" disabled={busy || !pf.from.trim() || !pf.to.trim()} onClick={() => void savePlan('saved')}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" style={{ backgroundColor: MAGENTA }}>
                    <Route className="h-4 w-4" aria-hidden /> Save flight plan
                  </button>
                  <button type="button" className={btnCls} disabled={busy || !pf.from.trim() || !pf.to.trim()} onClick={() => void savePlan('draft')}>Save draft (no route line)</button>
                </div>
              </Section>
              {selectedPlan ? (
                <Section title={`Selected plan ${selectedPlan.from} → ${selectedPlan.to}`} sub={selectedPlan.status === 'draft' ? 'Draft — recorded, draws no route line, not filed with ATC' : 'Saved — route line shown when coordinates are sourced; not filed with ATC'}>
                  <dl className="grid gap-2 text-sm sm:grid-cols-2">
                    <div><dt className="font-semibold">Route</dt><dd>{[selectedPlan.from, ...(selectedPlan.waypoints || []), selectedPlan.to].join(' → ')}{selectedPlan.alternates?.length ? ` · Alternate ${selectedPlan.alternates.join(', ')}` : ''}</dd></div>
                    <div><dt className="font-semibold">Distance / ETE</dt><dd>{selectedPlan.distance_nm != null ? `${selectedPlan.distance_nm} NM (${selectedPlan.distanceBasis || 'direct, sourced coords'})` : 'Not computed — route coordinates not sourced'}{selectedPlan.ete_minutes != null ? ` · ${selectedPlan.ete_minutes} min (${selectedPlan.eteBasis || 'still-air'})` : ''}</dd></div>
                    <div><dt className="font-semibold">Altitude / TAS</dt><dd>{selectedPlan.altitude != null ? `${num(selectedPlan.altitude)} ft` : 'Altitude not recorded'} · {selectedPlan.tas ? `${selectedPlan.tas} kt TAS` : 'TAS not recorded'}</dd></div>
                    <div><dt className="font-semibold">Fuel</dt><dd>{selectedPlan.fuelGallons != null ? `${selectedPlan.fuelGallons} gal on board` : 'Fuel on board not recorded'}{selectedPlan.estFuelBurn_gal != null ? ` · est. burn ${selectedPlan.estFuelBurn_gal} gal` : ''}{selectedPlan.reserveFuel_gal != null ? ` · reserve ${selectedPlan.reserveFuel_gal} gal` : ''}</dd></div>
                    <div><dt className="font-semibold">Departure</dt><dd>{selectedPlan.departureAt ? fmtWhen(selectedPlan.departureAt) : 'Not recorded — Calendar send will refuse rather than invent one'}{selectedPlan.calendarEventId ? ' · on Calendar (second send dedupes)' : ''}</dd></div>
                    <div><dt className="font-semibold">Coordinates</dt><dd>{selectedPlan.coordSource ? `Source: ${selectedPlan.coordSource}` : 'Not sourced — no line guessed'}</dd></div>
                  </dl>
                  {selectedPlan.missingInputs?.length ? <p className="mt-2 rounded-lg bg-[color:var(--kb-amber-wash)] px-3 py-2 text-sm text-[color:var(--kb-amber-ink)]">Missing inputs: {selectedPlan.missingInputs.join(', ')}. Calculations needing them were not performed.</p> : null}
                  {selectedPlan.fuelIssues?.length ? <p className="mt-2 rounded-lg bg-[color:var(--kb-red-wash)] px-3 py-2 text-sm font-medium text-[color:var(--kb-red-ink)]" role="alert">Fuel warning: {selectedPlan.fuelIssues.join('; ')}.</p> : null}
                  {selectedPlan.notes ? <p className="mt-2 text-sm text-[color:var(--kb-muted-2)]">Notes: {selectedPlan.notes}</p> : null}
                </Section>
              ) : null}
            </div>

            <div className="min-w-0 space-y-4">
              <Section title="Briefing snapshot" sub="Raw METARs from aviationweather.gov with report time — or plain unavailable">
                <button type="button" className={btnCls} disabled={busy} onClick={() => { onRoomChange('briefing'); void fetchBriefing(); }}>
                  <CloudSun className="h-4 w-4" aria-hidden /> Brief {selectedPlan ? `${selectedPlan.from} / ${selectedPlan.to}` : 'stations'}
                </button>
                {metars?.reports?.length ? (
                  <ul className="mt-2 space-y-2 text-sm">
                    {metars.reports.map((m: Rec) => (
                      <li key={m.icaoId} className="rounded-lg bg-[color:var(--kb-wash)] p-3">
                        <span className="font-semibold">{m.icaoId}</span> <span className="text-[color:var(--kb-muted-2)]">{fmtWhen(m.observedTime ?? m.reportTime)} · {ageWords(m.observedTime ?? m.reportTime)}</span>
                        <span className="block font-mono text-xs">{m.rawText}</span>
                        {m.invalidFields?.length ? <span className="block font-medium text-[color:var(--kb-amber-ink)]">Invalid source field(s) not read: {m.invalidFields.join(', ')}.</span> : null}
                      </li>
                    ))}
                  </ul>
                ) : <p className="mt-2 text-sm text-[color:var(--kb-muted-2)]">No briefing loaded yet. Nothing here is a go/no-go decision — get an official briefing before flight.</p>}
              </Section>
              <Section title="Weight & balance" sub="Checked only against recorded POH limits — missing limits cannot pass">
                <p className="text-sm text-[color:var(--kb-muted-2)]">{wbResult ? wbResult.message : 'No W&B check run yet this session. Enter empty weight/arm, station loads, max gross, and the CG envelope from the POH in the Aircraft room.'}</p>
                <button type="button" className={`${btnCls} mt-2`} onClick={() => onRoomChange('aircraft')}><Scale className="h-4 w-4" aria-hidden /> Run W&B check</button>
              </Section>
              <Section title="Currency" sub="Simplified day-count model — not a legal determination">
                <ul className="space-y-1.5 text-sm">
                  <li>Flight review: <strong>{board.currency.flightReview.state}</strong>{board.currency.flightReview.lastDate ? ` (last ${board.currency.flightReview.lastDate})` : ''}</li>
                  <li>Medical: <strong>{board.currency.medical.state}</strong>{board.currency.medical.lastDate ? ` (last ${board.currency.medical.lastDate})` : ''}</li>
                  <li>Passenger day: <strong>{board.currency.passenger90.dayState}</strong></li>
                  <li>Passenger night: <strong>{board.currency.passenger90.nightState}</strong></li>
                </ul>
                <button type="button" className={`${btnCls} mt-2`} onClick={() => onRoomChange('currency')}>Currency room</button>
              </Section>
              <Section title="Logbook totals" sub={board.totals.overlapNote}>
                <dl className="grid grid-cols-2 gap-2 text-sm">
                  <div><dt className="text-[color:var(--kb-muted)]">Total time</dt><dd className="text-lg font-semibold">{num(board.totals.totalHours, 1)} h</dd></div>
                  <div><dt className="text-[color:var(--kb-muted)]">Flights</dt><dd className="text-lg font-semibold">{board.totals.totalFlights}</dd></div>
                  <div><dt className="text-[color:var(--kb-muted)]">PIC</dt><dd>{num(board.totals.pic, 1)} h</dd></div>
                  <div><dt className="text-[color:var(--kb-muted)]">Night</dt><dd>{num(board.totals.night, 1)} h</dd></div>
                  <div><dt className="text-[color:var(--kb-muted)]">Cross-country</dt><dd>{num(board.totals.crossCountry, 1)} h</dd></div>
                  <div><dt className="text-[color:var(--kb-muted)]">Landings day/night</dt><dd>{board.totals.dayLandings} / {board.totals.nightLandings}</dd></div>
                </dl>
                <button type="button" className={`${btnCls} mt-2`} onClick={() => onRoomChange('logbook')}>Logbook room</button>
              </Section>
            </div>
          </div>
        ) : null}

        {room === 'briefing' ? (
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <Section title="METAR / TAF" sub="aviationweather.gov raw reports with issued/report times. Stale is labelled stale; unavailable is plain — never a guessed sky">
              <div className="flex flex-wrap gap-2">
                <input aria-label="Briefing station idents" className={`${inputCls} max-w-xs`} placeholder={selectedPlan ? `${selectedPlan.from},${selectedPlan.to}` : 'KPOU,KALB'} value={briefIds} onChange={(e) => setBriefIds(e.target.value)} />
                <button type="button" className={btnCls} disabled={busy} onClick={() => void fetchBriefing()}><CloudSun className="h-4 w-4" aria-hidden /> Fetch briefing</button>
              </div>
              {briefError ? <p className="mt-2 rounded-lg bg-[color:var(--kb-amber-wash)] px-3 py-2 text-sm text-[color:var(--kb-amber-ink)]">{briefError}</p> : null}
              {metars ? (
                metars.reports?.length ? (
                  <ul className="mt-3 space-y-2">
                    {metars.reports.map((m: Rec) => (
                      <li key={m.icaoId} className="rounded-lg border border-[color:var(--kb-line)] bg-[color:var(--kb-card)] p-3 text-sm">
                        <p><span className="font-semibold">{m.icaoId} METAR</span> <span className="text-[color:var(--kb-muted-2)]">observed {fmtWhen(m.observedTime ?? m.reportTime)} · {ageWords(m.observedTime ?? m.reportTime)} · source {metars.source}</span></p>
                        <p className="mt-1 font-mono text-xs">{m.rawText}</p>
                        <p className="mt-1 text-[color:var(--kb-muted-2)]">
                          Wind {m.windDir ?? '—'}° at {m.windSpd ?? '—'} kt{m.windGust ? ` gusting ${m.windGust}` : ''} · visibility {m.visibilityMi ?? '—'} mi · temp/dewpoint {m.tempC ?? '—'}°C / {m.dewpC ?? '—'}°C · altimeter {m.altim ?? '—'}
                          {m.flightCategory && m.flightCategory !== 'UNK'
                            ? m.flightCategorySource === 'derived'
                              ? ` · category derived by Concord from the reported visibility/ceiling: ${m.flightCategory} (not source-reported)`
                              : ` · category as reported by source: ${m.flightCategory}`
                            : ' · flight category not reported'}
                        </p>
                        {m.clouds?.length ? <p className="text-[color:var(--kb-muted-2)]">Clouds: {m.clouds.map((cl: Rec) => `${cl.cover}${cl.base != null ? ` ${num(cl.base)} ft` : ''}`).join(', ')}</p> : null}
                        {m.invalidFields?.length ? <p className="font-medium text-[color:var(--kb-amber-ink)]">Invalid source field(s) not read: {m.invalidFields.join(', ')} — those values are not checked weather.</p> : null}
                      </li>
                    ))}
                  </ul>
                ) : <Empty>The source returned no METARs for those stations. That is not “clear skies” — check the station idents and an official briefing.</Empty>
              ) : null}
              {metars?.note ? <p className="mt-2 text-sm text-[color:var(--kb-amber-ink)]">{metars.note}</p> : null}
              {metars?.missingStations?.length && !metars?.note ? <p className="mt-2 text-sm text-[color:var(--kb-amber-ink)]">No METAR returned for: {metars.missingStations.join(', ')} — not checked, not clear skies.</p> : null}
              {tafs ? (
                tafs.forecasts?.length ? (
                  <ul className="mt-3 space-y-2">
                    {tafs.forecasts.map((t: Rec) => (
                      <li key={t.icaoId} className="rounded-lg border border-[color:var(--kb-line)] bg-[color:var(--kb-card)] p-3 text-sm">
                        <p><span className="font-semibold">{t.icaoId} TAF</span> <span className="text-[color:var(--kb-muted-2)]">issued {fmtWhen(t.issueTime)} · {tafAgeWords(t.issueTime, t.validTimeTo)} · valid {fmtWhen(t.validTimeFrom)} → {fmtWhen(t.validTimeTo)} · source {tafs.source}</span></p>
                        <p className="mt-1 font-mono text-xs">{t.rawText}</p>
                        {t.invalidFields?.length ? <p className="font-medium text-[color:var(--kb-amber-ink)]">Invalid source field(s) not read: {t.invalidFields.join(', ')} — that forecast window is not checked.</p> : null}
                      </li>
                    ))}
                  </ul>
                ) : <Empty>The source returned no TAFs for those stations — many small fields have none. Absence here is not a forecast.</Empty>
              ) : null}
              {tafs?.note ? <p className="mt-2 text-sm text-[color:var(--kb-amber-ink)]">{tafs.note}</p> : null}
              {tafs?.missingStations?.length && !tafs?.note ? <p className="mt-2 text-sm text-[color:var(--kb-amber-ink)]">No TAF returned for: {tafs.missingStations.join(', ')} — absence is not a forecast.</p> : null}
            </Section>

            <div className="min-w-0 space-y-4">
              <Section title="NOTAMs" sub="FAA NOTAM API when the operator has configured it — otherwise plainly unavailable, never “no NOTAMs”">
                <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                  const icao = (briefIds.split(',')[0] || selectedPlan?.from || '').trim().toUpperCase();
                  if (!icao) { setNotamResult('Enter a station ident above or select a plan first.'); return; }
                  const r = await externalRun('notams-fetch', { icao });
                  if (r.data?.ok) setNotamResult(`${icao}: ${r.data.result.totalCount ?? r.data.result.items?.length ?? 0} NOTAM(s) from ${r.data.result.source}. Read each NOTAM in full before flight.`);
                  else setNotamResult(`NOTAMs for ${icao} are unavailable in Concord right now (operator key not configured or source down). That does NOT mean there are no NOTAMs — check NOTAM Search / your official briefing.`);
                }}>Fetch NOTAMs</button>
                {notamResult ? <p className="mt-2 text-sm text-[color:var(--kb-ink-3)]">{notamResult}</p> : null}
              </Section>

              <Section title="TFRs & airspace" sub="TFR list from tfr.faa.gov when reachable. No airspace shapes are drawn on the schematic — absence of a layer is not empty sky">
                <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                  const r = await externalRun('airspace-tfrs', {});
                  if (r.data?.ok) setTfrResult(r.data.result);
                  else setTfrResult('TFR source unavailable right now — that does NOT mean there are no TFRs. Check tfr.faa.gov before flight.');
                }}><Radar className="h-4 w-4" aria-hidden /> Fetch current TFRs</button>
                {typeof tfrResult === 'string' ? <p className="mt-2 text-sm text-[color:var(--kb-amber-ink)]">{tfrResult}</p> : null}
                {tfrResult && typeof tfrResult !== 'string' ? (
                  <div className="mt-2 text-sm">
                    <p className="text-[color:var(--kb-muted-2)]">{tfrResult.count} TFR(s) listed by {tfrResult.source}{tfrResult.shown != null && tfrResult.shown < tfrResult.count ? ` (showing first ${tfrResult.shown})` : ''}, fetched {fmtWhen(tfrResult.fetchedAt)}. This list is not plotted on the schematic and may not cover your route — verify on official charts.</p>
                    <ul className="mt-2 max-h-64 space-y-1.5 overflow-y-auto">
                      {(tfrResult.tfrs || []).slice(0, 25).map((t: Rec, i: number) => (
                        <li key={i} className="rounded-lg bg-[color:var(--kb-wash)] px-3 py-2">{t.description || t.type || t.notamId || 'TFR'} {t.state ? `· ${t.state}` : ''} {t.creationDate ? `· created ${t.creationDate}` : ''}</li>
                      ))}
                    </ul>
                    {(tfrResult.tfrs || []).length > 25 ? <p className="mt-1 text-[color:var(--kb-muted)]">+{(tfrResult.tfrs || []).length - 25} more in the source list — narrow on tfr.faa.gov.</p> : null}
                  </div>
                ) : null}
              </Section>

              <Section title="Winds aloft" sub="Open-Meteo modelled winds at pressure levels for the selected plan’s departure coordinates — a model, not a winds-aloft forecast product">
                <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                  const line = board.routeLines.find((l) => l.planId === selectedPlan?.id) || board.routeLines[0];
                  const coords = selectedPlan?.fromCoords || line?.fromCoords;
                  if (!coords) { setWindsResult('No sourced departure coordinates on the selected plan — winds aloft are not fetched for a guessed position.'); return; }
                  const r = await externalRun('wx-overlay', { lat: coords.lat, lng: coords.lng });
                  if (r.data?.ok && r.data.result?.windsAloft?.length) setWindsResult(r.data.result);
                  else setWindsResult('Winds-aloft model unavailable right now — use the official FB winds-aloft forecast for planning.');
                }}><Wind className="h-4 w-4" aria-hidden /> Fetch modelled winds aloft</button>
                {typeof windsResult === 'string' ? <p className="mt-2 text-sm text-[color:var(--kb-amber-ink)]">{windsResult}</p> : null}
                {windsResult && typeof windsResult !== 'string' ? (
                  <div className="mt-2 text-sm">
                    <p className="text-[color:var(--kb-muted-2)]">Source: {windsResult.source}{windsResult.windsValidTime ? ` · model valid ${fmtWhen(windsResult.windsValidTime)}` : ''}. Modelled values at pressure levels — compare with the official FB product before flight.</p>
                    <ul className="mt-2 space-y-1">
                      {windsResult.windsAloft.map((w: Rec, i: number) => (
                        <li key={i} className="rounded-lg bg-[color:var(--kb-wash)] px-3 py-2">
                          {w.altitude_ft ? `≈${num(w.altitude_ft)} ft (${w.level_hpa} hPa)` : 'Level'}: wind {w.windDir_deg ?? '—'}° at {w.windSpeed_kt ?? '—'} kt{w.temp_c != null ? ` · ${w.temp_c}°C` : ''}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </Section>

              <Section title="Approach plates & chart editions" sub="Plate index from aviationapi.com (FAA d-TPP); chart editions from the FAA catalog when reachable. Always fly with current official charts">
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                    const apt = (briefIds.split(',')[0] || selectedPlan?.to || '').trim().toUpperCase();
                    if (!apt) { setPlatesResult('Enter a station ident above or select a plan first.'); return; }
                    const r = await externalRun('approach-plates', { apt });
                    if (r.data?.ok) setPlatesResult(r.data.result);
                    else setPlatesResult(`No plate index returned for ${apt} — the field may have no published terminal procedures, or the source is unavailable. Verify in the Chart Supplement / d-TPP.`);
                  }}>Plate index</button>
                  <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                    const r = await externalRun('chart-catalog', { kind: 'sectional' });
                    if (r.data?.ok) setCatalogResult(r.data.result);
                    else setCatalogResult('Chart edition catalog unavailable right now — check the FAA chart cycle before relying on any chart date.');
                  }}><MapIcon className="h-4 w-4" aria-hidden /> Sectional editions</button>
                </div>
                {typeof platesResult === 'string' ? <p className="mt-2 text-sm text-[color:var(--kb-amber-ink)]">{platesResult}</p> : null}
                {platesResult && typeof platesResult !== 'string' ? (
                  <div className="mt-2 text-sm">
                    <p className="text-[color:var(--kb-muted-2)]">Source: {platesResult.source}. Index only — open the current plate from an official source before use.</p>
                    <ul className="mt-1 max-h-48 space-y-1 overflow-y-auto">
                      {(platesResult.charts || []).slice(0, 30).map((pl: Rec, i: number) => (
                        <li key={i} className="rounded-lg bg-[color:var(--kb-wash)] px-3 py-2">{pl.name || 'Chart'}{pl.category ? ` · ${String(pl.category).replaceAll('_', ' ')}` : ''}{pl.pdfName ? ` · file ${pl.pdfName}` : ''}{pl.cycle ? ` · cycle ${pl.cycle}` : ' · cycle not in source record'}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {typeof catalogResult === 'string' ? <p className="mt-2 text-sm text-[color:var(--kb-amber-ink)]">{catalogResult}</p> : null}
                {catalogResult && typeof catalogResult !== 'string' ? (
                  <div className="mt-2 text-sm">
                    <p className="text-[color:var(--kb-muted-2)]">Source: {catalogResult.source}. {catalogResult.note}</p>
                    {catalogResult.editions?.length ? (
                      <ul className="mt-1 max-h-48 space-y-1 overflow-y-auto">
                        {catalogResult.editions.slice(0, 20).map((e: Rec, i: number) => (
                          <li key={i} className="rounded-lg bg-[color:var(--kb-wash)] px-3 py-2">{e.name || e.title || e.chart || 'Edition'}{e.editionDate || e.date ? ` · ${e.editionDate || e.date}` : ''}{e.expirationDate ? ` · expires ${e.expirationDate}` : ''}</li>
                        ))}
                      </ul>
                    ) : <p className="mt-1 text-[color:var(--kb-muted-2)]">Edition index returned no entries — layer descriptors only. Do not treat this as a current-edition confirmation.</p>}
                  </div>
                ) : null}
              </Section>
            </div>
          </div>
        ) : null}

        {room === 'aircraft' ? (
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <div className="min-w-0 space-y-4">
              <Section title="Aircraft records" sub="Performance figures are operator-entered from the POH; blank stays “not recorded” and calculators refuse rather than assume">
                {board.aircraft.length ? (
                  <ul className="space-y-2">
                    {board.aircraft.map((a) => (
                      <li key={a.id} className="rounded-lg border border-[color:var(--kb-line)] bg-[color:var(--kb-card)] p-3 text-sm">
                        <p><span className="font-semibold">{a.tail}</span> {a.make} {a.model}{a.year ? ` (${a.year})` : ''}</p>
                        <p className="text-[color:var(--kb-muted-2)]">
                          Cruise {a.cruiseKts ? `${a.cruiseKts} kt` : 'not recorded'} · burn {a.fuelBurnGph ? `${a.fuelBurnGph} gph` : 'not recorded'} · capacity {a.fuelCapacityGal ? `${a.fuelCapacityGal} gal` : 'not recorded'} ·
                          max takeoff {a.maxTakeoffWeightLbs ? `${num(a.maxTakeoffWeightLbs)} lb` : 'not recorded'} · empty {a.emptyWeightLbs ? `${num(a.emptyWeightLbs)} lb` : 'not recorded'} · Hobbs {a.hobbsHours != null ? num(a.hobbsHours, 1) : 'not recorded'} · Tach {a.tachHours != null ? num(a.tachHours, 1) : 'not recorded'}
                        </p>
                        <div className="mt-1 flex flex-wrap gap-1">
                          <button type="button" className={btnCls} onClick={() => setWb((s) => ({ ...s, emptyWeight: a.emptyWeightLbs ? String(a.emptyWeightLbs) : s.emptyWeight, maxGross: a.maxTakeoffWeightLbs ? String(a.maxTakeoffWeightLbs) : s.maxGross }))}>
                            Prefill W&B from record
                          </button>
                          <ArmDelete label={`Delete aircraft ${a.tail}`} consequence="Delete this aircraft record? If plans, logbook entries, or tracks still name it, the delete is refused with those counts — records are never left pointing at a deleted aircraft."
                            onConfirm={() => void run('aircraft-delete', { id: a.id }, `Aircraft ${a.tail} deleted.`)} />
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : <Empty>No aircraft records yet.</Empty>}
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <Lbl label="Tail number"><input aria-label="Tail number" className={inputCls} placeholder="N12345" value={acForm.tail} onChange={(e) => setAcForm({ ...acForm, tail: e.target.value })} /></Lbl>
                  <Lbl label="Make"><input aria-label="Aircraft make" className={inputCls} placeholder="Cessna" value={acForm.make} onChange={(e) => setAcForm({ ...acForm, make: e.target.value })} /></Lbl>
                  <Lbl label="Model"><input aria-label="Aircraft model" className={inputCls} placeholder="172S" value={acForm.model} onChange={(e) => setAcForm({ ...acForm, model: e.target.value })} /></Lbl>
                  <Lbl label="Cruise kt (POH)"><input aria-label="Cruise knots" type="number" className={inputCls} value={acForm.cruiseKts} onChange={(e) => setAcForm({ ...acForm, cruiseKts: e.target.value })} /></Lbl>
                  <Lbl label="Fuel burn gph (POH)"><input aria-label="Fuel burn gph" type="number" className={inputCls} value={acForm.fuelBurnGph} onChange={(e) => setAcForm({ ...acForm, fuelBurnGph: e.target.value })} /></Lbl>
                  <Lbl label="Fuel capacity gal"><input aria-label="Fuel capacity gallons" type="number" className={inputCls} value={acForm.fuelCapacityGal} onChange={(e) => setAcForm({ ...acForm, fuelCapacityGal: e.target.value })} /></Lbl>
                  <Lbl label="Max takeoff weight lb"><input aria-label="Max takeoff weight" type="number" className={inputCls} value={acForm.maxTakeoffWeightLbs} onChange={(e) => setAcForm({ ...acForm, maxTakeoffWeightLbs: e.target.value })} /></Lbl>
                  <Lbl label="Empty weight lb"><input aria-label="Empty weight" type="number" className={inputCls} value={acForm.emptyWeightLbs} onChange={(e) => setAcForm({ ...acForm, emptyWeightLbs: e.target.value })} /></Lbl>
                  <Lbl label="Hobbs hours"><input aria-label="Hobbs hours" type="number" className={inputCls} value={acForm.hobbsHours} onChange={(e) => setAcForm({ ...acForm, hobbsHours: e.target.value })} /></Lbl>
                </div>
                <button type="button" className={`${btnCls} mt-3`} disabled={busy || !acForm.tail.trim() || !acForm.make.trim() || !acForm.model.trim()} onClick={async () => {
                  const n = (v: string) => (v.trim() === '' ? undefined : Number(v));
                  const res = await run('aircraft-add', {
                    tail: acForm.tail, make: acForm.make, model: acForm.model,
                    cruiseKts: n(acForm.cruiseKts), fuelBurnGph: n(acForm.fuelBurnGph),
                    fuelCapacityGal: n(acForm.fuelCapacityGal), maxTakeoffWeightLbs: n(acForm.maxTakeoffWeightLbs),
                    emptyWeightLbs: n(acForm.emptyWeightLbs), hobbsHours: n(acForm.hobbsHours),
                  });
                  if (res?.aircraft) {
                    setNotice(`Aircraft ${res.aircraft.tail} recorded. Figures left blank stay “not recorded” — calculators will refuse rather than assume them.`);
                    setAcForm({ tail: '', make: '', model: '', cruiseKts: '', fuelBurnGph: '', fuelCapacityGal: '', maxTakeoffWeightLbs: '', emptyWeightLbs: '', hobbsHours: '' });
                  }
                }}><Plane className="h-4 w-4" aria-hidden /> Add aircraft record</button>
              </Section>

              <Section title="Fuel stops" sub="Arithmetic from the aircraft record’s cruise/burn/capacity plus your reserve — refuses when any input is unrecorded. Fuel availability and prices are never claimed">
                <div className="grid gap-3 sm:grid-cols-3">
                  <Lbl label="Aircraft">
                    <select aria-label="Fuel stops aircraft" className={inputCls} value={fuelForm.aircraftId} onChange={(e) => setFuelForm({ ...fuelForm, aircraftId: e.target.value })}>
                      <option value="">Choose aircraft</option>
                      {board.aircraft.map((a) => <option key={a.id} value={a.id}>{a.tail}</option>)}
                    </select>
                  </Lbl>
                  <Lbl label="Total distance NM"><input aria-label="Total distance nautical miles" type="number" className={inputCls} value={fuelForm.totalDistanceNm} onChange={(e) => setFuelForm({ ...fuelForm, totalDistanceNm: e.target.value })} /></Lbl>
                  <Lbl label="Reserve minutes"><input aria-label="Fuel reserve minutes" type="number" className={inputCls} value={fuelForm.reserveMinutes} onChange={(e) => setFuelForm({ ...fuelForm, reserveMinutes: e.target.value })} /></Lbl>
                </div>
                <button type="button" className={`${btnCls} mt-3`} disabled={busy || !fuelForm.aircraftId || !fuelForm.totalDistanceNm} onClick={async () => {
                  const r = await lensRun({ domain: 'aviation', action: 'fuel-stops-calc', input: { aircraftId: fuelForm.aircraftId, totalDistanceNm: Number(fuelForm.totalDistanceNm), reserveMinutes: fuelForm.reserveMinutes.trim() === '' ? undefined : Number(fuelForm.reserveMinutes) }, inlineError: true });
                  setFuelResult(r.data?.ok ? r.data.result : { error: cleanError(r.data?.error) });
                }}>Calculate fuel stops</button>
                {fuelResult ? (
                  fuelResult.error || fuelResult.notComputed || fuelResult.missingInputs ? (
                    <p className="mt-2 rounded-lg bg-[color:var(--kb-amber-wash)] px-3 py-2 text-sm text-[color:var(--kb-amber-ink)]">{fuelResult.message || fuelResult.error || `Not computed — missing: ${(fuelResult.missingInputs || []).join(', ')}`}</p>
                  ) : (
                    <p className="mt-2 rounded-lg bg-[color:var(--kb-wash)] px-3 py-2 text-sm">
                      {num(fuelResult.totalDistanceNm)} NM at {fuelResult.cruiseKts} kt / {fuelResult.fuelBurnGph} gph: {fuelResult.totalTimeHr} h, {fuelResult.totalFuelGal} gal including {fuelResult.reserveGal} gal reserve.
                      Max leg {num(fuelResult.maxLegNm)} NM on {fuelResult.usableFuelGal} usable gal → <strong>{fuelResult.fuelStopsRequired} fuel stop(s)</strong> by arithmetic.
                      Still-air, no wind, no taxi/climb allowance — plan stops at airports whose fuel you have verified.
                    </p>
                  )
                ) : null}
              </Section>
            </div>

            <div className="min-w-0 space-y-4">
              <Section title="Weight & balance check" sub="Gross = empty + stations; CG = total moment ÷ gross. “Within limits” only when max gross and the CG envelope are recorded and the arithmetic passes">
                <div className="grid gap-3 sm:grid-cols-2">
                  {([
                    ['emptyWeight', 'Empty weight lb'], ['emptyArm', 'Empty arm in'],
                    ['pilotWeight', 'Pilot lb'], ['pilotArm', 'Pilot arm in'],
                    ['copilotWeight', 'Copilot / front pax lb'], ['copilotArm', 'Copilot arm in'],
                    ['fuelWeight', 'Fuel lb (gal × 6 for avgas)'], ['fuelArm', 'Fuel arm in'],
                    ['cargoWeight', 'Cargo lb'], ['cargoArm', 'Cargo arm in'],
                    ['maxGross', 'Max gross lb (POH)'], ['fwdCGLimit', 'Forward CG limit in'], ['aftCGLimit', 'Aft CG limit in'],
                  ] as const).map(([key, label]) => (
                    <Lbl key={key} label={label}>
                      <input aria-label={label} type="number" className={inputCls} value={wb[key]} onChange={(e) => setWb({ ...wb, [key]: e.target.value })} />
                    </Lbl>
                  ))}
                </div>
                <button type="button" className={`${btnCls} mt-3`} disabled={busy} onClick={async () => {
                  const n = (v: string) => (v.trim() === '' ? undefined : Number(v));
                  const r = await lensRun({
                    domain: 'aviation', action: 'validate-wb', inlineError: true,
                    input: {
                      emptyWeight: n(wb.emptyWeight), emptyArm: n(wb.emptyArm),
                      pilotWeight: n(wb.pilotWeight), pilotArm: n(wb.pilotArm),
                      copilotWeight: n(wb.copilotWeight), copilotArm: n(wb.copilotArm),
                      fuelWeight: n(wb.fuelWeight), fuelArm: n(wb.fuelArm),
                      cargoWeight: n(wb.cargoWeight), cargoArm: n(wb.cargoArm),
                      maxGross: n(wb.maxGross), fwdCGLimit: n(wb.fwdCGLimit), aftCGLimit: n(wb.aftCGLimit),
                    },
                  });
                  setWbResult(r.data?.ok ? r.data.result : { message: cleanError(r.data?.message || r.data?.error) });
                }}><Scale className="h-4 w-4" aria-hidden /> Check weight & balance</button>
                {wbResult ? (
                  <div className={`mt-3 rounded-lg px-3 py-2 text-sm ${wbResult.withinEnvelope === true ? 'bg-emerald-50 text-emerald-950' : wbResult.withinEnvelope === false ? 'bg-[color:var(--kb-red-wash)] text-[color:var(--kb-red-ink)]' : 'bg-[color:var(--kb-amber-wash)] text-[color:var(--kb-amber-ink)]'}`} role="status">
                    {wbResult.grossWeight != null ? <p className="font-semibold">Gross {num(wbResult.grossWeight, 1)} lb · CG {num(wbResult.cg, 2)} in</p> : null}
                    <p>{wbResult.message}</p>
                    {wbResult.issues?.length ? <ul className="mt-1 list-disc pl-5">{wbResult.issues.map((i: Rec, ix: number) => <li key={ix}>{i.message}</li>)}</ul> : null}
                    <p className="mt-1 text-xs">Arms and limits must come from this aircraft’s POH and weight-and-balance record. A blank station counts as 0 lb — check every station before flight.</p>
                  </div>
                ) : null}
              </Section>

              <Section title="Takeoff / landing performance" sub="Simplified Cessna 172 model only (1,500–2,550 lb), density altitude by the FAA-H-8083-25 approximation. Not your aircraft’s POH numbers">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Lbl label="Pressure altitude ft"><input aria-label="Pressure altitude feet" type="number" className={inputCls} value={perf.pressureAlt} onChange={(e) => setPerf({ ...perf, pressureAlt: e.target.value })} /></Lbl>
                  <Lbl label="Outside air temp °C"><input aria-label="Outside air temperature Celsius" type="number" className={inputCls} value={perf.oat} onChange={(e) => setPerf({ ...perf, oat: e.target.value })} /></Lbl>
                  <Lbl label="Weight lb"><input aria-label="Performance weight pounds" type="number" className={inputCls} value={perf.weight} onChange={(e) => setPerf({ ...perf, weight: e.target.value })} /></Lbl>
                  <Lbl label="Headwind kt (blank = 0, stated)"><input aria-label="Headwind knots" type="number" className={inputCls} value={perf.headwind} onChange={(e) => setPerf({ ...perf, headwind: e.target.value })} /></Lbl>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {(['perf-takeoff', 'perf-landing'] as const).map((action) => (
                    <button key={action} type="button" className={btnCls} disabled={busy} onClick={async () => {
                      const n = (v: string) => (v.trim() === '' ? undefined : Number(v));
                      const r = await lensRun({ domain: 'aviation', action, inlineError: true, input: { pressureAlt: n(perf.pressureAlt), oat: n(perf.oat), weight: n(perf.weight), headwind: n(perf.headwind) } });
                      setPerfResult(r.data?.ok ? { ...r.data.result, kind: action } : { error: cleanError(r.data?.error) });
                    }}><Gauge className="h-4 w-4" aria-hidden /> {action === 'perf-takeoff' ? 'Takeoff estimate' : 'Landing estimate'}</button>
                  ))}
                </div>
                {perfResult ? (
                  perfResult.error || perfResult.notComputed || perfResult.missingInputs ? (
                    <p className="mt-2 rounded-lg bg-[color:var(--kb-amber-wash)] px-3 py-2 text-sm text-[color:var(--kb-amber-ink)]">{perfResult.message || perfResult.error || `Not computed — missing: ${(perfResult.missingInputs || []).join(', ')}. Nothing is assumed.`}</p>
                  ) : (
                    <div className="mt-2 rounded-lg bg-[color:var(--kb-wash)] px-3 py-2 text-sm">
                      <p className="font-semibold">{perfResult.kind === 'perf-takeoff' ? 'Takeoff' : 'Landing'} ground roll ≈ {num(perfResult.groundRoll_ft)} ft · over 50 ft obstacle ≈ {num(perfResult.over50ft_ft)} ft</p>
                      <p className="text-[color:var(--kb-muted-2)]">Inputs: pressure altitude {num(perfResult.inputs?.pressureAlt)} ft, OAT {perfResult.inputs?.oat}°C, weight {num(perfResult.inputs?.weight)} lb, headwind {perfResult.inputs?.headwind} kt. Density altitude ≈ {num(perfResult.densityAltitude_ft)} ft ({perfResult.densityAltitudeMethod}).</p>
                      {perfResult.assumptions?.length ? <p className="text-[color:var(--kb-muted-2)]">Assumptions: {perfResult.assumptions.join('; ')}.</p> : null}
                      <p className="font-medium">{perfResult.notes} Runway surface, slope, and technique are not modelled.</p>
                    </div>
                  )
                ) : null}
              </Section>
            </div>
          </div>
        ) : null}

        {room === 'logbook' ? (
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <div className="min-w-0 space-y-4">
              <Section title="Logbook" sub={`${c.logbookEntries} entries · ${num(board.totals.totalHours, 1)} h total. ${board.totals.overlapNote}`}>
                <dl className="mb-3 grid grid-cols-3 gap-2 text-sm">
                  <div><dt className="text-[color:var(--kb-muted)]">PIC</dt><dd className="font-semibold">{num(board.totals.pic, 1)} h</dd></div>
                  <div><dt className="text-[color:var(--kb-muted)]">SIC</dt><dd className="font-semibold">{num(board.totals.sic, 1)} h</dd></div>
                  <div><dt className="text-[color:var(--kb-muted)]">Cross-country</dt><dd className="font-semibold">{num(board.totals.crossCountry, 1)} h</dd></div>
                  <div><dt className="text-[color:var(--kb-muted)]">Night</dt><dd className="font-semibold">{num(board.totals.night, 1)} h</dd></div>
                  <div><dt className="text-[color:var(--kb-muted)]">Instrument</dt><dd className="font-semibold">{num(board.totals.instrument, 1)} h</dd></div>
                  <div><dt className="text-[color:var(--kb-muted)]">Landings D/N</dt><dd className="font-semibold">{board.totals.dayLandings} / {board.totals.nightLandings}</dd></div>
                </dl>
                {board.logbook.length ? (
                  <ul className="space-y-2">
                    {board.logbook.slice(0, 30).map((e) => (
                      <li key={e.id} className="rounded-lg border border-[color:var(--kb-line)] bg-[color:var(--kb-card)] p-3 text-sm">
                        <p><span className="font-semibold">{e.date} · {e.from} → {e.to}</span> · {num(e.totalHours, 1)} h · {e.tail || 'aircraft record removed'}</p>
                        <p className="text-[color:var(--kb-muted-2)]">
                          PIC {num(e.pic, 1)} · XC {num(e.crossCountry, 1)} · night {num(e.night, 1)} · instrument {num(e.instrument, 1)} · landings {e.dayLandings} day / {e.nightLandings} night
                          {e.conditions ? ` · conditions as logged: ${e.conditions}` : ''}
                        </p>
                        {e.remarks ? <p className="text-[color:var(--kb-muted-2)]">{e.remarks}</p> : null}
                        <ArmDelete label={`Delete logbook entry ${e.date} ${e.from} to ${e.to}`} consequence="Delete this logbook entry? Hobbs on the aircraft rolls back by its recorded hours. This is your record — Concord cannot restore it."
                          onConfirm={() => void run('logbook-delete', { id: e.id }, 'Logbook entry deleted; Hobbs rolled back by its recorded hours.')} />
                      </li>
                    ))}
                  </ul>
                ) : <Empty>No logbook entries yet. Totals above are honestly zero — add your first flight below. This logbook is a personal record, not a substitute for your official logbook.</Empty>}
                {board.logbook.length > 30 ? <p className="mt-2 text-sm text-[color:var(--kb-muted)]">Showing newest 30 of {board.logbook.length} — export carries every entry.</p> : null}
              </Section>

              <Section title="Track logs" sub="Operator-entered points only, each timestamped when recorded. No device GPS is read and no live position is claimed">
                {board.tracks.length ? (
                  <ul className="space-y-2 text-sm">
                    {board.tracks.slice(0, 10).map((t) => (
                      <li key={t.id} className="rounded-lg border border-[color:var(--kb-line)] bg-[color:var(--kb-card)] p-3">
                        <p><span className="font-semibold">{t.tail}</span> {t.from || '—'} → {t.to || '—'} · {t.endedAt ? `ended ${fmtWhen(t.endedAt)}` : 'open track'}</p>
                        <p className="text-[color:var(--kb-muted-2)]">{t.points?.length || 0} recorded point(s) · {num(t.totalDistanceNm, 2)} NM between recorded points · max altitude {t.maxAltitudeFt != null ? `${num(t.maxAltitudeFt)} ft as entered` : 'not recorded'}</p>
                        {t.points?.length ? <p className="text-[color:var(--kb-muted-2)]">Last point {t.points[t.points.length - 1].lat}, {t.points[t.points.length - 1].lng} at {fmtWhen(t.points[t.points.length - 1].timestamp)} (operator-entered)</p> : null}
                        {!t.endedAt ? (
                          <div className="mt-2 grid gap-2 sm:grid-cols-2">
                            <Lbl label="Latitude"><input aria-label={`Track latitude ${t.tail}`} type="number" className={inputCls} value={trackForm.lat} onChange={(e) => setTrackForm({ ...trackForm, lat: e.target.value })} /></Lbl>
                            <Lbl label="Longitude"><input aria-label={`Track longitude ${t.tail}`} type="number" className={inputCls} value={trackForm.lng} onChange={(e) => setTrackForm({ ...trackForm, lng: e.target.value })} /></Lbl>
                            <Lbl label="Altitude ft"><input aria-label={`Track altitude ${t.tail}`} type="number" className={inputCls} value={trackForm.altitudeFt} onChange={(e) => setTrackForm({ ...trackForm, altitudeFt: e.target.value })} /></Lbl>
                            <Lbl label="Ground speed kt"><input aria-label={`Track ground speed ${t.tail}`} type="number" className={inputCls} value={trackForm.groundSpeedKts} onChange={(e) => setTrackForm({ ...trackForm, groundSpeedKts: e.target.value })} /></Lbl>
                            <div className="flex flex-wrap gap-2 sm:col-span-2">
                              <button type="button" className={btnCls} disabled={busy || !trackForm.lat || !trackForm.lng} onClick={() => void run('track-logs-append', { trackId: t.id, lat: Number(trackForm.lat), lng: Number(trackForm.lng), altitudeFt: trackForm.altitudeFt.trim() === '' ? undefined : Number(trackForm.altitudeFt), groundSpeedKts: trackForm.groundSpeedKts.trim() === '' ? undefined : Number(trackForm.groundSpeedKts) }, 'Track point recorded with its timestamp. It is operator-entered, not a live GPS fix.')}>Record point</button>
                              <button type="button" className={btnCls} disabled={busy} onClick={() => void run('track-logs-end', { trackId: t.id }, 'Track ended. Distance is between recorded points only.')}>End track</button>
                            </div>
                          </div>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : <Empty>No track logs. Start one below and record points by hand — Concord does not read your device GPS here.</Empty>}
                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  <Lbl label="Aircraft">
                    <select aria-label="Track aircraft" className={inputCls} value={trackForm.aircraftId} onChange={(e) => setTrackForm({ ...trackForm, aircraftId: e.target.value })}>
                      <option value="">Choose aircraft</option>
                      {board.aircraft.map((a) => <option key={a.id} value={a.id}>{a.tail}</option>)}
                    </select>
                  </Lbl>
                  <Lbl label="From"><input aria-label="Track from" className={inputCls} placeholder="KPOU" value={trackForm.from} onChange={(e) => setTrackForm({ ...trackForm, from: e.target.value })} /></Lbl>
                  <Lbl label="To"><input aria-label="Track to" className={inputCls} placeholder="KALB" value={trackForm.to} onChange={(e) => setTrackForm({ ...trackForm, to: e.target.value })} /></Lbl>
                </div>
                <button type="button" className={`${btnCls} mt-3`} disabled={busy || !trackForm.aircraftId} onClick={() => void run('track-logs-start', { aircraftId: trackForm.aircraftId, from: trackForm.from || undefined, to: trackForm.to || undefined }, 'Track started. Record points by hand — no live position is being tracked.')}>Start track log</button>
              </Section>
            </div>

            <div className="min-w-0 space-y-4">
              <Section title="Add logbook entry" sub="Adding rolls the aircraft Hobbs forward by total hours; deleting the entry rolls it back by the same amount">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Lbl label="Aircraft">
                    <select aria-label="Logbook aircraft" className={inputCls} value={logForm.aircraftId} onChange={(e) => setLogForm({ ...logForm, aircraftId: e.target.value })}>
                      <option value="">Choose aircraft</option>
                      {board.aircraft.map((a) => <option key={a.id} value={a.id}>{a.tail} — {a.make} {a.model}</option>)}
                    </select>
                  </Lbl>
                  <Lbl label="Date"><input aria-label="Logbook date" type="date" className={inputCls} value={logForm.date} onChange={(e) => setLogForm({ ...logForm, date: e.target.value })} /></Lbl>
                  <Lbl label="From"><input aria-label="Logbook from" className={inputCls} placeholder="KPOU" value={logForm.from} onChange={(e) => setLogForm({ ...logForm, from: e.target.value })} /></Lbl>
                  <Lbl label="To"><input aria-label="Logbook to" className={inputCls} placeholder="KALB" value={logForm.to} onChange={(e) => setLogForm({ ...logForm, to: e.target.value })} /></Lbl>
                  <Lbl label="Total hours"><input aria-label="Total hours" type="number" step="0.1" className={inputCls} value={logForm.totalHours} onChange={(e) => setLogForm({ ...logForm, totalHours: e.target.value })} /></Lbl>
                  <Lbl label="PIC hours"><input aria-label="PIC hours" type="number" step="0.1" className={inputCls} value={logForm.pic} onChange={(e) => setLogForm({ ...logForm, pic: e.target.value })} /></Lbl>
                  <Lbl label="Cross-country hours"><input aria-label="Cross-country hours" type="number" step="0.1" className={inputCls} value={logForm.crossCountry} onChange={(e) => setLogForm({ ...logForm, crossCountry: e.target.value })} /></Lbl>
                  <Lbl label="Night hours"><input aria-label="Night hours" type="number" step="0.1" className={inputCls} value={logForm.night} onChange={(e) => setLogForm({ ...logForm, night: e.target.value })} /></Lbl>
                  <Lbl label="Instrument hours"><input aria-label="Instrument hours" type="number" step="0.1" className={inputCls} value={logForm.instrument} onChange={(e) => setLogForm({ ...logForm, instrument: e.target.value })} /></Lbl>
                  <Lbl label="Day landings"><input aria-label="Day landings" type="number" className={inputCls} value={logForm.dayLandings} onChange={(e) => setLogForm({ ...logForm, dayLandings: e.target.value })} /></Lbl>
                  <Lbl label="Night landings"><input aria-label="Night landings" type="number" className={inputCls} value={logForm.nightLandings} onChange={(e) => setLogForm({ ...logForm, nightLandings: e.target.value })} /></Lbl>
                  <Lbl label="Remarks"><input aria-label="Logbook remarks" className={inputCls} placeholder="TEST flight" value={logForm.remarks} onChange={(e) => setLogForm({ ...logForm, remarks: e.target.value })} /></Lbl>
                </div>
                <button type="button" className={`${btnCls} mt-3`} disabled={busy || !logForm.aircraftId || !logForm.date || !logForm.from || !logForm.to || !logForm.totalHours} onClick={async () => {
                  const n = (v: string) => (v.trim() === '' ? undefined : Number(v));
                  const res = await run('logbook-add', {
                    aircraftId: logForm.aircraftId, date: logForm.date,
                    from: logForm.from.toUpperCase(), to: logForm.to.toUpperCase(),
                    totalHours: Number(logForm.totalHours), pic: n(logForm.pic), night: n(logForm.night),
                    crossCountry: n(logForm.crossCountry), instrument: n(logForm.instrument),
                    dayLandings: n(logForm.dayLandings), nightLandings: n(logForm.nightLandings),
                    remarks: logForm.remarks,
                  });
                  if (res?.entry) {
                    setNotice(`Logged ${res.entry.from} → ${res.entry.to}, ${res.entry.totalHours} h. Hobbs rolled forward by the same hours.`);
                    setLogForm({ aircraftId: '', date: '', from: '', to: '', totalHours: '', pic: '', night: '', crossCountry: '', instrument: '', dayLandings: '', nightLandings: '', remarks: '' });
                  }
                }}>Add logbook entry</button>
              </Section>

              <Section title="Endorsements & ratings" sub="Your records of privileges — Concord does not verify them against FAA records, and an entry here grants nothing">
                {board.endorsements.length || board.ratings.length ? (
                  <ul className="space-y-2 text-sm">
                    {board.ratings.map((r) => (
                      <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[color:var(--kb-line)] bg-[color:var(--kb-card)] p-3">
                        <span><strong>Rating:</strong> {String(r.kind).replaceAll('_', ' ')}{r.date ? ` · ${r.date}` : ''}{r.notes ? ` · ${r.notes}` : ''}</span>
                        <ArmDelete label={`Delete rating ${r.kind}`} consequence="Delete this rating record?" onConfirm={() => void run('rating-delete', { id: r.id }, 'Rating record deleted.')} />
                      </li>
                    ))}
                    {board.endorsements.map((e) => (
                      <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[color:var(--kb-line)] bg-[color:var(--kb-card)] p-3">
                        <span><strong>Endorsement:</strong> {String(e.kind).replaceAll('_', ' ')} · CFI {e.cfiName}{e.date ? ` · ${e.date}` : ''}{e.notes ? ` · ${e.notes}` : ''}</span>
                        <ArmDelete label={`Delete endorsement ${e.kind}`} consequence="Delete this endorsement record?" onConfirm={() => void run('endorsement-delete', { id: e.id }, 'Endorsement record deleted.')} />
                      </li>
                    ))}
                  </ul>
                ) : <Empty>No endorsement or rating records yet.</Empty>}
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <Lbl label="Endorsement kind">
                    <select aria-label="Endorsement kind" className={inputCls} value={endorseForm.kind} onChange={(e) => setEndorseForm({ ...endorseForm, kind: e.target.value })}>
                      {['solo', 'solo_cross_country', 'complex', 'high_performance', 'tailwheel', 'high_altitude', 'flight_review', 'ipc', 'checkride_recommendation', 'knowledge_test', 'practical_test', 'type_specific', 'other'].map((k) => <option key={k} value={k}>{k.replaceAll('_', ' ')}</option>)}
                    </select>
                  </Lbl>
                  <Lbl label="CFI name"><input aria-label="Endorsement CFI name" className={inputCls} value={endorseForm.cfiName} onChange={(e) => setEndorseForm({ ...endorseForm, cfiName: e.target.value })} /></Lbl>
                  <Lbl label="Date"><input aria-label="Endorsement date" type="date" className={inputCls} value={endorseForm.date} onChange={(e) => setEndorseForm({ ...endorseForm, date: e.target.value })} /></Lbl>
                  <Lbl label="Notes"><input aria-label="Endorsement notes" className={inputCls} value={endorseForm.notes} onChange={(e) => setEndorseForm({ ...endorseForm, notes: e.target.value })} /></Lbl>
                </div>
                <button type="button" className={`${btnCls} mt-2`} disabled={busy || !endorseForm.cfiName.trim() || !endorseForm.date} onClick={() => void run('endorsement-add', { kind: endorseForm.kind, cfiName: endorseForm.cfiName, date: endorseForm.date, notes: endorseForm.notes }, 'Endorsement recorded as your record — not verified against FAA records.')}>Record endorsement</button>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <Lbl label="Rating kind">
                    <select aria-label="Rating kind" className={inputCls} value={ratingForm.kind} onChange={(e) => setRatingForm({ ...ratingForm, kind: e.target.value })}>
                      {['student_pilot', 'sport_pilot', 'recreational_pilot', 'private_pilot', 'commercial_pilot', 'atp', 'instrument_airplane', 'multi_engine_land', 'single_engine_sea', 'multi_engine_sea', 'cfi', 'cfii', 'mei', 'type_rating', 'glider', 'rotorcraft', 'other'].map((k) => <option key={k} value={k}>{k.replaceAll('_', ' ')}</option>)}
                    </select>
                  </Lbl>
                  <Lbl label="Date"><input aria-label="Rating date" type="date" className={inputCls} value={ratingForm.date} onChange={(e) => setRatingForm({ ...ratingForm, date: e.target.value })} /></Lbl>
                </div>
                <button type="button" className={`${btnCls} mt-2`} disabled={busy || !ratingForm.date} onClick={() => void run('rating-add', { kind: ratingForm.kind, dateEarned: ratingForm.date, notes: ratingForm.notes }, 'Rating recorded as your record — not verified against FAA records.')}>Record rating</button>
              </Section>
            </div>
          </div>
        ) : null}

        {room === 'currency' ? (
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <Section title="Currency — simplified model" sub={board.currency.basis}>
              <ul className="space-y-3 text-sm">
                {([
                  ['Flight review', board.currency.flightReview],
                  ['Instrument proficiency check', board.currency.ipc],
                  ['Medical', board.currency.medical],
                ] as const).map(([label, v]) => (
                  <li key={label} className="rounded-lg border border-[color:var(--kb-line)] bg-[color:var(--kb-card)] p-3">
                    <span className="font-semibold">{label}:</span> {v.state}
                    {v.lastDate ? <span className="text-[color:var(--kb-muted-2)]"> · last recorded {v.lastDate}{v.daysSince != null ? ` (${v.daysSince} days ago)` : ''}{v.kind ? ` · ${String(v.kind).replaceAll('_', ' ')}` : ''}</span> : <span className="text-[color:var(--kb-muted-2)]"> · add the event record below — “no record” never reads as current</span>}
                  </li>
                ))}
                <li className="rounded-lg border border-[color:var(--kb-line)] bg-[color:var(--kb-card)] p-3">
                  <span className="font-semibold">Passenger carrying (from logbook landings):</span>
                  <span className="block text-[color:var(--kb-ink-3)]">Day — {board.currency.passenger90.dayState}. Night — {board.currency.passenger90.nightState}.</span>
                  <span className="text-[color:var(--kb-muted-2)]">Takeoffs and full-stop status are not recorded separately, so this counts recorded landings only. 14 CFR 61.57 requires 3 takeoffs and landings (full-stop at night) — verify against your logbook.</span>
                </li>
                <li className="rounded-lg border border-[color:var(--kb-line)] bg-[color:var(--kb-card)] p-3">
                  <span className="font-semibold">IFR experience:</span> {board.currency.ifr180.state}.
                  <span className="block text-[color:var(--kb-muted-2)]">Holding procedures and course tracking are not recorded here, so this can never by itself establish IFR currency.</span>
                </li>
              </ul>
            </Section>
            <div className="min-w-0 space-y-4">
              <Section title="Record a currency event" sub="Dates only — certificate numbers are never asked for, and any legacy number on file is stripped from board and export">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Lbl label="Event kind">
                    <select aria-label="Currency event kind" className={inputCls} value={currForm.kind} onChange={(e) => setCurrForm({ ...currForm, kind: e.target.value })}>
                      <option value="flight_review">Flight review</option>
                      <option value="ipc">IPC</option>
                      <option value="medical_first_class">Medical — first class</option>
                      <option value="medical_second_class">Medical — second class</option>
                      <option value="medical_third_class">Medical — third class</option>
                      <option value="checkride">Checkride</option>
                      <option value="training">Training</option>
                    </select>
                  </Lbl>
                  <Lbl label="Date"><input aria-label="Currency event date" type="date" className={inputCls} value={currForm.date} onChange={(e) => setCurrForm({ ...currForm, date: e.target.value })} /></Lbl>
                  <Lbl label="CFI / examiner (optional)"><input aria-label="Currency CFI" className={inputCls} value={currForm.cfi} onChange={(e) => setCurrForm({ ...currForm, cfi: e.target.value })} /></Lbl>
                  <Lbl label="Notes"><input aria-label="Currency notes" className={inputCls} value={currForm.notes} onChange={(e) => setCurrForm({ ...currForm, notes: e.target.value })} /></Lbl>
                </div>
                <button type="button" className={`${btnCls} mt-3`} disabled={busy || !currForm.date} onClick={async () => {
                  const res = await run('currency-event-add', { kind: currForm.kind, date: currForm.date, cfi: currForm.cfi, notes: currForm.notes });
                  if (res?.event) setNotice(`Currency event recorded: ${String(res.event.kind).replaceAll('_', ' ')} on ${res.event.date}. The simplified model above now counts from it — it is still not a legal determination.`);
                }}>Record currency event</button>
              </Section>
              <Section title="Currency event history" sub={`${c.currencyEvents} event record(s)`}>
                {board.currencyEvents.length ? (
                  <ul className="space-y-2 text-sm">
                    {board.currencyEvents.map((e) => (
                      <li key={e.id} className="rounded-lg border border-[color:var(--kb-line)] bg-[color:var(--kb-card)] p-3">
                        <span className="font-semibold">{String(e.kind).replaceAll('_', ' ')}</span> · {e.date}
                        {e.cfi ? <span className="text-[color:var(--kb-muted-2)]"> · {e.cfi}</span> : null}
                        {e.notes ? <span className="block text-[color:var(--kb-muted-2)]">{e.notes}</span> : null}
                      </li>
                    ))}
                  </ul>
                ) : <Empty>No currency events recorded. Medical, flight review, and IPC all read “no record” until you add them.</Empty>}
              </Section>
            </div>
          </div>
        ) : null}

        {room === 'tools' && <AviationTools />}
        {room === 'traffic' ? (
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <Section title="Watchlist" sub="Callsigns/tails you chose to watch. A watchlist entry is not live tracking — no position exists until a real source reports one">
              <div className="flex flex-wrap gap-2">
                <input aria-label="Watch callsign or tail" className={`${inputCls} max-w-xs`} placeholder="TEST123 or N12345" value={watchIdent} onChange={(e) => setWatchIdent(e.target.value)} />
                <button type="button" className={btnCls} disabled={busy || !watchIdent.trim()} onClick={async () => {
                  const res = await run('live-flights-watch', { ident: watchIdent.trim().toUpperCase() });
                  if (res) { setNotice(`Watching ${res.ident} — watchlist entry only; no position source has reported it, so nothing is shown as live.`); setWatchIdent(''); }
                }}><Radar className="h-4 w-4" aria-hidden /> Watch</button>
              </div>
              {board.watched.length ? (
                <ul className="mt-3 space-y-2 text-sm">
                  {board.watched.map((w) => (
                    <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[color:var(--kb-line)] bg-[color:var(--kb-card)] p-3">
                      <span>
                        <span className="font-semibold">{w.ident}</span>
                        <span className="block text-[color:var(--kb-muted-2)]">{w.positionWords}{w.lastSeenAt ? ` · last seen ${fmtWhen(w.lastSeenAt)} (${ageWords(w.lastSeenAt)})` : ' · never seen by a source'}</span>
                      </span>
                      <button type="button" className={btnCls} disabled={busy} aria-label={`Stop watching ${w.ident}`} onClick={() => void run('live-flights-unwatch', { ident: w.ident }, `Stopped watching ${w.ident}.`)}>Unwatch</button>
                    </li>
                  ))}
                </ul>
              ) : <Empty>No watched flights. Watching a callsign records your interest only — Concord does not stream its position.</Empty>}
              <div className="mt-4 rounded-lg bg-[color:var(--kb-wash)] p-3 text-sm">
                <p className="font-semibold">OpenSky feed ingest</p>
                <p className="text-[color:var(--kb-muted-2)]">Pulls a small sample of currently broadcasting aircraft from the OpenSky Network into Concord as public feed records, with source named. It does not track your watchlist and positions age immediately — never use it for traffic avoidance.</p>
                <button type="button" className={`${btnCls} mt-2`} disabled={busy} onClick={async () => {
                  const r = await externalRun('feed', { limit: 5 });
                  if (r.data?.ok) setFeedResult(`OpenSky sample ingested: ${r.data.result.ingested} new feed record(s), ${r.data.result.skipped} already seen. Source: ${r.data.result.source}. These are feed records, not live positions for your watchlist.`);
                  else setFeedResult('OpenSky is unavailable right now — no traffic data was loaded. Absence here says nothing about real traffic.');
                }}>Ingest OpenSky sample</button>
                {feedResult ? <p className="mt-2 text-[color:var(--kb-ink-3)]">{feedResult}</p> : null}
              </div>
            </Section>

            <Section title="Filing rehearsal" sub="Practice the filing fields against a saved plan. Nothing is transmitted to ATC, DUATS, or any filing service — the reference is local to Concord">
              {selectedPlan ? (
                <>
                  <p className="text-sm text-[color:var(--kb-ink-3)]">Plan: <strong>{selectedPlan.from} → {selectedPlan.to}</strong>{selectedPlan.status === 'draft' ? ' (draft — save it first for a meaningful rehearsal)' : ''}</p>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <Lbl label="Pilot name (rehearsal only, never stored or returned)"><input aria-label="Filing rehearsal pilot name" className={inputCls} value={fileForm.pilotName} onChange={(e) => setFileForm({ ...fileForm, pilotName: e.target.value })} /></Lbl>
                    <Lbl label="Departure time"><input aria-label="Filing rehearsal departure time" type="datetime-local" className={inputCls} value={fileForm.departureTime} onChange={(e) => setFileForm({ ...fileForm, departureTime: e.target.value })} /></Lbl>
                    <Lbl label="Flight rules">
                      <select aria-label="Filing rehearsal flight rules" className={inputCls} value={fileForm.flightRules} onChange={(e) => setFileForm({ ...fileForm, flightRules: e.target.value })}>
                        <option value="VFR">VFR</option><option value="IFR">IFR</option>
                      </select>
                    </Lbl>
                    <Lbl label="Souls on board"><input aria-label="Souls on board" type="number" className={inputCls} value={fileForm.soulsOnBoard} onChange={(e) => setFileForm({ ...fileForm, soulsOnBoard: e.target.value })} /></Lbl>
                  </div>
                  <button type="button" className={`${btnCls} mt-3`} disabled={busy || !fileForm.pilotName.trim() || !fileForm.departureTime || !fileForm.soulsOnBoard} onClick={async () => {
                    const res = await run('plan-file', {
                      planId: selectedPlan.id, pilotName: fileForm.pilotName,
                      departureTime: new Date(fileForm.departureTime).toISOString(),
                      flightRules: fileForm.flightRules, soulsOnBoard: Number(fileForm.soulsOnBoard),
                    });
                    if (res?.filing) setNotice(`Filing rehearsal recorded for ${selectedPlan.from} → ${selectedPlan.to} with local reference ${res.filing.confirmation}. NOT filed with ATC — file through an official service before flight.${res.filing.validationIssues?.length ? ` Rehearsal issues: ${res.filing.validationIssues.join('; ')}.` : ''}`);
                  }}>Record filing rehearsal (not ATC)</button>
                </>
              ) : <Empty>Save a flight plan on the Chart first — a rehearsal needs a real plan to check against.</Empty>}
              {board.filings.length ? (
                <ul className="mt-4 space-y-2 text-sm">
                  {board.filings.map((f) => (
                    <li key={f.id} className="rounded-lg border border-[color:var(--kb-amber-line)] bg-[color:var(--kb-amber-wash)] p-3">
                      <p><span className="font-semibold">Local reference {f.localReference}</span> · {f.flightRules} · departure {f.departureTime ? fmtWhen(f.departureTime) : '—'} · recorded {fmtWhen(f.recordedAt)}</p>
                      <p className="font-medium text-[color:var(--kb-amber-ink)]">{f.statusWords}</p>
                      {f.planRecordPresent === false ? <p className="font-medium text-[color:var(--kb-amber-ink)]">Plan record deleted — this filing rehearsal stays as history only.</p> : null}
                      {f.issues?.length ? <p className="text-[color:var(--kb-amber-ink)]">Rehearsal issues: {f.issues.join('; ')}</p> : null}
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-3 text-sm text-[color:var(--kb-muted-2)]">No filing rehearsals recorded. Your plans are not filed with ATC.</p>}
            </Section>
          </div>
        ) : null}
        </motion.div>
        </AnimatePresence>

        <footer className="mt-4 rounded-xl border border-[color:var(--kb-line)] bg-[color:var(--kb-card)] p-4 text-sm text-[color:var(--kb-muted-2)]">
          <p>{board.basis}</p>
          <p className="mt-1">
            Ecosystem: Calendar transfer is real when a saved plan carries a departure — populated, verified on Calendar, deduped on second send, provenance in the event text.
            {' '}<Link className="font-medium text-[color:var(--kb-ink-2)] underline" href="/lenses/forecast">Forecast</Link> and{' '}
            <Link className="font-medium text-[color:var(--kb-ink-2)] underline" href="/lenses/atlas">Atlas</Link> are link-only from here (no record transfer claimed).
            Charter/booking and payments are off — no booking, payment, or ATC filing happens in this lens.
          </p>
          <p className="mt-1">Records and planning aids only. Nothing here is a certified instrument or a sign that an aircraft is airworthy.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={btnCls} disabled={busy} onClick={() => void exportBoard()}><Download className="h-4 w-4" aria-hidden /> Export kneeboard JSON</button>
            <button type="button" className={btnCls} disabled={busy} onClick={() => importRef.current?.click()}><Upload className="h-4 w-4" aria-hidden /> Import kneeboard JSON</button>
            <input ref={importRef} type="file" accept="application/json" className="hidden" aria-label="Import kneeboard export file"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; }} />
          </div>
        </footer>
      </div>
    </div>
  );
}
