'use client';

/**
 * World Observatory Lens
 *
 * Concord's first large-scale simulation-observability surface. Before this,
 * `/lenses/ops-telemetry` showed infra health only (heartbeat timing, worker
 * pools, brain endpoints) — zero simulation *content*. Nothing let anyone
 * see population/faction/realm/district state across the whole platform at
 * a glance. This lens reads the two real, tested `worldstate.*` macros
 * (`server/domains/world-overview.js`) and renders them as a dense,
 * real-time-feeling "mission control" board — matching this repo's own
 * Bloomberg-terminal admin density (see `docs/UI_QUALITY_RUBRIC.md` §3 and
 * `/lenses/ops-telemetry` as the closest sibling reference) rather than a
 * generic dashboard-template look.
 *
 * Two macros, both read-only, no new tables, no mutation:
 *   worldstate.overview      -> lightweight per-world summary grid
 *   worldstate.world_detail  -> per-world deep-dive on click/select
 *
 * Every section renders an HONEST empty state when the underlying data is
 * genuinely absent (a world with zero realms shows "No realms have formed"
 * — never a fabricated realm card). Faction relation scores, realm
 * legitimacy/treasury, and district building density are rendered exactly
 * as the backend reports them — no invented rounding, no placeholder
 * numbers standing in for missing data.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LensShell } from '@/components/lens/LensShell';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';

import { useLensCommand } from '@/hooks/useLensCommand';
import { lensRun } from '@/lib/api/client';
import {
  Radar,
  Users,
  Flag,
  Crown,
  Building2,
  AlertTriangle,
  RefreshCcw,
  ShieldAlert,
  ShieldCheck,
  Coins,
  Globe2,
  Download,
} from 'lucide-react';

// ── Real macro response shapes (server/domains/world-overview.js) ──────────

interface WorldSummary {
  worldId: string;
  name: string;
  isTestWorld?: boolean;
  activeUsers: number;
  factionCount: number;
  realmCount: number;
  districtCount: number;
  stuckFactionSchedulers: number;
}

interface FactionState {
  factionId: string;
  stance: string;
  target: string | null;
  momentum: number;
  phase: string | null;
}

interface FactionRelation {
  a: string;
  b: string;
  score: number;
  kind: string;
  /** True when at least one side has no living presence in this world. */
  crossWorld?: boolean;
}

interface RealmCitizens {
  avg: number;
  count: number;
  low: number;
  high: number;
}

interface Realm {
  id: string;
  name: string;
  factionId: string | null;
  rulerKind: string | null;
  rulerId: string | null;
  legitimacy: number;
  treasury: number;
  taxRate: number;
  citizens: RealmCitizens;
}

interface District {
  id: string;
  name: string;
  areaM2: number | null;
  buildingCount: number | null;
  lightingTag: string | null;
}

interface HealthFinding {
  pathology: string;
  category: string;
  subjectId: string;
  /** Current status (overdue/stuck/healed) — never the repair class alone. */
  disposition: string;
  /** Mechanical-repair class from classifyDisposition; not the row STATUS. */
  repairClass?: string;
  detail?: { overdue_s?: number };
}

interface WorldDetail {
  worldName?: string | null;
  isTestWorld?: boolean;
  worldId: string;
  population: { activeUsers: number };
  factions: { count: number; states: FactionState[]; relations: FactionRelation[] };
  realms: Realm[];
  districts: District[];
  health: { platformWideChecked: number; factionSchedulerFindings: HealthFinding[] };
}

const REFRESH_MS = 15_000;

const RELATION_TONE: Record<string, string> = {
  war: 'border-red-500/40 bg-red-500/10 text-red-200',
  tension: 'border-amber-500/40 bg-amber-500/10 text-amber-200',
  truce: 'border-sky-500/40 bg-sky-500/10 text-sky-200',
  alliance: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200',
  tribute: 'border-violet-500/40 bg-violet-500/10 text-violet-200',
  neutral: 'border-zinc-600/40 bg-zinc-500/10 text-zinc-300',
};

function relationTone(kind: string): string {
  return RELATION_TONE[kind] || RELATION_TONE.neutral;
}

/** Formats a real fractional tax rate (e.g. 0.15) as a percentage without
 * inventing precision beyond what the backend stores (max 2 decimals). */
function formatTaxRate(taxRate: number): string {
  const pct = Number((taxRate * 100).toFixed(2));
  return `${pct}%`;
}

function formatOverdue(overdueS: number | undefined): string {
  if (overdueS == null || !Number.isFinite(overdueS)) return '';
  const h = Math.floor(overdueS / 3600);
  const m = Math.floor((overdueS % 3600) / 60);
  if (h > 0) return `${h}h ${m}m overdue`;
  return `${m}m overdue`;
}

type ObsView = 'worlds' | 'factions' | 'realms' | 'districts' | 'liveness';

const OBS_TABS: { id: ObsView; label: string; keys: string; hint: string; icon: typeof Radar }[] = [
  { id: 'worlds', label: 'Worlds', keys: '1', hint: 'Per-world population, factions, realms and districts', icon: Globe2 },
  { id: 'factions', label: 'Factions', keys: '2', hint: 'Faction stance, momentum and relations', icon: Flag },
  { id: 'realms', label: 'Realms', keys: '3', hint: 'Realm legitimacy, treasury, tax and citizens', icon: Crown },
  { id: 'districts', label: 'Districts', keys: '4', hint: 'District area, buildings and lighting', icon: Building2 },
  { id: 'liveness', label: 'Liveness', keys: '5', hint: 'Faction scheduler liveness findings', icon: ShieldAlert },
];

// S3 (F5): the export carries the DISPLAYED state — the header's
// generic artifact export rode a kind with no rows and produced token
// files. This one serializes what the reader is looking at.
// F8: loyalty values render rounded to one decimal — whole numbers
// stay whole ("60"), leaked floats die ("36.13999999999999" → "36.1").
function fmtLoyalty(n: unknown): string {
  const v = Math.round(Number(n) * 10) / 10;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

function exportObservatory(format: 'json' | 'csv', overview: WorldSummary[], detail: WorldDetail | null) {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  let blob: Blob; let name: string;
  if (format === 'json') {
    blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), worlds: overview, detail }, null, 2)], { type: 'application/json' });
    name = `world-observatory-${stamp}.json`;
  } else {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [
      ['world', 'test_data', 'active_users', 'factions', 'realms', 'districts', 'stuck_schedulers'].join(','),
      ...overview.map((w) => [esc(w.name), w.isTestWorld ? 'yes' : 'no', w.activeUsers, w.factionCount, w.realmCount, w.districtCount, w.stuckFactionSchedulers].join(',')),
    ];
    blob = new Blob([rows.join('\n')], { type: 'text/csv' });
    name = `world-observatory-${stamp}.csv`;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  // FIX-world-observatory-export_nothing-096: return the receipt so the
  // page can confirm the export — the download worked (live 2026-12-08:
  // world-observatory-2026-12-08-05-00-29.json, 4,645 bytes, 18 worlds)
  // but the lens showed no toast or notice at all.
  return { name, count: overview.length };
}

export default function WorldObservatoryPage() {
  const [view, setView] = useState<ObsView>('worlds');
  const [overview, setOverview] = useState<WorldSummary[]>([]);
  /** Platform-wide distinct stuck schedulers from overview (not a sum of per-world rows). */
  const [stuckSchedulersDistinct, setStuckSchedulersDistinct] = useState<number | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);
  /** S4 (F8): a MANUAL refresh receipt, distinct from the auto scan —
   * the retired surface advanced one stamp for both, so a refresh
   * could never be verified from the surface. */
  const [lastManualRefresh, setLastManualRefresh] = useState<Date | null>(null);

  const [selectedWorldId, setSelectedWorldId] = useState<string | null>(null);
  const [worldQuery, setWorldQuery] = useState('');
  const [factionQuery, setFactionQuery] = useState('');
  const [districtQuery, setDistrictQuery] = useState('');
  const [detail, setDetail] = useState<WorldDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  /** FIX-world-observatory-export_nothing-096: the export receipt the
   * page shows after a download, naming the file and the world count. */
  const [exportReceipt, setExportReceipt] = useState<{ name: string; count: number; format: 'json' | 'csv' } | null>(null);
  const handleExport = useCallback((format: 'json' | 'csv') => {
    const receipt = exportObservatory(format, overview, detail);
    setExportReceipt({ ...receipt, format });
  }, [overview, detail]);

  const worldNeedle = worldQuery.trim().toLowerCase();
  const visibleWorlds = overview.filter((w) =>
    !worldNeedle || `${w.name} ${w.worldId}`.toLowerCase().includes(worldNeedle));
  const factionNeedle = factionQuery.trim().toLowerCase();
  const visibleFactionStates = (detail?.factions.states ?? []).filter((s) =>
    !factionNeedle || `${s.factionId} ${s.stance} ${s.phase ?? ''}`.toLowerCase().includes(factionNeedle));
  const districtNeedle = districtQuery.trim().toLowerCase();
  const visibleDistricts = (detail?.districts ?? []).filter((d) =>
    !districtNeedle || `${d.name} ${d.lightingTag ?? ''}`.toLowerCase().includes(districtNeedle));

  // Tracks the in-flight worldId so a slow response for a since-deselected
  // world can't clobber the currently-selected world's detail panel.
  const inflightWorldId = useRef<string | null>(null);

  const refreshOverview = useCallback(async () => {
    setOverviewLoading(true);
    setOverviewError(null);
    try {
      const res = await lensRun<{
        ok: boolean;
        worlds?: WorldSummary[];
        stuckSchedulersDistinct?: number;
        reason?: string;
      }>('worldstate', 'overview', {});
      const payload = res.data.result;
      if (res.data.ok && payload?.ok) {
        setOverview(payload.worlds || []);
        setStuckSchedulersDistinct(
          typeof payload.stuckSchedulersDistinct === 'number'
            ? payload.stuckSchedulersDistinct
            : null,
        );
        setHasLoadedOnce(true);
      } else {
        setOverviewError(res.data.error || payload?.reason || 'Failed to load world overview');
      }
      setLastRefresh(new Date());
    } catch (e) {
      setOverviewError(e instanceof Error ? e.message : String(e));
    } finally {
      setOverviewLoading(false);
    }
  }, []);

  const loadDetail = useCallback(async (worldId: string) => {
    inflightWorldId.current = worldId;
    setDetailLoading(true);
    setDetailError(null);
    try {
      const res = await lensRun<WorldDetail & { ok: boolean; reason?: string }>(
        'worldstate',
        'world_detail',
        { worldId },
      );
      // A newer selection superseded this in-flight request — drop it.
      if (inflightWorldId.current !== worldId) return;
      const payload = res.data.result;
      if (res.data.ok && payload?.ok) {
        setDetail(payload);
      } else {
        setDetail(null);
        setDetailError(res.data.error || payload?.reason || 'Failed to load world detail');
      }
    } catch (e) {
      if (inflightWorldId.current !== worldId) return;
      setDetail(null);
      setDetailError(e instanceof Error ? e.message : String(e));
    } finally {
      if (inflightWorldId.current === worldId) setDetailLoading(false);
    }
  }, []);

  const selectWorld = useCallback(
    (worldId: string) => {
      setSelectedWorldId(worldId);
      setFactionQuery('');
      setDistrictQuery('');
      loadDetail(worldId);
    },
    [loadDetail],
  );

  const openWorld = useCallback(
    (worldId: string) => {
      selectWorld(worldId);
      setView('factions');
    },
    [selectWorld],
  );

  const refreshAll = useCallback(() => {
    refreshOverview();
    if (selectedWorldId) loadDetail(selectedWorldId);
  }, [refreshOverview, selectedWorldId, loadDetail]);

  const manualRefresh = useCallback(() => {
    setLastManualRefresh(new Date());
    refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    void Promise.resolve().then(refreshOverview);
  }, [refreshOverview]);

  useEffect(() => {
    const id = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        refreshAll();
      }
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [refreshAll]);

  useLensCommand(
    [
      { id: 'refresh', keys: 'r', description: 'Refresh the observatory now', category: 'actions', action: manualRefresh },
      ...OBS_TABS.map((t) => ({
        id: `obs-${t.id}`,
        keys: t.keys,
        description: `${t.label} — ${t.hint}`,
        category: 'navigation' as const,
        action: () => setView(t.id),
      })),
    ],
    { lensId: 'world-observatory' },
  );

  const currentTab = OBS_TABS.find((t) => t.id === view)!;

  // Prefer the backend's distinct platform-wide count. Never sum per-world
  // finding-list lengths — that double-counts schedulers present in >1 world.
  const totalStuck = stuckSchedulersDistinct ?? 0;
  const totalActiveUsers = useMemo(
    () => overview.reduce((sum, w) => sum + (w.activeUsers || 0), 0),
    [overview],
  );

  if (!hasLoadedOnce && overviewLoading && !overviewError) {
    return (
      <LensShell lensId="world-observatory" asMain={false}>
        <div
          role="status"
          aria-busy="true"
          aria-label="Loading world observatory"
          className="flex min-h-screen flex-col items-center justify-center gap-3 bg-zinc-950 text-slate-300"
        >
          <RefreshCcw className="h-6 w-6 animate-spin text-cyan-400" aria-hidden="true" />
          <p className="text-sm">Scanning worlds…</p>
        </div>
      </LensShell>
    );
  }

  if (!hasLoadedOnce && overviewError) {
    return (
      <LensShell lensId="world-observatory" asMain={false}>
        <div
          role="alert"
          aria-label="World observatory failed to load"
          className="flex min-h-screen flex-col items-center justify-center gap-4 bg-zinc-950 px-6 text-center text-slate-300"
        >
          <AlertTriangle className="h-7 w-7 text-red-400" aria-hidden="true" />
          <div>
            <p className="text-sm font-semibold text-red-200">{overviewError}</p>
          </div>
          <button
            onClick={refreshOverview}
            disabled={overviewLoading}
            className="flex items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50"
          >
            <RefreshCcw className={`h-3.5 w-3.5 ${overviewLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
            {overviewLoading ? 'retrying…' : 'Retry'}
          </button>
        </div>
      </LensShell>
    );
  }

  return (
    <LensShell lensId="world-observatory" asMain={false}>

      <DepthBadge lensId="world-observatory" size="sm" className="ml-2" />
      <NorthStarFrame
        lensId="world-observatory"
        crumb="World observatory"
        subtitle="Population, faction, realm, and district state across every world, read live from the simulation. A young world may still show the numbers it started with."
        actions={
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
            {totalStuck > 0 && (
              <span className="flex items-center gap-1 rounded-full border border-red-500/40 bg-red-500/10 px-2.5 py-1 font-medium text-red-200">
                <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                {totalStuck} distinct stuck scheduler{totalStuck === 1 ? '' : 's'}
              </span>
            )}
            {lastRefresh && <span>scanned {lastRefresh.toLocaleTimeString()}</span>}
            {lastManualRefresh && <span className="text-cyan-300">manual refresh {lastManualRefresh.toLocaleTimeString()}</span>}
            <span>{overview.filter((w) => !w.isTestWorld).length} world{overview.filter((w) => !w.isTestWorld).length === 1 ? '' : 's'}{overview.some((w) => w.isTestWorld) ? ` · ${overview.filter((w) => w.isTestWorld).length} test` : ''}</span>
            <button type="button" onClick={() => handleExport('json')} className="inline-flex min-h-[40px] items-center rounded-full border border-white/15 px-2.5 py-1 hover:bg-white/10" title="Download the displayed observatory state as JSON">Export JSON</button>
            <button type="button" onClick={() => handleExport('csv')} className="inline-flex min-h-[40px] items-center rounded-full border border-white/15 px-2.5 py-1 hover:bg-white/10" title="Download the world grid as CSV">Export CSV</button>
            <span>{totalActiveUsers} active user{totalActiveUsers === 1 ? '' : 's'}</span>
          </div>
        }
        tabs={OBS_TABS.map((t) => ({ id: t.id, label: t.label, icon: t.icon, keys: t.keys, hint: t.hint }))}
        activeTab={view}
        onTab={(id) => setView(id as ObsView)}
        tabsLabel="Observatory views"
        cta={{
          label: overviewLoading ? 'Refreshing…' : 'Refresh observatory',
          icon: RefreshCcw,
          onClick: manualRefresh,
          title: 'Rescan all worlds (R)',
          disabled: overviewLoading,
        }}
      >
        <main aria-label="World Observatory" className="space-y-4">
          {overviewError && (
            <div role="alert" className="flex items-center gap-2 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-[11px] text-red-200">
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" /> <span className="flex-1 break-words">{overviewError}</span>
              <button onClick={refreshOverview} disabled={overviewLoading} className="inline-flex min-h-[40px] shrink-0 items-center justify-center rounded border border-red-400/40 bg-red-500/10 px-2 py-0.5 text-[10px] font-medium text-red-100 hover:bg-red-500/20 disabled:opacity-50">
                Retry
              </button>
            </div>
          )}

          {exportReceipt && (
            <div role="status" className="flex items-center gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-[11px] text-emerald-200">
              <Download className="h-3.5 w-3.5" aria-hidden="true" /> <span className="flex-1 break-words">Exported {exportReceipt.name} — {exportReceipt.count} world{exportReceipt.count === 1 ? '' : 's'} ({exportReceipt.format.toUpperCase()}).</span>
            </div>
          )}

          {view === 'worlds' && (
          <div className="rounded-2xl border border-white/10 bg-[#111] p-4">
            <h2 className="mb-2 flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-cyan-300">
              <Radar className="h-4 w-4" /> Worlds
            </h2>
            {overview.length === 0 ? (
              <p className="text-[11px] text-slate-400">No worlds detected on this instance.</p>
            ) : (
              <>
              <input
                type="text"
                value={worldQuery}
                onChange={(e) => setWorldQuery(e.target.value)}
                placeholder="Search worlds by name…"
                aria-label="Search worlds"
                className="mb-2.5 w-full min-h-[40px] rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-100"
              />
              {visibleWorlds.length === 0 ? (
                <p className="text-[11px] text-slate-400">No worlds match your search.</p>
              ) : (
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" role="group" aria-label="World summary grid">
                {visibleWorlds.map((w) => {
                  const selected = w.worldId === selectedWorldId;
                  const stuck = w.stuckFactionSchedulers > 0;
                  return (
                    <button
                      key={w.worldId}
                      onClick={() => openWorld(w.worldId)}
                      aria-pressed={selected}
                      aria-label={`Drill into ${w.name}`}
                      className={`flex flex-col gap-2 rounded-lg border p-3 text-left transition-colors ${
                        selected
                          ? 'border-cyan-400/70 bg-cyan-500/10 ring-1 ring-cyan-400/40'
                          : stuck
                            ? 'border-red-500/30 bg-red-500/5 hover:bg-red-500/10'
                            : 'border-zinc-800 bg-black/20 hover:border-cyan-500/30 hover:bg-cyan-500/5'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[13px] font-semibold text-slate-100">{w.name}</span>
                        {w.isTestWorld && (
                          <span className="shrink-0 rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-amber-200">Test data</span>
                        )}
                        {stuck ? (
                          <span className="flex shrink-0 items-center gap-1 rounded-full bg-red-500/20 px-1.5 py-0.5 text-[9px] font-medium text-red-200" title="Stuck faction schedulers in this world (a scheduler stuck in several worlds counts once in the distinct headline)">
                            <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                            {w.stuckFactionSchedulers} stuck
                          </span>
                        ) : (
                          <span className="flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-medium text-emerald-300">
                            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                            nominal
                          </span>
                        )}
                      </div>
                      {/* FIX-world-observatory-005: the world slug was filed at 2.67:1 (live re-measure 7.11:1, passing) — slate-300 keeps it AA under any sampling. */}
                      <p className="truncate font-mono text-[10px] text-slate-300">{w.worldId}</p>
                      <div className="grid grid-cols-4 gap-1.5 text-center">
                        <MiniStat icon={Users} value={w.activeUsers} label="users" />
                        <MiniStat icon={Flag} value={w.factionCount} label="factions" />
                        <MiniStat icon={Crown} value={w.realmCount} label="realms" />
                        <MiniStat icon={Building2} value={w.districtCount} label="districts" />
                      </div>
                    </button>
                  );
                })}
              </div>
              )}
              </>
            )}
          </div>

          )}

          {view !== 'worlds' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Choose a world">
                {overview.length === 0 && <span className="text-[11px] text-zinc-400">No worlds detected on this instance.</span>}
                {overview.map((w) => (
                  <button
                    key={w.worldId}
                    type="button"
                    onClick={() => selectWorld(w.worldId)}
                    aria-pressed={w.worldId === selectedWorldId}
                    className={`inline-flex min-h-[40px] items-center rounded-full border px-3 py-1 text-[12px] transition-colors ${
                      w.worldId === selectedWorldId
                        ? 'border-cyan-400/70 bg-cyan-500/10 text-cyan-100'
                        : 'border-white/10 text-zinc-400 hover:text-zinc-100'
                    }`}
                  >
                    {w.name}
                  </button>
                ))}
                {detailLoading && <RefreshCcw className="h-3 w-3 animate-spin text-cyan-400" aria-hidden="true" />}
              </div>

              {!selectedWorldId && overview.length > 0 && (
                <p className="rounded-2xl border border-white/10 bg-[#111] p-4 text-[12px] text-zinc-400">
                  Pick a world above to see its {currentTab.label.toLowerCase()}.
                </p>
              )}

              {detailError && (
                <div role="alert" className="flex items-center gap-2 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-[11px] text-red-200">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" /> <span className="flex-1 break-words">{detailError}</span>
                </div>
              )}

              {detail && detail.worldId === selectedWorldId && (
                <>
              {detail.isTestWorld && (
                <p className="mb-4 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                  TEST DATA — this world is test/harness data, not a canon world. Its figures are shown for completeness and are badged everywhere they appear.
                </p>
              )}
              {view === 'factions' && (
                <div className="mb-4 flex flex-wrap gap-3">
                  <Metric label="active users" value={String(detail.population.activeUsers)} />
                  <Metric label="scanned platform-wide" value={String(detail.health.platformWideChecked)} />
                </div>
              )}
              {view === 'factions' && (
                <div className="rounded-2xl border border-white/10 bg-[#111] p-4">
                  {/* Faction relations + states */}
                  <div>
                    <h3 className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-fuchsia-300">
                      <Flag className="h-3.5 w-3.5" /> Factions
                    </h3>
                    {detail.factions.count === 0 ? (
                      <p className="text-[11px] text-slate-400">No factions have a living presence in this world.</p>
                    ) : (
                      <div className="space-y-2">
                        {/* F3: card factionCount = living presence; this tab lists stance rows only. */}
                        <p className="text-[11px] text-slate-400" data-testid="faction-count-legend">
                          {detail.factions.states.length} with stance rows
                          {' · '}
                          {detail.factions.count} with living presence
                          {detail.factions.count > detail.factions.states.length
                            ? ` · ${detail.factions.count - detail.factions.states.length} present without a strategy stance`
                            : ''}
                        </p>
                        <input
                          type="text"
                          value={factionQuery}
                          onChange={(e) => setFactionQuery(e.target.value)}
                          placeholder="Filter factions by id or stance…"
                          aria-label="Filter factions"
                          className="w-full min-h-[40px] rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-100"
                        />
                        {visibleFactionStates.length === 0 && (
                          <p className="text-[11px] text-slate-400">No factions match your filter.</p>
                        )}
                        <div className="grid gap-1.5 sm:grid-cols-2">
                          {visibleFactionStates.map((s) => (
                            <div key={s.factionId} className="rounded border border-fuchsia-500/20 bg-fuchsia-500/5 px-2.5 py-1.5 text-[11px]">
                              <div className="flex items-center justify-between">
                                <span className="font-mono font-semibold text-fuchsia-200">{s.factionId}</span>
                                <span className="rounded bg-fuchsia-500/20 px-1.5 py-0.5 text-[10px] text-fuchsia-100">{s.stance}</span>
                              </div>
                              <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
                                <span>momentum {s.momentum}</span>
                                {s.phase && <span>phase {s.phase}</span>}
                              </div>
                            </div>
                          ))}
                        </div>
                        {detail.factions.relations.length === 0 ? (
                          <p className="text-[11px] text-slate-400">No tracked relations between these factions yet.</p>
                        ) : (
                          <div className="space-y-2">
                            <p className="text-[11px] text-slate-400">
                              Relations touching this world&rsquo;s factions. Edges whose other side has no living presence here are grouped as cross-world — they are not this world&rsquo;s internal relations.
                            </p>
                            {[{ label: 'Within this world', items: detail.factions.relations.filter((r) => !r.crossWorld) }, { label: 'Cross-world relations', items: detail.factions.relations.filter((r) => r.crossWorld) }].filter((g) => g.items.length > 0).map((g) => (
                            <div key={g.label}>
                              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">{g.label}</p>
                              <div className="flex flex-wrap gap-1.5">
                            {g.items.map((r) => (
                              <span
                                key={`${r.a}:${r.b}`}
                                className={`flex items-center gap-1.5 rounded-full border px-2 py-1 text-[10px] ${relationTone(r.kind)}`}
                                data-cross-world={r.crossWorld ? 'true' : 'false'}
                              >
                                <span className="font-mono">{r.a}</span>
                                <span aria-hidden="true">⇄</span>
                                <span className="font-mono">{r.b}</span>
                                <span className="opacity-70">·</span>
                                <span className="font-semibold uppercase">{r.kind}</span>
                                <span className="font-mono opacity-80">{r.score}</span>
                                {r.crossWorld && (
                                  <span className="rounded bg-black/30 px-1 py-0.5 text-[9px] uppercase tracking-wide opacity-90">
                                    cross-world
                                  </span>
                                )}
                              </span>
                            ))}
                              </div>
                            </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                </div>
              )}
              {view === 'realms' && (
                <div className="rounded-2xl border border-white/10 bg-[#111] p-4">
                  {/* Realms */}
                  <div>
                    <h3 className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-300">
                      <Crown className="h-3.5 w-3.5" /> Realms
                    </h3>
                    {detail.realms.length === 0 ? (
                      <p className="text-[11px] text-slate-400">No realms have formed in this world yet.</p>
                    ) : (
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {detail.realms.map((r) => (
                          <div key={r.id} className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-2.5 text-[11px]">
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-amber-100">{r.name}</span>
                              <span className="font-mono text-[9px] text-amber-300/60">{r.id}</span>
                            </div>
                            <p className="mt-0.5 text-[10px] text-amber-300/70">
                              {r.rulerKind ?? 'unknown ruler'}{r.rulerId ? ` · ${r.rulerId}` : ''}
                            </p>
                            <div className="mt-2 grid grid-cols-3 gap-1.5">
                              <SmallStat label="legitimacy" value={String(r.legitimacy)} />
                              <SmallStat
                                label="treasury"
                                value={r.treasury.toLocaleString()}
                                icon={Coins}
                              />
                              <SmallStat label="tax rate" value={formatTaxRate(r.taxRate)} />
                            </div>
                            <div className="mt-2 border-t border-amber-500/10 pt-1.5 text-[10px] text-amber-300/70">
                              {r.citizens.count === 0 ? (
                                <span>no citizens tracked</span>
                              ) : (
                                <span>
                                  {r.citizens.count} citizen{r.citizens.count === 1 ? '' : 's'} · loyalty avg {fmtLoyalty(r.citizens.avg)} (range {fmtLoyalty(r.citizens.low)}–{fmtLoyalty(r.citizens.high)})
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                </div>
              )}
              {view === 'districts' && (
                <div className="rounded-2xl border border-white/10 bg-[#111] p-4">
                  {/* Districts */}
                  <div>
                    <h3 className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                      <Building2 className="h-3.5 w-3.5" /> Districts
                    </h3>
                    {detail.districts.length === 0 ? (
                      <p className="text-[11px] text-slate-400">No districts platted in this world yet.</p>
                    ) : (
                      <>
                      <input
                        type="text"
                        value={districtQuery}
                        onChange={(e) => setDistrictQuery(e.target.value)}
                        placeholder="Filter districts by name or lighting…"
                        aria-label="Filter districts"
                        className="mb-2 w-full min-h-[40px] rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-100"
                      />
                      <div className="overflow-x-auto">
                        <table className="w-full text-[11px]" aria-label="District density">
                          <caption className="sr-only">Per-district area, building count, and lighting tag</caption>
                          <thead>
                            <tr className="border-b border-zinc-800 text-left text-slate-400">
                              <th scope="col" className="px-2 py-1">district</th>
                              <th className="px-2 py-1 text-right">area (m²)</th>
                              <th className="px-2 py-1 text-right">buildings</th>
                              <th className="px-2 py-1">lighting</th>
                            </tr>
                          </thead>
                          <tbody>
                            {visibleDistricts.map((d) => (
                              <tr key={d.id} className="border-b border-zinc-900">
                                <td className="px-2 py-1 text-slate-200">{d.name}</td>
                                <td className="px-2 py-1 text-right font-mono text-slate-300">
                                  {d.areaM2 == null ? '—' : d.areaM2.toLocaleString()}
                                </td>
                                <td className="px-2 py-1 text-right font-mono text-slate-300">
                                  {d.buildingCount == null ? '—' : d.buildingCount}
                                </td>
                                <td className="px-2 py-1 text-slate-400">{d.lightingTag ?? '—'}</td>
                              </tr>
                            ))}
                            {visibleDistricts.length === 0 && (
                              <tr><td colSpan={4} className="px-2 py-2 text-slate-400">No districts match your filter.</td></tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                      </>
                    )}
                  </div>

                </div>
              )}
              {view === 'liveness' && (
                <div className="rounded-2xl border border-white/10 bg-[#111] p-4">
                  {/* Liveness findings */}
                  <div>
                    <h3 className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-red-300">
                      <ShieldAlert className="h-3.5 w-3.5" /> Faction scheduler liveness
                    </h3>
                    {detail.health.factionSchedulerFindings.length === 0 ? (
                      <p className="flex items-center gap-1.5 text-[11px] text-emerald-400">
                        <ShieldCheck className="h-3.5 w-3.5" /> No stuck faction schedulers detected.
                      </p>
                    ) : (
                      <div className="space-y-1">
                        {detail.health.factionSchedulerFindings.map((f) => (
                          <div key={f.subjectId} className="flex items-center justify-between rounded border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-100">
                            <span className="font-mono">{f.subjectId}</span>
                            <span>{f.pathology}{f.detail?.overdue_s != null ? ` · ${formatOverdue(f.detail.overdue_s)}` : ''}</span>
                            <span className="rounded bg-red-500/20 px-1.5 py-0.5 text-[10px] uppercase">{f.disposition}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
                </>
              )}
            </div>
          )}
        </main>
      </NorthStarFrame>
    </LensShell>
  );
}

function MiniStat({ icon: Icon, value, label }: { icon: React.ComponentType<{ className?: string }>; value: number; label: string }) {
  return (
    <div className="flex flex-col items-center gap-0.5 rounded bg-black/20 py-1">
      <Icon className="h-3 w-3 text-slate-400" aria-hidden="true" />
      <span className="font-mono text-[11px] font-semibold text-slate-100">{value}</span>
      {/* FIX-world-observatory-005: the 8px stat label was filed at 3.69:1 (live re-measure 4.54:1, passing by 0.04) — slate-300 keeps it AA under any sampling. */}
      <span className="text-[8px] uppercase tracking-wide text-slate-300">{label}</span>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 px-2.5 py-1.5">
      <div className="text-[10px] uppercase tracking-wider text-slate-400">{label}</div>
      <div className="mt-0.5 text-sm font-semibold tabular-nums text-slate-100">{value}</div>
    </div>
  );
}

function SmallStat({ label, value, icon: Icon }: { label: string; value: string; icon?: React.ComponentType<{ className?: string }> }) {
  return (
    <div className="rounded bg-amber-500/10 px-1.5 py-1">
      <div className="flex items-center gap-0.5 text-[8px] uppercase tracking-wide text-amber-300/70">
        {Icon && <Icon className="h-2.5 w-2.5" aria-hidden="true" />} {label}
      </div>
      <div className="font-mono text-[11px] text-amber-100">{value}</div>
    </div>
  );
}
