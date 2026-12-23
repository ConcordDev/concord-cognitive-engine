'use client';

/**
 * Carbon — The Ice Core (approved look, Ramaj 2026-12-22).
 *
 * One store: every number here comes from the environment GHG
 * activities bucket (environment.* macros) — the same bucket the
 * emissions log reads. Gross emissions only; credits are reported
 * separately and never subtracted. A bubble freezes into its year
 * layer only on a server-confirmed save; an unsaved preview never
 * appears in Recent or the core. Corrections leave a drill mark:
 * the original is kept, marked corrected, excluded from totals.
 * Credits/RECs are recorded by you, not checked — Concord does not
 * issue, verify, or buy them, and never generates a serial.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Snowflake, Search, Download, ShieldCheck, FileText, Wallet,
  CalendarDays, FolderDown, Wrench, Loader2, AlertTriangle, Check,
} from 'lucide-react';
import { lensRun } from '@/lib/api/client';

type Room = 'inventory' | 'activities' | 'factors' | 'report' | 'audit';
const ROOMS: { id: Room; label: string }[] = [
  { id: 'inventory', label: 'Inventory' },
  { id: 'activities', label: 'Activities' },
  { id: 'factors', label: 'Factors' },
  { id: 'report', label: 'Report' },
  { id: 'audit', label: 'Audit Trail' },
];

interface Factor {
  key: string; co2e: number; unit: string; scope: number;
  label: string; source: string; edition: string;
}
interface Activity {
  id: string; factorKey: string; label?: string; amount: number; unit: string;
  scope: number; co2eKg: number; co2eTonnes: number; date: string;
  facility?: string; category?: string; notes?: string; evidenceSource?: string;
  source?: string; status?: string; reviewStatus?: string;
  supersedesId?: string | null; correctedById?: string | null;
  correctionReason?: string; voidReason?: string; importBatch?: string;
  factor?: { co2ePerUnit: number; unit: string; source: string; edition: string };
  loggedAt?: string;
}
interface Credit {
  id: string; tonnes: number; project?: string; kind?: string; registry: string;
  vintage: string; serialNumber?: string; status: string; retiredAt?: string | null;
  pricePerTonneUsd?: number; provenance?: string;
}
interface Rec {
  id: string; mwh: number; tech: string; registry: string; vintage: string;
  certificateNumber?: string; status: string; retiredAt?: string | null;
}
interface Target {
  id: string; name: string; baseYear: number; targetYear: number;
  baseCo2eTonnes: number; reductionPct: number; scopes: number[]; status: string;
}
interface Project {
  id: string; name: string; description?: string; status: string;
  expectedReductionTonnesPerYear: number; costUsd?: number; startDate?: string | null;
  actualReductionTonnes?: number;
}
interface Supplier {
  id: string; name: string; email: string; invitationStatus: string;
  reportedCo2eTonnes?: number | null; reportingYear?: string; categoryCode?: string;
}
interface AuditEvent {
  at?: string; activityId?: string | null; action: string;
  from?: string | null; to?: string | null; detail?: string; note?: string | null;
}
interface Dashboard {
  currentYear: string; ytdTotalCo2eTonnes: number;
  ytdScope1: number; ytdScope2: number; ytdScope3: number;
  yoyPct: number | null;
  yoyPeriod?: { likeForLike: boolean; current: string; prior: string };
  creditsRetiredThisYearTonnes: number; recsRetiredMwh: number;
  activityCount: number;
}

const UMBER = '#9a5a24';
const INK = '#22384a';
const today = () => new Date().toISOString().slice(0, 10);
const fmtT = (t: number) => `${t.toLocaleString(undefined, { maximumFractionDigits: 2 })} t`;
const counted = (a: Activity) => !a.status || a.status === 'active';
const yearOf = (a: Activity) => String(a.date || '').slice(0, 4);

async function run<T>(action: string, input: Record<string, unknown> = {}): Promise<T> {
  const r = await lensRun('environment', action, input);
  if (!r.data?.ok) throw new Error(r.data?.error || `${action} failed`);
  return r.data.result as T;
}

function download(name: string, text: string, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}
const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;

export default function IceCore() {
  const [room, setRoom] = useState<Room>('inventory');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [factors, setFactors] = useState<Factor[]>([]);
  const [factorProvenance, setFactorProvenance] = useState('');
  const [activities, setActivities] = useState<Activity[]>([]);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [credits, setCredits] = useState<Credit[]>([]);
  const [recs, setRecs] = useState<Rec[]>([]);
  const [targets, setTargets] = useState<Target[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [audit, setAudit] = useState<{ events: AuditEvent[]; statusRollup: Record<string, number>; note?: string } | null>(null);
  const [search, setSearch] = useState('');
  const [selectedYear, setSelectedYear] = useState(String(new Date().getFullYear()));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadedOnce = useRef(false);
  const load = useCallback(async () => {
    // Only the first load shows the spinner. Reloads after an action
    // keep the rooms mounted — unmounting would destroy room state
    // (generated report, import results, open correction forms).
    if (!loadedOnce.current) setLoading(true);
    try {
      const [f, acts, dash, off, rc, tg, pr, sup, au] = await Promise.all([
        run<{ factors: Factor[]; provenance: string }>('emission-factors-list'),
        run<{ activities: Activity[] }>('activities-list'),
        run<Dashboard>('dashboard-summary'),
        run<{ offsets: Credit[] }>('offsets-list'),
        run<{ recs: Rec[] }>('recs-list'),
        run<{ targets: Target[] }>('targets-list'),
        run<{ projects: Project[] }>('projects-list'),
        run<{ suppliers: Supplier[] }>('suppliers-list'),
        run<{ events: AuditEvent[]; statusRollup: Record<string, number>; note?: string }>('audit-trail'),
      ]);
      setFactors(f.factors); setFactorProvenance(f.provenance || '');
      setActivities(acts.activities); setDashboard(dash);
      setCredits(off.offsets); setRecs(rc.recs); setTargets(tg.targets);
      setProjects(pr.projects); setSuppliers(sup.suppliers); setAudit(au);
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Could not load the carbon inventory.');
    } finally {
      loadedOnce.current = true;
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const act = useCallback(async (fn: () => Promise<string>) => {
    setActionError(null); setNotice(null);
    try {
      const msg = await fn();
      await load();
      setNotice(msg);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'That action failed.');
    }
  }, [load]);

  const years = useMemo(() => {
    const cy = new Date().getFullYear();
    const ys = new Set<string>([String(cy), String(cy - 1), String(cy - 2), selectedYear]);
    activities.forEach((a) => { if (/^\d{4}$/.test(yearOf(a))) ys.add(yearOf(a)); });
    return [...ys].sort().reverse();
  }, [activities, selectedYear]);

  const yearActs = useMemo(
    () => activities.filter((a) => yearOf(a) === selectedYear),
    [activities, selectedYear],
  );
  const yearCounted = useMemo(() => yearActs.filter(counted), [yearActs]);
  const gross = yearCounted.reduce((t, a) => t + a.co2eTonnes, 0);
  const scopeTotals = [1, 2, 3].map((sc) =>
    yearCounted.filter((a) => a.scope === sc).reduce((t, a) => t + a.co2eTonnes, 0));
  const maxScope = Math.max(...scopeTotals, 0);
  const creditsRetiredYear = credits
    .filter((c) => c.status === 'retired' && String(c.retiredAt || '').slice(0, 4) === selectedYear)
    .reduce((t, c) => t + c.tonnes, 0);
  const recsRetiredYear = recs
    .filter((r) => r.status === 'retired' && String(r.retiredAt || '').slice(0, 4) === selectedYear)
    .reduce((t, r) => t + r.mwh, 0);
  const selfReviewed = yearCounted.filter((a) => a.reviewStatus === 'self_reviewed').length;
  const selected = activities.find((a) => a.id === selectedId) || null;

  const evidencePack = () => {
    download(`carbon-evidence-${selectedYear}.json`, JSON.stringify({
      exportedAt: new Date().toISOString(),
      note: 'Evidence pack from the Carbon Ice Core. Gross emissions only; credits reported separately and never subtracted. Credits/RECs recorded by you, not checked.',
      year: selectedYear, grossTonnes: Math.round(gross * 100) / 100,
      activities: yearActs, credits, recs,
      auditEvents: audit?.events || [],
    }, null, 2), 'application/json');
  };

  return (
    <div className="min-h-full w-full min-w-0 overflow-x-hidden text-[#22384a]"
      style={{ background: 'linear-gradient(180deg,#f4f8fa 0%,#e8eff3 55%,#dfe9ee 100%)' }}>
      {/* slim room bar — the only nav */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-[#c8d6de] bg-white/60 px-4 py-2 sm:px-6">
        <div className="flex items-center gap-2">
          <Snowflake className="h-5 w-5" style={{ color: UMBER }} aria-hidden />
          <span className="text-[15px] font-semibold tracking-wide">Carbon</span>
          <span className="hidden text-[13px] text-[#5b7284] sm:inline">The Ice Core</span>
        </div>
        <nav aria-label="Carbon rooms" className="flex min-w-[240px] flex-1 items-center gap-1 overflow-x-auto">
          {ROOMS.map((r) => (
            <button key={r.id} type="button" onClick={() => setRoom(r.id)}
              aria-current={room === r.id ? 'page' : undefined}
              className={`whitespace-nowrap border-b-2 px-3 py-2 text-[15px] ${room === r.id ? 'font-semibold' : 'border-transparent text-[#5b7284] hover:text-[#22384a]'}`}
              style={room === r.id ? { borderColor: UMBER, color: INK } : undefined}>
              {r.label}
            </button>
          ))}
        </nav>
        <label className="flex items-center gap-2 text-[13px] text-[#5b7284]">
          Year
          <select aria-label="Reporting year" value={selectedYear}
            onChange={(e) => setSelectedYear(e.target.value)}
            className="min-h-[40px] rounded-md border border-[#b9cbd6] bg-white px-2 font-mono text-[14px] text-[#22384a]">
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </label>
        <label className="relative hidden md:block">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7d95a6]" aria-hidden />
          <input value={search} onChange={(e) => { setSearch(e.target.value); if (e.target.value) setRoom('activities'); }}
            placeholder="Search activities, factors, reports"
            className="min-h-[40px] w-64 rounded-md border border-[#b9cbd6] bg-white/80 py-1.5 pl-8 pr-3 text-[14px]" />
        </label>
      </div>

      {notice && (
        <div role="status" className="mx-4 mt-3 flex items-start gap-2 rounded-md border border-[#b9cbd6] bg-white/80 px-3 py-2 text-[14px] sm:mx-6">
          <Check className="mt-0.5 h-4 w-4 shrink-0" style={{ color: UMBER }} aria-hidden /> {notice}
        </div>
      )}
      {actionError && (
        <div role="alert" className="mx-4 mt-3 flex items-start gap-2 rounded-md border border-[#d8b4a0] bg-[#fdf3ec] px-3 py-2 text-[14px] sm:mx-6">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" style={{ color: UMBER }} aria-hidden /> {actionError}
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 px-6 py-16 text-[15px] text-[#5b7284]">
          <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> Drilling the core…
        </div>
      ) : loadError ? (
        <div className="px-6 py-16">
          <p className="text-[16px] font-semibold">The core could not be read.</p>
          <p className="mt-1 max-w-xl text-[14px] text-[#5b7284]">{loadError} Nothing is shown rather than showing invented numbers. Sign in, then retry.</p>
          <button type="button" onClick={() => void load()}
            className="mt-4 min-h-[44px] rounded-md px-4 text-[15px] font-semibold text-white" style={{ background: UMBER }}>
            Retry
          </button>
        </div>
      ) : (
        <main className="px-4 pb-4 pt-4 sm:px-6">
          {room === 'inventory' && (
            <InventoryRoom
              years={years} activities={activities} selectedYear={selectedYear}
              gross={gross} scopeTotals={scopeTotals} maxScope={maxScope}
              creditsRetiredYear={creditsRetiredYear} recsRetiredYear={recsRetiredYear}
              dashboard={dashboard} factors={factors} yearCounted={yearCounted}
              selfReviewed={selfReviewed} savedId={savedId} selected={selected}
              onSelect={setSelectedId} act={act}
              onSaved={(id, year) => { setSavedId(id); setSelectedYear(year); setSelectedId(id); }}
              goRoom={setRoom}
            />
          )}
          {room === 'activities' && (
            <ActivitiesRoom activities={activities} search={search} act={act}
              suppliers={suppliers} onSelect={(id) => { setSelectedId(id); setRoom('inventory'); }} />
          )}
          {room === 'factors' && <FactorsRoom factors={factors} provenance={factorProvenance} search={search} />}
          {room === 'report' && (
            <ReportRoom year={selectedYear} gross={gross} credits={credits} recs={recs}
              targets={targets} projects={projects} act={act} evidencePack={evidencePack} />
          )}
          {room === 'audit' && <AuditRoom audit={audit} />}
        </main>
      )}

      {/* ecosystem strip — real routes / real export only */}
      <footer className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-[#c8d6de] bg-white/60 px-4 py-3 text-[14px] sm:px-6">
        <Link href="/lenses/wallet" className="inline-flex min-h-[40px] items-center gap-2 font-medium hover:underline">
          <Wallet className="h-4 w-4 text-[#5b7284]" aria-hidden /> Energy bills in Wallet
        </Link>
        <Link href="/lenses/calendar" className="inline-flex min-h-[40px] items-center gap-2 font-medium hover:underline">
          <CalendarDays className="h-4 w-4 text-[#5b7284]" aria-hidden /> Site visits in Calendar
        </Link>
        <button type="button" onClick={evidencePack}
          className="inline-flex min-h-[40px] items-center gap-2 font-medium hover:underline">
          <FolderDown className="h-4 w-4 text-[#5b7284]" aria-hidden /> Evidence pack (JSON download)
        </button>
        <Link href="/lenses/conkay" className="inline-flex min-h-[40px] items-center gap-2 font-medium hover:underline">
          <Wrench className="h-4 w-4 text-[#5b7284]" aria-hidden /> Equipment in ConKay
        </Link>
        <span className="ml-auto hidden text-[13px] text-[#5b7284] lg:inline">
          Every change kept · corrections leave a drill mark
        </span>
      </footer>
    </div>
  );
}

type ActFn = (fn: () => Promise<string>) => Promise<void>;

/** Deterministic in-layer position from the record id — stable across renders. */
function hashPos(id: string) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  const x = ((h >>> 0) % 1000) / 1000;
  const y = (((h >>> 10) % 1000) / 1000);
  return { x: 8 + x * 76, y: 12 + y * 68 };
}

function InventoryRoom(props: {
  years: string[]; activities: Activity[]; selectedYear: string;
  gross: number; scopeTotals: number[]; maxScope: number;
  creditsRetiredYear: number; recsRetiredYear: number;
  dashboard: Dashboard | null; factors: Factor[]; yearCounted: Activity[];
  selfReviewed: number; savedId: string | null; selected: Activity | null;
  onSelect: (id: string | null) => void; act: ActFn;
  onSaved: (id: string, year: string) => void; goRoom: (r: Room) => void;
}) {
  const { years, activities, selectedYear } = props;
  const maxT = Math.max(...activities.filter(counted).map((a) => a.co2eTonnes), 0);
  // Bubble AREA proportional to tonnes: diameter ∝ √t, largest = 104px.
  const diameter = (t: number) => (maxT > 0 ? Math.max(16, Math.min(104, 104 * Math.sqrt(t / maxT))) : 16);
  const recent = [...props.yearCounted]
    .sort((a, b) => String(b.loggedAt || b.date).localeCompare(String(a.loggedAt || a.date)))
    .slice(0, 5);
  const isCurrent = selectedYear === String(new Date().getFullYear());

  return (
    <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_430px]">
      {/* ── the core column ── */}
      <section aria-label="Ice core by year" className="min-w-0">
        <div className="mx-auto max-w-[500px]">
          {years.map((year, yi) => {
            const layer = activities.filter((a) => yearOf(a) === year);
            const layerCounted = layer.filter(counted);
            const layerGross = layerCounted.reduce((t, a) => t + a.co2eTonnes, 0);
            const depthAbove = years.slice(0, yi).reduce((t, y) =>
              t + activities.filter((a) => yearOf(a) === y && counted(a))
                .reduce((s, a) => s + a.co2eTonnes, 0), 0);
            return (
              <div key={year} className="flex min-w-0">
                <div className="w-[92px] shrink-0 pr-3 pt-3 text-right sm:w-[120px]">
                  <div className={`font-mono text-[20px] leading-none ${year === selectedYear ? 'font-bold' : 'text-[#5b7284]'}`}>{year}</div>
                  <div className="mt-1 font-mono text-[11px] leading-tight text-[#7d95a6]">
                    {depthAbove.toFixed(1)}–{(depthAbove + layerGross).toFixed(1)} t deep
                  </div>
                  <div className="mt-1 text-[12px] text-[#5b7284]">{fmtT(layerGross)} gross</div>
                </div>
                <div className="relative min-w-0 flex-1 border-x-2 border-[#a9bfcc]"
                  style={{
                    minHeight: 196,
                    background: `linear-gradient(180deg, rgba(190,214,228,${0.55 - yi * 0.08}) 0%, rgba(150,182,203,${0.5 - yi * 0.05}) 100%)`,
                    boxShadow: 'inset 0 1px 0 rgba(255,255,255,.7), inset 18px 0 28px -18px rgba(70,105,130,.55), inset -18px 0 28px -18px rgba(70,105,130,.55)',
                    borderTop: yi === 0 ? '6px solid #8fa9ba' : '2px solid rgba(122,90,60,.45)',
                    borderBottom: yi === years.length - 1 ? '6px solid #8fa9ba' : undefined,
                  }}>
                  {/* strata lines + trapped-air speckle (texture only, encodes nothing) */}
                  {[18, 38, 57, 76, 90].map((top) => (
                    <div key={top} aria-hidden className="absolute left-0 right-0 border-t border-white/35" style={{ top: `${top}%` }} />
                  ))}
                  {Array.from({ length: 26 }, (_, i) => {
                    const p = hashPos(`${year}-speck-${i}`);
                    return (
                      <span key={i} aria-hidden className="absolute rounded-full bg-white/50"
                        style={{ left: `${p.x}%`, top: `${p.y}%`, width: 2 + (i % 3), height: 2 + (i % 3) }} />
                    );
                  })}
                  {/* aluminium frame rails */}
                  <span aria-hidden className="absolute inset-y-0 left-0 w-[5px] bg-gradient-to-r from-[#9db4c2] via-[#d7e2e9] to-[#8fa9ba]" />
                  <span aria-hidden className="absolute inset-y-0 right-0 w-[5px] bg-gradient-to-r from-[#8fa9ba] via-[#d7e2e9] to-[#9db4c2]" />
                  {layer.length === 0 && (
                    <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-[14px] text-[#4d687c]">
                      No activities frozen in {year} yet — an honest empty layer.
                    </p>
                  )}
                  {[...layer].sort((x, y) => y.co2eTonnes - x.co2eTonnes).map((a, bi) => {
                    const d = diameter(a.co2eTonnes);
                    // Jittered slot grid: bubbles sit apart like trapped
                    // air pockets instead of colliding at hash positions.
                    const slots = [[26, 34], [68, 30], [30, 74], [72, 72], [50, 52], [16, 56], [84, 52], [50, 16], [50, 86]];
                    const slot = slots[bi % slots.length];
                    const jit = hashPos(a.id);
                    const raw = { x: slot[0] + (jit.x - 46) / 9, y: slot[1] + (jit.y - 46) / 9 };
                    // Keep the whole bubble inside its layer (layer ≈196px tall).
                    const pos = {
                      x: Math.min(92 - d / 6, Math.max(8 + d / 6, raw.x)),
                      y: Math.min(100 - (d / 2 / 196) * 100 - 2, Math.max((d / 2 / 196) * 100 + 2, raw.y)),
                    };
                    const isCorrected = a.status === 'corrected';
                    const isVoid = a.status === 'void';
                    const isSaved = props.savedId === a.id;
                    return (
                      <button key={a.id} type="button"
                        onClick={() => props.onSelect(a.id)}
                        aria-label={`${a.label || a.factorKey}, ${fmtT(a.co2eTonnes)}, ${a.date}${isCorrected ? ', corrected — original kept' : ''}${isVoid ? ', void' : ''}`}
                        title={`${a.label || a.factorKey} · ${fmtT(a.co2eTonnes)} · ${a.date}${isCorrected ? ' · corrected — original kept' : ''}${isVoid ? ' · void' : ''}`}
                        className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full transition-transform hover:scale-105 focus:outline-none focus:ring-2"
                        style={{
                          left: `${pos.x}%`, top: `${pos.y}%`, width: d, height: d,
                          background: isVoid
                            ? 'radial-gradient(circle at 35% 30%, rgba(255,255,255,.5), rgba(160,180,195,.25) 70%)'
                            : 'radial-gradient(circle at 32% 28%, rgba(255,255,255,.98) 0%, rgba(214,235,247,.9) 28%, rgba(150,190,218,.78) 62%, rgba(88,132,168,.72) 100%)',
                          border: isSaved ? `2px solid ${UMBER}` : '1px solid rgba(90,125,150,.55)',
                          boxShadow: isSaved
                            ? `0 0 0 5px rgba(154,90,36,.25), inset -4px -6px 12px rgba(90,130,160,.35)`
                            : 'inset -4px -6px 12px rgba(90,130,160,.35), 0 2px 6px rgba(60,90,115,.25)',
                          opacity: isVoid ? 0.55 : 1,
                        }}>
                        {isCorrected && (
                          <span aria-hidden className="absolute inset-0 flex items-center justify-center">
                            <span className="block h-[2px] w-[130%] rotate-[38deg] rounded" style={{ background: UMBER }} />
                            <span className="absolute h-2 w-2 rounded-full" style={{ background: UMBER }} />
                          </span>
                        )}
                        {isSaved && (
                          <span className={`absolute top-1/2 -translate-y-1/2 whitespace-nowrap rounded-full border border-[#d8c3ae] bg-white px-2 py-0.5 text-[12px] font-semibold ${pos.x > 62 ? '-left-16' : '-right-16'}`} style={{ color: UMBER }}>
                            ✓ Saved
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
                <div className="hidden w-10 shrink-0 pl-2 pt-3 font-mono text-[11px] text-[#7d95a6] sm:block" aria-hidden>
                  {depthAbove.toFixed(0)} t
                </div>
              </div>
            );
          })}
          <p className="mt-3 text-center text-[13px] text-[#5b7284]">
            ○ Bubble area = tonnes CO₂e (to scale; minimum 16px so small records stay tappable).
            Depth ruler = cumulative gross tonnes. <span style={{ color: UMBER }}>—●—</span> drill mark = corrected, original kept.
          </p>
          {props.selected && (
            <div className="mt-3 rounded-lg border border-[#b9cbd6] bg-white/85 p-4" role="status">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <span className="text-[16px] font-semibold">{props.selected.label || props.selected.factorKey}</span>
                <span className="font-mono text-[15px]">{fmtT(props.selected.co2eTonnes)} CO₂e</span>
                <span className="text-[13px] text-[#5b7284]">
                  {props.selected.amount} {props.selected.unit} · {props.selected.date} · Scope {props.selected.scope}
                  {props.selected.status && props.selected.status !== 'active' ? ` · ${props.selected.status}` : ''}
                  {props.selected.reviewStatus === 'self_reviewed' ? ' · self-reviewed by you' : ' · not reviewed'}
                </span>
              </div>
              <p className="mt-1 font-mono text-[12px] text-[#5b7284]">
                {props.selected.amount} {props.selected.unit} × {props.selected.factor?.co2ePerUnit ?? '—'} kg CO₂e/{props.selected.unit}
                {' · '}{props.selected.factor?.source || props.selected.source || 'factor source not recorded'}
                {props.selected.factor?.edition ? ` · ${props.selected.factor.edition}` : ''}
                {' · evidence: '}{props.selected.evidenceSource || 'user-entered'}
              </p>
              {props.selected.correctionReason && (
                <p className="mt-1 text-[13px]">Correction reason: {props.selected.correctionReason}</p>
              )}
              <button type="button" onClick={() => props.goRoom('activities')}
                className="mt-2 min-h-[40px] text-[14px] font-medium underline" style={{ color: UMBER }}>
                Correct, void, or self-review in Activities →
              </button>
            </div>
          )}
        </div>
      </section>

      {/* ── right rail ── */}
      <section aria-label="Inventory summary" className="min-w-0 space-y-5">
        <div>
          <p className="text-[14px] text-[#5b7284]">{isCurrent ? 'This year so far' : selectedYear} · gross emissions</p>
          <p className="font-mono text-[44px] font-semibold leading-tight tracking-tight">
            {props.gross.toLocaleString(undefined, { maximumFractionDigits: 2 })} t CO₂e
          </p>
          <p className="text-[14px] text-[#40586b]">
            Gross emissions. Credits are reported separately and never subtracted.
          </p>
          {props.dashboard?.yoyPeriod && isCurrent && (
            <p className="mt-1 text-[13px] text-[#5b7284]">
              {props.dashboard.yoyPct == null
                ? `No like-for-like comparison yet — no activities in ${props.dashboard.yoyPeriod.prior}.`
                : `${props.dashboard.yoyPct > 0 ? '+' : ''}${props.dashboard.yoyPct}% vs the same dates last year (${props.dashboard.yoyPeriod.current} vs ${props.dashboard.yoyPeriod.prior}).`}
            </p>
          )}
          <div className="mt-3 space-y-2">
            {props.scopeTotals.map((t, i) => (
              <div key={i} className="flex items-center gap-3 text-[14px]">
                <span className="w-16 shrink-0">Scope {i + 1}</span>
                <span className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-[#d7e2e9]" aria-hidden>
                  <span className="block h-full rounded-full"
                    style={{
                      width: props.maxScope > 0 ? `${(t / props.maxScope) * 100}%` : '0%',
                      background: ['#33566e', '#6d93ad', '#a9c3d4'][i],
                    }} />
                </span>
                <span className="w-20 shrink-0 text-right font-mono">{fmtT(t)}</span>
              </div>
            ))}
          </div>
          <div className="mt-3 rounded-lg border border-[#c8d6de] bg-white/70 px-3 py-2 text-[13px] leading-relaxed">
            <span className="font-semibold">Reported separately — never subtracted:</span>{' '}
            <span className="font-mono">{fmtT(props.creditsRetiredYear)}</span> of credits retired in {selectedYear}
            {' · '}<span className="font-mono">{props.recsRetiredYear.toLocaleString()} MWh</span> of RECs retired in {selectedYear}.
            Recorded by you, not checked. No market-based Scope 2 total is computed from RECs; Scope 2 above is location-based (grid factor).
          </div>
        </div>

        <AddActivity factors={props.factors} act={props.act} onSaved={props.onSaved} />

        <div>
          <div className="flex items-baseline justify-between">
            <h2 className="text-[16px] font-semibold">Recent activities</h2>
            <button type="button" onClick={() => props.goRoom('activities')}
              className="min-h-[40px] text-[14px] font-medium" style={{ color: UMBER }}>View all →</button>
          </div>
          {recent.length === 0 ? (
            <p className="text-[14px] text-[#5b7284]">
              Nothing saved in {selectedYear} yet. A preview above does not appear here until it is frozen.
            </p>
          ) : (
            <ul className="divide-y divide-[#d7e2e9]">
              {recent.map((a) => (
                <li key={a.id}>
                  <button type="button" onClick={() => props.onSelect(a.id)}
                    className="flex min-h-[48px] w-full items-center gap-3 py-2 text-left">
                    <span aria-hidden className="h-4 w-4 shrink-0 rounded-full border border-[#7d9db2]"
                      style={{ background: 'radial-gradient(circle at 35% 30%, #fff, #bcd6e6)' }} />
                    <span className="min-w-0 flex-1 truncate text-[15px]">{a.label || a.factorKey}</span>
                    <span className="shrink-0 rounded bg-[#e2ecf2] px-1.5 py-0.5 text-[11px] text-[#40586b]">
                      {a.evidenceSource || 'user-entered'}
                    </span>
                    {a.supersedesId && <span className="shrink-0 text-[11px]" style={{ color: UMBER }}>correction</span>}
                    <span className="shrink-0 font-mono text-[14px]">{fmtT(a.co2eTonnes)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-lg border border-[#c8d6de] bg-white/70 p-3">
          <h2 className="text-[15px] font-semibold">Report &amp; audit</h2>
          <p className="mt-1 text-[13px] text-[#40586b]">
            {selectedYear} report — {props.yearCounted.length} counted line item{props.yearCounted.length === 1 ? '' : 's'},{' '}
            {props.selfReviewed} self-reviewed by you
            {props.yearCounted.length > 0 ? ` (${Math.round((props.selfReviewed / props.yearCounted.length) * 100)}%)` : ''}.
            Self-review is not verification.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={() => props.goRoom('report')}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-md border border-[#b9cbd6] bg-white px-3 text-[14px] font-medium">
              <FileText className="h-4 w-4" aria-hidden /> Preview report
            </button>
            <button type="button" onClick={() => props.goRoom('audit')}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-md border border-[#b9cbd6] bg-white px-3 text-[14px] font-medium">
              <ShieldCheck className="h-4 w-4" aria-hidden /> Audit trail
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

function AddActivity({ factors, act, onSaved }: {
  factors: Factor[]; act: ActFn; onSaved: (id: string, year: string) => void;
}) {
  const [factorKey, setFactorKey] = useState('diesel_gallon');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today());
  const [label, setLabel] = useState('');
  const [evidence, setEvidence] = useState('Meter');
  const [facility, setFacility] = useState('');
  const [busy, setBusy] = useState(false);
  const factor = factors.find((f) => f.key === factorKey) || factors[0];
  const amt = Number(amount);
  const valid = !!factor && Number.isFinite(amt) && amt > 0 && /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today();
  const previewT = valid && factor ? (amt * factor.co2e) / 1000 : null;
  const freezeYear = /^\d{4}/.test(date) ? date.slice(0, 4) : String(new Date().getFullYear());

  const freeze = async () => {
    if (!valid || !factor || busy) return;
    setBusy(true);
    await act(async () => {
      const r = await run<{ activity: Activity }>('activities-log', {
        factorKey: factor.key, amount: amt, date,
        label: label.trim() || undefined, evidenceSource: evidence,
        facility: facility.trim() || undefined,
      });
      onSaved(r.activity.id, yearOf(r.activity));
      setAmount(''); setLabel('');
      return `Frozen into the ${yearOf(r.activity)} layer: ${r.activity.label || factor.label}, ${fmtT(r.activity.co2eTonnes)} CO₂e. Saved on the server — the bubble in the core is that record.`;
    });
    setBusy(false);
  };

  const step = (n: number, text: string) => (
    <span className="flex items-center gap-2 text-[14px] font-medium">
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#33566e] font-mono text-[11px] text-white">{n}</span>
      {text}
    </span>
  );
  const inputCls = 'min-h-[44px] w-full min-w-0 rounded-md border border-[#b9cbd6] bg-white px-3 text-[15px]';

  return (
    <div className="rounded-lg border border-[#c8d6de] bg-white/80 p-4">
      <h2 className="text-[16px] font-semibold">Add an activity</h2>
      <div className="mt-3 space-y-3">
        <label className="block">
          {step(1, 'What happened?')}
          <select aria-label="What happened — emission factor" value={factor?.key || ''}
            onChange={(e) => setFactorKey(e.target.value)} className={`${inputCls} mt-1.5`}>
            {[1, 2, 3].map((sc) => (
              <optgroup key={sc} label={`Scope ${sc}`}>
                {factors.filter((f) => f.scope === sc).map((f) => (
                  <option key={f.key} value={f.key}>{f.label}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3">
          <label className="block">
            {step(2, 'How much?')}
            <span className="relative mt-1.5 block">
              <input aria-label={`How much, in ${factor?.unit || 'units'}`} inputMode="decimal"
                value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0"
                className={`${inputCls} pr-20 font-mono`} />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[13px] text-[#5b7284]">{factor?.unit}</span>
            </span>
          </label>
          <label className="block">
            <span className="text-[14px] font-medium">Date</span>
            <input aria-label="Activity date" type="date" max={today()} value={date}
              onChange={(e) => setDate(e.target.value)} className={`${inputCls} mt-1.5 font-mono`} />
          </label>
        </div>
        <div>
          {step(3, 'Emission factor')}
          {factor && (
            <p className="mt-1.5 rounded-md bg-[#e8f0f5] px-3 py-2 font-mono text-[12.5px] leading-relaxed text-[#33566e]">
              {factor.co2e} kg CO₂e per {factor.unit} · {factor.source} · {factor.edition}
            </p>
          )}
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3">
          <label className="block text-[13px] text-[#40586b]">Name (optional)
            <input value={label} onChange={(e) => setLabel(e.target.value)}
              placeholder={factor?.label || ''} className={`${inputCls} mt-1`} />
          </label>
          <label className="block text-[13px] text-[#40586b]">Amount came from
            <select value={evidence} onChange={(e) => setEvidence(e.target.value)} className={`${inputCls} mt-1`}>
              {['Meter', 'Invoice', 'Factor library', 'Supplier disclosure', 'user-entered'].map((o) => (
                <option key={o} value={o}>{o}</option>
              ))}
            </select>
          </label>
        </div>
        <label className="block text-[13px] text-[#40586b]">Facility / site (optional)
          <input value={facility} onChange={(e) => setFacility(e.target.value)} className={`${inputCls} mt-1`} />
        </label>
        <div className="flex items-baseline justify-between border-t border-[#d7e2e9] pt-2" aria-live="polite">
          <span className="text-[13px] text-[#5b7284]">
            {previewT == null ? 'Preview — enter an amount' : 'Preview — not saved, not in Recent or the core yet'}
          </span>
          <span className="font-mono text-[20px] font-semibold">
            {previewT == null ? '—' : `= ${previewT.toLocaleString(undefined, { maximumFractionDigits: 3 })} t CO₂e`}
          </span>
        </div>
        {date > today() && (
          <p role="alert" className="text-[13px]" style={{ color: UMBER }}>
            That date is in the future — an activity can only be frozen after it happened.
          </p>
        )}
        <button type="button" disabled={!valid || busy} onClick={() => void freeze()}
          className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-md text-[16px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-45"
          style={{ background: UMBER }}>
          <Snowflake className="h-5 w-5" aria-hidden />
          {busy ? 'Freezing…' : `Freeze into ${freezeYear} layer`}
        </button>
      </div>
    </div>
  );
}

const panelCls = 'rounded-lg border border-[#c8d6de] bg-white/80 p-4';
const inputCls2 = 'min-h-[44px] w-full min-w-0 rounded-md border border-[#b9cbd6] bg-white px-3 text-[15px]';
const btnCls = 'inline-flex min-h-[44px] items-center gap-2 rounded-md border border-[#b9cbd6] bg-white px-3 text-[14px] font-medium disabled:opacity-45';
const umberBtn = 'inline-flex min-h-[44px] items-center gap-2 rounded-md px-4 text-[15px] font-semibold text-white disabled:opacity-45';

function ActivitiesRoom({ activities, search, act, suppliers, onSelect }: {
  activities: Activity[]; search: string; act: ActFn;
  suppliers: Supplier[]; onSelect: (id: string) => void;
}) {
  const [scope, setScope] = useState('all');
  const [correcting, setCorrecting] = useState<string | null>(null);
  const [corrAmount, setCorrAmount] = useState('');
  const [corrDate, setCorrDate] = useState('');
  const [corrReason, setCorrReason] = useState('');
  const [voiding, setVoiding] = useState<string | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [importText, setImportText] = useState('');
  const [importResult, setImportResult] = useState<string | null>(null);
  const [supName, setSupName] = useState('');
  const [supEmail, setSupEmail] = useState('');
  const [disclose, setDisclose] = useState<Record<string, string>>({});

  const q = search.trim().toLowerCase();
  const rows = activities.filter((a) =>
    (scope === 'all' || a.scope === Number(scope)) &&
    (!q || `${a.label || ''} ${a.factorKey} ${a.facility || ''} ${a.date}`.toLowerCase().includes(q)));

  const doImport = () => act(async () => {
    const lines = importText.split('\n').map((l) => l.trim()).filter(Boolean);
    const parsed = lines.map((l) => {
      const [factorKey, amount, date, ...rest] = l.split(',').map((x) => x.trim());
      return { factorKey, amount: Number(amount), date, label: rest.join(', ') || undefined, evidenceSource: 'user-entered' };
    });
    if (parsed.length === 0) throw new Error('Paste at least one row: factorKey, amount, YYYY-MM-DD, optional name.');
    const r = await run<{ importedCount: number; errorCount: number; errors: { row: number; error: string }[]; totalTonnesImported: number }>(
      'activities-import', { rows: parsed, batchLabel: `paste-import-${today()}` });
    setImportResult(
      `Imported ${r.importedCount} row(s), ${fmtT(r.totalTonnesImported)} gross. ${r.errorCount} rejected` +
      (r.errors.length ? `: ${r.errors.map((e) => `row ${e.row} — ${e.error}`).join('; ')}` : '.'));
    if (r.importedCount > 0) setImportText('');
    return `Import finished: ${r.importedCount} frozen into the core, ${r.errorCount} rejected with reasons below.`;
  });

  return (
    <div className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-[20px] font-semibold">Activities</h2>
        <span className="text-[14px] text-[#5b7284]">
          {activities.filter(counted).length} counted · {activities.filter((a) => a.status === 'corrected').length} corrected originals kept ·{' '}
          {activities.filter((a) => a.status === 'void').length} void
        </span>
        <label className="ml-auto flex items-center gap-2 text-[14px]">Scope
          <select aria-label="Filter by scope" value={scope} onChange={(e) => setScope(e.target.value)}
            className="min-h-[44px] rounded-md border border-[#b9cbd6] bg-white px-2">
            <option value="all">All scopes</option><option value="1">Scope 1</option>
            <option value="2">Scope 2</option><option value="3">Scope 3</option>
          </select>
        </label>
      </div>

      {rows.length === 0 ? (
        <p className={`${panelCls} text-[15px] text-[#40586b]`}>
          {activities.length === 0
            ? 'No activities yet — the core is honestly empty. Freeze your first activity from Inventory.'
            : 'No activities match this filter.'}
        </p>
      ) : (
        <ul className="min-w-0 divide-y divide-[#d7e2e9] rounded-lg border border-[#c8d6de] bg-white/80">
          {rows.map((a) => (
            <li key={a.id} className="min-w-0 px-4 py-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <button type="button" onClick={() => onSelect(a.id)}
                  className="min-h-[40px] text-left text-[15px] font-medium hover:underline">
                  {a.label || a.factorKey}
                </button>
                <span className="rounded bg-[#e2ecf2] px-1.5 py-0.5 text-[11px] text-[#40586b]">{a.evidenceSource || 'user-entered'}</span>
                <span className="text-[12px] text-[#5b7284]">Scope {a.scope}</span>
                {a.status === 'corrected' && <span className="text-[12px] font-semibold" style={{ color: UMBER }}>corrected — original kept (drill mark), not counted</span>}
                {a.status === 'void' && <span className="text-[12px] font-semibold text-[#7d95a6]">void — kept, not counted{a.voidReason ? `: ${a.voidReason}` : ''}</span>}
                {a.supersedesId && <span className="text-[12px]" style={{ color: UMBER }}>correction of an earlier record</span>}
                <span className="ml-auto font-mono text-[15px]">{fmtT(a.co2eTonnes)}</span>
              </div>
              <p className="font-mono text-[12px] leading-relaxed text-[#5b7284]">
                {a.date} · {a.amount} {a.unit} × {a.factor?.co2ePerUnit ?? '—'} kg CO₂e/{a.unit}
                {' · '}{a.factor?.source || a.source || 'factor source not recorded'}
                {a.facility ? ` · ${a.facility}` : ''}{a.importBatch ? ` · import: ${a.importBatch}` : ''}
                {' · '}{a.reviewStatus === 'self_reviewed' ? 'self-reviewed by you' : a.reviewStatus === 'in_review' ? 'in review (by you)' : 'not reviewed'}
              </p>
              {counted(a) && (
                <div className="mt-1 flex flex-wrap gap-2">
                  <button type="button" className={btnCls}
                    onClick={() => { setCorrecting(correcting === a.id ? null : a.id); setCorrAmount(String(a.amount)); setCorrDate(a.date); setCorrReason(''); }}>
                    Correct…
                  </button>
                  <button type="button" className={btnCls}
                    onClick={() => act(async () => {
                      const next = a.reviewStatus === 'self_reviewed' ? 'not_reviewed' : 'self_reviewed';
                      await run('activity-set-verification', { id: a.id, status: next });
                      return next === 'self_reviewed'
                        ? `Marked self-reviewed by you. That is your review, not verification by Concord.`
                        : 'Self-review mark removed.';
                    })}>
                    {a.reviewStatus === 'self_reviewed' ? 'Remove self-review' : 'Mark self-reviewed'}
                  </button>
                  <button type="button" className={btnCls}
                    onClick={() => { setVoiding(voiding === a.id ? null : a.id); setVoidReason(''); }}>
                    Void…
                  </button>
                </div>
              )}
              {correcting === a.id && (
                <form className="mt-2 grid min-w-0 gap-2 rounded-md bg-[#eef4f8] p-3 sm:grid-cols-[1fr_1fr_2fr_auto]"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void act(async () => {
                      const r = await run<{ activity: Activity }>('activities-correct', {
                        id: a.id, amount: Number(corrAmount), date: corrDate, reason: corrReason,
                      });
                      setCorrecting(null);
                      return `Correction frozen (${fmtT(r.activity.co2eTonnes)}). The original stays in the core with a drill mark and no longer counts.`;
                    });
                  }}>
                  <label className="text-[13px]">Corrected amount ({a.unit})
                    <input required inputMode="decimal" value={corrAmount} onChange={(e) => setCorrAmount(e.target.value)} className={`${inputCls2} mt-1 font-mono`} />
                  </label>
                  <label className="text-[13px]">Date
                    <input required type="date" max={today()} value={corrDate} onChange={(e) => setCorrDate(e.target.value)} className={`${inputCls2} mt-1 font-mono`} />
                  </label>
                  <label className="text-[13px]">Reason (kept in the audit trail)
                    <input value={corrReason} onChange={(e) => setCorrReason(e.target.value)} placeholder="e.g. misread the meter" className={`${inputCls2} mt-1`} />
                  </label>
                  <button type="submit" className={`${umberBtn} self-end`} style={{ background: UMBER }}>Freeze correction</button>
                </form>
              )}
              {voiding === a.id && (
                <form className="mt-2 flex min-w-0 flex-wrap items-end gap-2 rounded-md bg-[#eef4f8] p-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void act(async () => {
                      await run('activities-delete', { id: a.id, reason: voidReason });
                      setVoiding(null);
                      return 'Record voided — kept in the list and audit trail, excluded from totals. Nothing vanished.';
                    });
                  }}>
                  <label className="min-w-[220px] flex-1 text-[13px]">Why void this record? (kept in the audit trail)
                    <input value={voidReason} onChange={(e) => setVoidReason(e.target.value)} placeholder="e.g. entered twice" className={`${inputCls2} mt-1`} />
                  </label>
                  <button type="submit" className={umberBtn} style={{ background: UMBER }}>Void record</button>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="grid min-w-0 gap-5 lg:grid-cols-2">
        <section className={panelCls} aria-label="Bulk import">
          <h3 className="text-[16px] font-semibold">Bulk import</h3>
          <p className="mt-1 text-[13px] leading-relaxed text-[#40586b]">
            One row per line: <span className="font-mono">factorKey, amount, YYYY-MM-DD, optional name</span>.
            Factor keys are in the Factors room. Bad rows are rejected with reasons — never silently dropped,
            and future dates are refused.
          </p>
          <textarea aria-label="Import rows" value={importText} onChange={(e) => setImportText(e.target.value)}
            rows={5} placeholder={'diesel_gallon, 120, 2026-01-15, TEST delivery van\nelectricity_kwh_us_avg, 4200, 2026-01-31, TEST office'}
            className="mt-2 w-full min-w-0 rounded-md border border-[#b9cbd6] bg-white px-3 py-2 font-mono text-[13px]" />
          <button type="button" className={`${umberBtn} mt-2`} style={{ background: UMBER }}
            disabled={!importText.trim()} onClick={() => void doImport()}>
            Import rows
          </button>
          {importResult && <p role="status" className="mt-2 text-[13px]">{importResult}</p>}
        </section>

        <section className={panelCls} aria-label="Suppliers">
          <h3 className="text-[16px] font-semibold">Suppliers (Scope 3 disclosures)</h3>
          <p className="mt-1 text-[13px] leading-relaxed text-[#40586b]">
            Concord has no supplier portal and sends no invitations. Record who you asked, then record
            the disclosure they send you — it stays labelled as supplier-reported, not checked.
          </p>
          {suppliers.length === 0
            ? <p className="mt-2 text-[14px] text-[#5b7284]">No suppliers recorded yet.</p>
            : (
              <ul className="mt-2 divide-y divide-[#d7e2e9]">
                {suppliers.map((s) => (
                  <li key={s.id} className="py-2">
                    <div className="flex flex-wrap items-center gap-x-3 text-[14px]">
                      <span className="font-medium">{s.name}</span>
                      <span className="text-[#5b7284]">{s.email}</span>
                      <span className="rounded bg-[#e2ecf2] px-1.5 py-0.5 text-[11px]">{s.invitationStatus.replace(/_/g, ' ')}</span>
                      {s.reportedCo2eTonnes != null && (
                        <span className="font-mono">{fmtT(s.reportedCo2eTonnes)} reported{s.reportingYear ? ` (${s.reportingYear})` : ''}</span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-2">
                      {s.invitationStatus === 'not_invited' && (
                        <button type="button" className={btnCls} onClick={() => act(async () => {
                          const r = await run<{ note: string }>('suppliers-invite', { id: s.id });
                          return r.note;
                        })}>Record that I invited them</button>
                      )}
                      <span className="flex min-w-0 items-center gap-2">
                        <input aria-label={`Disclosure tonnes from ${s.name}`} inputMode="decimal" placeholder="t CO₂e disclosed"
                          value={disclose[s.id] || ''} onChange={(e) => setDisclose({ ...disclose, [s.id]: e.target.value })}
                          className="min-h-[44px] w-36 rounded-md border border-[#b9cbd6] bg-white px-2 font-mono text-[14px]" />
                        <button type="button" className={btnCls} disabled={!disclose[s.id]}
                          onClick={() => act(async () => {
                            await run('suppliers-record-disclosure', {
                              id: s.id, co2eTonnes: Number(disclose[s.id]), year: String(new Date().getFullYear()),
                            });
                            return `Disclosure recorded for ${s.name} — supplier-reported, not checked, and not added to your gross total.`;
                          })}>Record disclosure</button>
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          <form className="mt-3 grid min-w-0 gap-2 sm:grid-cols-[1fr_1fr_auto]"
            onSubmit={(e) => {
              e.preventDefault();
              void act(async () => {
                await run('suppliers-add', { name: supName, email: supEmail });
                setSupName(''); setSupEmail('');
                return 'Supplier recorded.';
              });
            }}>
            <input required aria-label="Supplier name" value={supName} onChange={(e) => setSupName(e.target.value)} placeholder="Supplier name" className={inputCls2} />
            <input required aria-label="Supplier email" type="email" value={supEmail} onChange={(e) => setSupEmail(e.target.value)} placeholder="contact@example.com" className={inputCls2} />
            <button type="submit" className={umberBtn} style={{ background: UMBER }}>Add supplier</button>
          </form>
        </section>
      </div>
    </div>
  );
}

function FactorsRoom({ factors, provenance, search }: { factors: Factor[]; provenance: string; search: string }) {
  const [scope, setScope] = useState('all');
  const [localQ, setLocalQ] = useState('');
  const q = (localQ || search).trim().toLowerCase();
  const rows = factors.filter((f) =>
    (scope === 'all' || f.scope === Number(scope)) &&
    (!q || `${f.label} ${f.key} ${f.source}`.toLowerCase().includes(q)));
  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-[20px] font-semibold">Emission factors</h2>
        <span className="text-[14px] text-[#5b7284]">{rows.length} of {factors.length} shown</span>
        <input aria-label="Search factors" value={localQ} onChange={(e) => setLocalQ(e.target.value)}
          placeholder="Search factors…" className="ml-auto min-h-[44px] w-56 max-w-full rounded-md border border-[#b9cbd6] bg-white px-3 text-[14px]" />
        <select aria-label="Filter factors by scope" value={scope} onChange={(e) => setScope(e.target.value)}
          className="min-h-[44px] rounded-md border border-[#b9cbd6] bg-white px-2">
          <option value="all">All scopes</option><option value="1">Scope 1</option>
          <option value="2">Scope 2</option><option value="3">Scope 3</option>
        </select>
      </div>
      <p className="max-w-3xl text-[14px] leading-relaxed text-[#40586b]">
        Every factor states its source and edition. {provenance}
      </p>
      <div className="rounded-lg border border-[#d8c3ae] bg-[#fdf6ee] px-4 py-3 text-[14px] leading-relaxed">
        <strong>Pick the grid your site actually sits in.</strong> The Upstate NY factor (NYUP) covers
        upstate New York only — New York City and Long Island are different eGRID subregions with far
        higher rates, and using NYUP for a city site would understate Scope 2. If your subregion is not
        listed, use the US average and say so in the activity name rather than borrowing a neighbour&apos;s rate.
      </div>
      <div className="min-w-0 overflow-x-auto rounded-lg border border-[#c8d6de] bg-white/80">
        <table className="w-full min-w-[720px] text-left text-[14px]">
          <thead>
            <tr className="border-b border-[#c8d6de] text-[12px] uppercase tracking-wide text-[#5b7284]">
              <th className="px-4 py-2 font-medium">Factor</th>
              <th className="px-4 py-2 font-medium">kg CO₂e / unit</th>
              <th className="px-4 py-2 font-medium">Scope</th>
              <th className="px-4 py-2 font-medium">Source · edition</th>
              <th className="px-4 py-2 font-medium">Key (for import)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#e2ecf2]">
            {rows.map((f) => (
              <tr key={f.key}>
                <td className="px-4 py-2.5 font-medium">{f.label}</td>
                <td className="px-4 py-2.5 font-mono">{f.co2e} / {f.unit}</td>
                <td className="px-4 py-2.5">{f.scope}</td>
                <td className="px-4 py-2.5 font-mono text-[12px] leading-relaxed text-[#40586b]">{f.source} · {f.edition}</td>
                <td className="px-4 py-2.5 font-mono text-[12px] text-[#5b7284]">{f.key}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="px-4 py-6 text-[14px] text-[#5b7284]">No factors match.</p>}
      </div>
    </div>
  );
}

interface ReportData {
  framework: string; organization: string; reportingYear: string; generatedAt: string;
  methodology: string; boundary: string;
  scopes: Record<string, { totalTonnes: number; lineItemCount: number; lineItems: Record<string, unknown>[] }>;
  corrections: Record<string, unknown>[];
  summary: {
    grossEmissionsTonnes: number; scope1Tonnes: number; scope2Tonnes: number; scope3Tonnes: number;
    retiredOffsetsTonnes: number; creditsNote: string; recsRetiredMwh: number; recsNote: string;
    totalLineItems: number; selfReviewedLineItems: number; selfReviewedPct: number; reviewNote: string;
  };
}

function ReportRoom({ year, gross, credits, recs, targets, projects, act, evidencePack }: {
  year: string; gross: number; credits: Credit[]; recs: Rec[];
  targets: Target[]; projects: Project[]; act: ActFn; evidencePack: () => void;
}) {
  const [org, setOrg] = useState('');
  const [framework, setFramework] = useState('GHG_Protocol');
  const [report, setReport] = useState<ReportData | null>(null);
  const [progress, setProgress] = useState<Record<string, {
    onTrack: boolean | null; reductionAchievedPct: number | null; currentEmissions: number;
    comparison: { likeForLike: boolean; currentPeriod: string; basePeriod: string; note: string };
  }>>({});
  const [scenario, setScenario] = useState<{ projection: { year: string; businessAsUsual: number; withProjects: number }[]; baselineTonnes: number } | null>(null);
  const [growth, setGrowth] = useState('0');
  const [horizon, setHorizon] = useState('10');
  // credit / REC record forms
  const [cTonnes, setCTonnes] = useState(''); const [cProject, setCProject] = useState('');
  const [cRegistry, setCRegistry] = useState('Verra_VCS'); const [cSerial, setCSerial] = useState('');
  const [cVintage, setCVintage] = useState(String(new Date().getFullYear() - 1));
  const [rMwh, setRMwh] = useState(''); const [rCert, setRCert] = useState('');
  const [rRegistry, setRRegistry] = useState('WREGIS'); const [rTech, setRTech] = useState('solar');
  const [rVintage, setRVintage] = useState(String(new Date().getFullYear() - 1));
  // target / project forms
  const [tName, setTName] = useState(''); const [tBase, setTBase] = useState('');
  const [tBaseYear, setTBaseYear] = useState(String(new Date().getFullYear() - 1));
  const [tTargetYear, setTTargetYear] = useState(String(new Date().getFullYear() + 5));
  const [tPct, setTPct] = useState('50');
  const [pName, setPName] = useState(''); const [pReduction, setPReduction] = useState('');

  const generate = () => act(async () => {
    const r = await run<{ report: ReportData }>('inventory-report', {
      year, organization: org.trim() || undefined, framework,
    });
    setReport(r.report);
    return `${year} inventory report generated from ${r.report.summary.totalLineItems} counted line items. Gross ${fmtT(r.report.summary.grossEmissionsTonnes)} — credits reported separately, never subtracted.`;
  });

  const exportCsv = () => {
    if (!report) return;
    const head = ['date', 'label', 'scope', 'factorKey', 'amount', 'unit', 'co2eTonnes', 'evidenceSource', 'factorSource', 'factorEdition', 'reviewStatus'];
    const lines = [head.join(',')];
    for (const sc of ['scope1', 'scope2', 'scope3']) {
      for (const li of report.scopes[sc].lineItems) lines.push(head.map((h) => csvCell(li[h])).join(','));
    }
    lines.push('');
    lines.push(['summary', 'grossEmissionsTonnes', report.summary.grossEmissionsTonnes].map(csvCell).join(','));
    lines.push(['summary', 'creditsRetiredInYearTonnes (reported separately, never subtracted)', report.summary.retiredOffsetsTonnes].map(csvCell).join(','));
    lines.push(['summary', 'recsRetiredInYearMwh (reported separately)', report.summary.recsRetiredMwh].map(csvCell).join(','));
    download(`carbon-inventory-${year}.csv`, lines.join('\n'), 'text/csv');
  };

  return (
    <div className="min-w-0 space-y-5">
      <section className={panelCls} aria-label="Inventory report">
        <h2 className="text-[20px] font-semibold">{year} inventory report</h2>
        <p className="mt-1 max-w-3xl text-[14px] leading-relaxed text-[#40586b]">
          Built line by line from your frozen activities, each with its factor source and edition.
          Gross emissions only — credits are reported separately and never subtracted.
        </p>
        <div className="mt-3 flex min-w-0 flex-wrap items-end gap-2">
          <label className="min-w-[200px] flex-1 text-[13px]">Organization (as it should appear)
            <input value={org} onChange={(e) => setOrg(e.target.value)} placeholder="Reporting organization" className={`${inputCls2} mt-1`} />
          </label>
          <label className="text-[13px]">Framework label
            <select value={framework} onChange={(e) => setFramework(e.target.value)} className={`${inputCls2} mt-1`}>
              {['GHG_Protocol', 'CDP', 'GRI', 'CSRD'].map((f) => <option key={f} value={f}>{f.replace(/_/g, ' ')}</option>)}
            </select>
          </label>
          <button type="button" className={umberBtn} style={{ background: UMBER }} onClick={() => void generate()}>
            Generate {year} report
          </button>
          {report && (
            <>
              <button type="button" className={btnCls} onClick={exportCsv}>
                <Download className="h-4 w-4" aria-hidden /> CSV
              </button>
              <button type="button" className={btnCls}
                onClick={() => download(`carbon-inventory-${year}.json`, JSON.stringify(report, null, 2), 'application/json')}>
                <Download className="h-4 w-4" aria-hidden /> JSON
              </button>
            </>
          )}
          <button type="button" className={btnCls} onClick={evidencePack}>
            <Download className="h-4 w-4" aria-hidden /> Evidence pack
          </button>
        </div>
        {report ? (
          <div className="mt-4 min-w-0">
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {[
                ['Gross emissions', fmtT(report.summary.grossEmissionsTonnes)],
                ['Scope 1 / 2 / 3', `${report.summary.scope1Tonnes} / ${report.summary.scope2Tonnes} / ${report.summary.scope3Tonnes} t`],
                ['Credits retired in year (separate)', fmtT(report.summary.retiredOffsetsTonnes)],
                ['RECs retired in year (separate)', `${report.summary.recsRetiredMwh} MWh`],
              ].map(([k, v]) => (
                <div key={k} className="rounded-md bg-[#eef4f8] px-3 py-2">
                  <div className="font-mono text-[17px] font-semibold">{v}</div>
                  <div className="text-[12px] text-[#5b7284]">{k}</div>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[13px] leading-relaxed text-[#40586b]">
              {report.summary.creditsNote} {report.summary.recsNote} {report.summary.reviewNote}{' '}
              {report.summary.selfReviewedLineItems} of {report.summary.totalLineItems} line items self-reviewed
              ({report.summary.selfReviewedPct}%).
            </p>
            <p className="mt-1 font-mono text-[12px] leading-relaxed text-[#5b7284]">{report.methodology} Boundary: {report.boundary}.</p>
            {report.corrections.length > 0 && (
              <p className="mt-2 text-[13px]">
                <strong>Corrections &amp; voids kept on the record:</strong>{' '}
                {report.corrections.map((c) => `${String(c.date)} ${String(c.factorKey)} (${String(c.status)}, ${String(c.co2eTonnes)} t, not counted)`).join(' · ')}
              </p>
            )}
            <div className="mt-3 min-w-0 overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-[13px]">
                <thead>
                  <tr className="border-b border-[#c8d6de] text-[11px] uppercase tracking-wide text-[#5b7284]">
                    <th className="py-1.5 pr-3 font-medium">Date</th><th className="py-1.5 pr-3 font-medium">Line item</th>
                    <th className="py-1.5 pr-3 font-medium">Amount</th><th className="py-1.5 pr-3 font-medium">t CO₂e</th>
                    <th className="py-1.5 font-medium">Factor source · evidence</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e2ecf2]">
                  {['scope1', 'scope2', 'scope3'].flatMap((sc) =>
                    report.scopes[sc].lineItems.map((li, i) => (
                      <tr key={`${sc}-${i}`}>
                        <td className="py-1.5 pr-3 font-mono">{String(li.date)}</td>
                        <td className="py-1.5 pr-3">{String(li.label || li.factorKey)} <span className="text-[#7d95a6]">(Scope {String(li.scope)})</span></td>
                        <td className="py-1.5 pr-3 font-mono">{String(li.amount)} {String(li.unit)}</td>
                        <td className="py-1.5 pr-3 font-mono">{String(li.co2eTonnes)}</td>
                        <td className="py-1.5 font-mono text-[11.5px] text-[#40586b]">{String(li.factorSource)} · {String(li.evidenceSource)}</td>
                      </tr>
                    )))}
                </tbody>
              </table>
              {report.summary.totalLineItems === 0 && (
                <p className="py-3 text-[14px] text-[#5b7284]">No counted line items in {year} — the report is honestly empty, gross 0 t.</p>
              )}
            </div>
          </div>
        ) : (
          <p className="mt-3 text-[14px] text-[#5b7284]">
            Current {year} gross from the core: <span className="font-mono font-semibold text-[#22384a]">{fmtT(gross)}</span>.
            Generate the report to see line items, corrections, and exports.
          </p>
        )}
      </section>

      <div className="grid min-w-0 gap-5 lg:grid-cols-2">
        <section className={panelCls} aria-label="Offset credits, record only">
          <h3 className="text-[16px] font-semibold">Offset credits — record only</h3>
          <p className="mt-1 text-[13px] leading-relaxed text-[#40586b]">
            Record a purchase you made elsewhere. Concord does not buy credits, contact a registry,
            check the serial, or move money. The serial is exactly what you type from your registry
            record — never generated here. Credits are reported separately and never subtracted.
          </p>
          {credits.length === 0
            ? <p className="mt-2 text-[14px] text-[#5b7284]">No credits recorded.</p>
            : (
              <ul className="mt-2 divide-y divide-[#d7e2e9]">
                {credits.map((c) => (
                  <li key={c.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[14px]">
                    <span className="font-mono font-semibold">{fmtT(c.tonnes)}</span>
                    <span className="min-w-0">{c.project || c.kind?.replace(/_/g, ' ') || 'Credit'}</span>
                    <span className="font-mono text-[12px] text-[#5b7284]">
                      {c.registry.replace(/_/g, ' ')} · vintage {c.vintage} · serial {c.serialNumber || '(none recorded)'}
                    </span>
                    <span className="rounded bg-[#e2ecf2] px-1.5 py-0.5 text-[11px]">
                      {c.status === 'retired' ? `retired ${String(c.retiredAt || '').slice(0, 10)}` : 'recorded by you, not checked'}
                    </span>
                    {c.status !== 'retired' && (
                      <button type="button" className={btnCls} onClick={() => act(async () => {
                        const r = await run<{ note: string }>('offsets-retire', { id: c.id });
                        return r.note;
                      })}>Record retirement today</button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          <form className="mt-3 grid min-w-0 gap-2 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              void act(async () => {
                const r = await run<{ note: string }>('offsets-purchase', {
                  tonnes: Number(cTonnes), project: cProject, registry: cRegistry,
                  serialNumber: cSerial, vintage: cVintage,
                });
                setCTonnes(''); setCSerial(''); setCProject('');
                return r.note;
              });
            }}>
            <input required aria-label="Credit tonnes" inputMode="decimal" value={cTonnes} onChange={(e) => setCTonnes(e.target.value)} placeholder="Tonnes" className={`${inputCls2} font-mono`} />
            <input aria-label="Credit project" value={cProject} onChange={(e) => setCProject(e.target.value)} placeholder="Project (as on registry record)" className={inputCls2} />
            <select aria-label="Credit registry" value={cRegistry} onChange={(e) => setCRegistry(e.target.value)} className={inputCls2}>
              {['Verra_VCS', 'Gold_Standard', 'Climate_Action_Reserve', 'American_Carbon_Registry', 'Puro_earth'].map((r) => (
                <option key={r} value={r}>{r.replace(/_/g, ' ')}</option>
              ))}
            </select>
            <input aria-label="Registry serial, typed by you" value={cSerial} onChange={(e) => setCSerial(e.target.value)}
              placeholder="Registry serial (typed by you)" className={`${inputCls2} font-mono`} />
            <label className="text-[13px]">Vintage year
              <input required inputMode="numeric" value={cVintage} onChange={(e) => setCVintage(e.target.value)} className={`${inputCls2} mt-1 font-mono`} />
            </label>
            <button type="submit" className={`${umberBtn} self-end`} style={{ background: UMBER }}>Record credit</button>
          </form>
        </section>

        <section className={panelCls} aria-label="RECs, record only">
          <h3 className="text-[16px] font-semibold">Renewable Energy Certificates — record only</h3>
          <p className="mt-1 text-[13px] leading-relaxed text-[#40586b]">
            Record RECs you bought elsewhere; no buying or money moves here, and the certificate number
            is yours to type. RECs are reported alongside Scope 2 — no market-based Scope 2 total is
            computed from them, because Concord does not hold the contractual data that claim needs.
          </p>
          {recs.length === 0
            ? <p className="mt-2 text-[14px] text-[#5b7284]">No RECs recorded.</p>
            : (
              <ul className="mt-2 divide-y divide-[#d7e2e9]">
                {recs.map((r) => (
                  <li key={r.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[14px]">
                    <span className="font-mono font-semibold">{r.mwh} MWh</span>
                    <span className="font-mono text-[12px] text-[#5b7284]">
                      {r.tech} · {r.registry} · vintage {r.vintage} · cert {r.certificateNumber || '(none recorded)'}
                    </span>
                    <span className="rounded bg-[#e2ecf2] px-1.5 py-0.5 text-[11px]">
                      {r.status === 'retired' ? `retired ${String(r.retiredAt || '').slice(0, 10)}` : 'recorded by you, not checked'}
                    </span>
                    {r.status !== 'retired' && (
                      <button type="button" className={btnCls} onClick={() => act(async () => {
                        const res = await run<{ note: string }>('recs-retire', { id: r.id });
                        return res.note;
                      })}>Record retirement today</button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          <form className="mt-3 grid min-w-0 gap-2 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              void act(async () => {
                const r = await run<{ note: string }>('recs-purchase', {
                  mwh: Number(rMwh), tech: rTech, registry: rRegistry,
                  certificateNumber: rCert, vintage: rVintage,
                });
                setRMwh(''); setRCert('');
                return r.note;
              });
            }}>
            <input required aria-label="REC megawatt-hours" inputMode="decimal" value={rMwh} onChange={(e) => setRMwh(e.target.value)} placeholder="MWh" className={`${inputCls2} font-mono`} />
            <input aria-label="Certificate number, typed by you" value={rCert} onChange={(e) => setRCert(e.target.value)} placeholder="Certificate no. (typed by you)" className={`${inputCls2} font-mono`} />
            <select aria-label="REC technology" value={rTech} onChange={(e) => setRTech(e.target.value)} className={inputCls2}>
              {['solar', 'wind', 'hydro', 'biomass', 'geothermal'].map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <select aria-label="REC registry" value={rRegistry} onChange={(e) => setRRegistry(e.target.value)} className={inputCls2}>
              {['WREGIS', 'M-RETS', 'PJM-GATS', 'NEPOOL-GIS', 'ERCOT', 'NAR'].map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
            <label className="text-[13px]">Vintage year
              <input required inputMode="numeric" value={rVintage} onChange={(e) => setRVintage(e.target.value)} className={`${inputCls2} mt-1 font-mono`} />
            </label>
            <button type="submit" className={`${umberBtn} self-end`} style={{ background: UMBER }}>Record REC</button>
          </form>
        </section>

        <section className={panelCls} aria-label="Reduction targets">
          <h3 className="text-[16px] font-semibold">Reduction targets — like-for-like only</h3>
          <p className="mt-1 text-[13px] leading-relaxed text-[#40586b]">
            Progress compares Jan 1–today with the same dates in the base year, from your logged
            activities. A partial year is never compared with a full-year baseline to manufacture
            an on-track verdict.
          </p>
          {targets.length === 0
            ? <p className="mt-2 text-[14px] text-[#5b7284]">No targets yet.</p>
            : (
              <ul className="mt-2 space-y-3">
                {targets.map((t) => {
                  const p = progress[t.id];
                  return (
                    <li key={t.id} className="rounded-md bg-[#eef4f8] px-3 py-2 text-[14px]">
                      <div className="flex flex-wrap items-center gap-x-3">
                        <span className="font-medium">{t.name}</span>
                        <span className="font-mono text-[12px] text-[#5b7284]">
                          −{t.reductionPct}% by {t.targetYear} vs {t.baseYear} baseline {t.baseCo2eTonnes} t (entered by you) · scopes {t.scopes.join('+')}
                        </span>
                        <button type="button" className={`${btnCls} ml-auto`} onClick={() => act(async () => {
                          const r = await run<typeof progress[string]>('targets-progress', { id: t.id });
                          setProgress({ ...progress, [t.id]: r });
                          return r.comparison.likeForLike
                            ? `Like-for-like: ${r.comparison.currentPeriod} vs ${r.comparison.basePeriod}.`
                            : r.comparison.note;
                        })}>Check progress</button>
                      </div>
                      {p && (
                        <p className="mt-1 text-[13px] leading-relaxed">
                          {p.comparison.likeForLike ? (
                            <>Current period <span className="font-mono">{fmtT(p.currentEmissions)}</span> ({p.comparison.currentPeriod})
                            vs same dates in base year ({p.comparison.basePeriod}):{' '}
                            <strong>{p.reductionAchievedPct}% reduction</strong> — {p.onTrack ? 'on pace' : 'behind pace'} for this target.</>
                          ) : p.comparison.note}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          <form className="mt-3 grid min-w-0 gap-2 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              void act(async () => {
                await run('targets-create', {
                  name: tName, baseYear: Number(tBaseYear), targetYear: Number(tTargetYear),
                  baseCo2eTonnes: Number(tBase), reductionPct: Number(tPct), scopes: [1, 2, 3],
                });
                setTName(''); setTBase('');
                return 'Target recorded. Progress will only be judged like-for-like.';
              });
            }}>
            <input required aria-label="Target name" value={tName} onChange={(e) => setTName(e.target.value)} placeholder="Target name" className={inputCls2} />
            <input required aria-label="Base year gross tonnes, entered by you" inputMode="decimal" value={tBase} onChange={(e) => setTBase(e.target.value)} placeholder="Base-year gross t (your figure)" className={`${inputCls2} font-mono`} />
            <label className="text-[13px]">Base year<input required inputMode="numeric" value={tBaseYear} onChange={(e) => setTBaseYear(e.target.value)} className={`${inputCls2} mt-1 font-mono`} /></label>
            <label className="text-[13px]">Target year<input required inputMode="numeric" value={tTargetYear} onChange={(e) => setTTargetYear(e.target.value)} className={`${inputCls2} mt-1 font-mono`} /></label>
            <label className="text-[13px]">Reduction %<input required inputMode="decimal" value={tPct} onChange={(e) => setTPct(e.target.value)} className={`${inputCls2} mt-1 font-mono`} /></label>
            <button type="submit" className={`${umberBtn} self-end`} style={{ background: UMBER }}>Record target</button>
          </form>
        </section>

        <section className={panelCls} aria-label="Reduction projects and scenario">
          <h3 className="text-[16px] font-semibold">Reduction projects &amp; scenario</h3>
          <p className="mt-1 text-[13px] leading-relaxed text-[#40586b]">
            Expected reductions are your estimates, labelled as such. The scenario is arithmetic on
            those estimates and the {year} gross baseline — a model, not a measurement.
          </p>
          {projects.length === 0
            ? <p className="mt-2 text-[14px] text-[#5b7284]">No projects yet.</p>
            : (
              <ul className="mt-2 divide-y divide-[#d7e2e9]">
                {projects.map((p) => (
                  <li key={p.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[14px]">
                    <span className="font-medium">{p.name}</span>
                    <span className="font-mono text-[12px] text-[#5b7284]">est. −{p.expectedReductionTonnesPerYear} t/yr (your estimate)</span>
                    <select aria-label={`Status for ${p.name}`} value={p.status}
                      onChange={(e) => void act(async () => {
                        await run('projects-update-status', { id: p.id, status: e.target.value });
                        return `Project “${p.name}” marked ${e.target.value.replace(/_/g, ' ')}.`;
                      })}
                      className="ml-auto min-h-[44px] rounded-md border border-[#b9cbd6] bg-white px-2">
                      {['proposed', 'approved', 'in_progress', 'completed', 'cancelled'].map((st) => (
                        <option key={st} value={st}>{st.replace(/_/g, ' ')}</option>
                      ))}
                    </select>
                  </li>
                ))}
              </ul>
            )}
          <form className="mt-3 grid min-w-0 gap-2 sm:grid-cols-[2fr_1fr_auto]"
            onSubmit={(e) => {
              e.preventDefault();
              void act(async () => {
                await run('projects-create', { name: pName, expectedReductionTonnesPerYear: Number(pReduction) });
                setPName(''); setPReduction('');
                return 'Project recorded with your estimated reduction.';
              });
            }}>
            <input required aria-label="Project name" value={pName} onChange={(e) => setPName(e.target.value)} placeholder="Project name" className={inputCls2} />
            <input required aria-label="Estimated reduction tonnes per year" inputMode="decimal" value={pReduction} onChange={(e) => setPReduction(e.target.value)} placeholder="est. t/yr" className={`${inputCls2} font-mono`} />
            <button type="submit" className={umberBtn} style={{ background: UMBER }}>Add project</button>
          </form>
          <div className="mt-4 flex min-w-0 flex-wrap items-end gap-2 border-t border-[#d7e2e9] pt-3">
            <label className="text-[13px]">Annual growth % (your assumption)
              <input inputMode="decimal" value={growth} onChange={(e) => setGrowth(e.target.value)} className={`${inputCls2} mt-1 w-28 font-mono`} />
            </label>
            <label className="text-[13px]">Horizon years
              <input inputMode="numeric" value={horizon} onChange={(e) => setHorizon(e.target.value)} className={`${inputCls2} mt-1 w-28 font-mono`} />
            </label>
            <button type="button" className={btnCls} onClick={() => act(async () => {
              const r = await run<{ projection: { year: string; businessAsUsual: number; withProjects: number }[]; baselineTonnes: number }>(
                'scenario-model', {
                  baseYear: Number(year), horizonYears: Number(horizon) || 10,
                  annualGrowthPct: Number(growth) || 0,
                  projectIds: projects.filter((p) => p.status !== 'cancelled').map((p) => p.id),
                });
              setScenario(r);
              return `Scenario modelled from the ${year} gross baseline of ${fmtT(r.baselineTonnes)} — arithmetic on your estimates, not a forecast.`;
            })}>Model scenario</button>
          </div>
          {scenario && (
            <div className="mt-2 min-w-0 overflow-x-auto">
              <table className="w-full min-w-[420px] text-left font-mono text-[13px]">
                <thead><tr className="text-[11px] uppercase tracking-wide text-[#5b7284]">
                  <th className="py-1 pr-3 font-medium">Year</th>
                  <th className="py-1 pr-3 font-medium">Business as usual (t)</th>
                  <th className="py-1 font-medium">With projects (t)</th>
                </tr></thead>
                <tbody>
                  {scenario.projection.map((row) => (
                    <tr key={row.year} className="border-t border-[#e2ecf2]">
                      <td className="py-1 pr-3">{row.year}</td>
                      <td className="py-1 pr-3">{row.businessAsUsual}</td>
                      <td className="py-1">{row.withProjects}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function AuditRoom({ audit }: {
  audit: { events: AuditEvent[]; statusRollup: Record<string, number>; note?: string } | null;
}) {
  const [filter, setFilter] = useState('all');
  const events = (audit?.events || []).filter((e) => filter === 'all' || e.action === filter);
  const kinds = [...new Set((audit?.events || []).map((e) => e.action))];
  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-[20px] font-semibold">Audit Trail</h2>
        {audit && (
          <span className="flex flex-wrap gap-2 text-[12px]">
            {Object.entries(audit.statusRollup).map(([k, v]) => (
              <span key={k} className="rounded-full bg-[#e2ecf2] px-2 py-1">
                {k.replace(/_/g, ' ')}: <span className="font-mono font-semibold">{v}</span>
              </span>
            ))}
          </span>
        )}
        <select aria-label="Filter audit events" value={filter} onChange={(e) => setFilter(e.target.value)}
          className="ml-auto min-h-[44px] rounded-md border border-[#b9cbd6] bg-white px-2">
          <option value="all">All events</option>
          {kinds.map((k) => <option key={k} value={k}>{k.replace(/_/g, ' ')}</option>)}
        </select>
      </div>
      <p className="max-w-3xl text-[14px] leading-relaxed text-[#40586b]">
        {audit?.note || 'Every change kept. Corrections leave a drill mark; originals are never deleted.'}
      </p>
      {events.length === 0 ? (
        <p className={`${panelCls} text-[15px] text-[#40586b]`}>
          No events yet. Freeze an activity and its record appears here — saved state only, never a preview.
        </p>
      ) : (
        <ol className="min-w-0 divide-y divide-[#d7e2e9] rounded-lg border border-[#c8d6de] bg-white/80">
          {events.map((e, i) => (
            <li key={`${e.at}-${i}`} className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2.5 text-[14px]">
              <span className="font-mono text-[12px] text-[#7d95a6]">{String(e.at || '').slice(0, 16).replace('T', ' ')}</span>
              <span className="rounded bg-[#e2ecf2] px-1.5 py-0.5 text-[11px] font-medium">{e.action.replace(/_/g, ' ')}</span>
              <span className="min-w-0 flex-1">{e.detail}</span>
              {(e.from || e.to) && (
                <span className="font-mono text-[12px] text-[#5b7284]">{e.from || '—'} → {e.to || '—'}</span>
              )}
              {e.note && <span className="w-full text-[13px] text-[#40586b]">{e.note}</span>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
