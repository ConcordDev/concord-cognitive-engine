/* eslint-disable @typescript-eslint/no-explicit-any */
'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { lensRun, api } from '@/lib/api/client';
import { ChartKit } from '@/components/viz';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { ds } from '@/lib/design-system';
import { cn } from '@/lib/utils';
import {
  Hammer,
  Plus,
  Trash2,
  ListChecks,
  Package,
  Wrench,
  CheckCircle2,
  Circle,
  ArrowUp,
  ArrowDown,
  GitFork,
  Globe,
  ExternalLink,
  X,
  Camera,
  Loader2,
  ShoppingCart,
  Filter,
  Scissors,
  Pencil,
  Save,
  ShieldAlert,
  Clock3,
  Calculator,
} from 'lucide-react';
import { activateOnEnterOrSpace } from '@/lib/a11y/editable-target';

// ── Shapes mirrored from server/domains/diy.js ──────────────────────
interface DStep {
  id: string;
  order: number;
  title: string;
  text: string;
  photoUrl: string;
  resultPhotoUrl: string;
  estimatedMinutes: number;
  complete: boolean;
  completedAt: string | null;
}
interface DBomLink { retailer: string; url: string }
interface DBomLine {
  id: string;
  item: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  supplier: string;
  owned: boolean;
  links: DBomLink[];
  lineTotal?: number;
}
interface DProject {
  id: string;
  name: string;
  category: string;
  difficulty: string;
  description: string;
  estimatedHours: number;
  tags: string[];
  steps: DStep[];
  bom: DBomLine[];
  cutList?: { stockLength: number; cuts: { label: string; length: number; quantity: number }[]; updatedAt?: string } | null;
  status: string;
  published?: boolean;
  forkedFrom: { projectId: string; name: string } | null;
  createdAt: string;
  stepCount: number;
  completeSteps: number;
  progressPct: number;
  bomLineCount: number;
  bomOwnedCount: number;
  materialsCost: number;
  toBuyCost: number;
}
interface DRollup {
  projectName: string;
  lines: DBomLine[];
  lineCount: number;
  totalCost: number;
  ownedValue: number;
  toBuyCost: number;
  toBuyCount: number;
  bySupplier: Record<string, number>;
  budgetTip: string;
}
interface DToolCheck { tool: string; owned: boolean; condition: string | null; usable: boolean }
interface DGate {
  projectName: string;
  checks: DToolCheck[];
  readyToStart: boolean;
  missing: string[];
  unusable: string[];
  verdict: string;
}
interface DFacets {
  total: number;
  byDifficulty: Record<string, number>;
  byCategory: Record<string, number>;
  byStatus: Record<string, number>;
  costBands: Record<string, number>;
  timeBands: Record<string, number>;
}
interface DCatalogEntry {
  projectId: string;
  name: string;
  category: string;
  difficulty: string;
  estimatedHours: number;
  stepCount: number;
  bomLineCount: number;
  materialsCost: number;
  publishedAt: string;
  isMine: boolean;
}
interface DCutBoard { board: number; cuts: string[]; remaining: number; utilization: number }
interface DCutList {
  stockLength: number;
  kerfWidth: number;
  totalCuts: number;
  boardsNeeded: number;
  boards: DCutBoard[];
  efficiency: number;
  totalWaste: number;
  wasteTip: string;
}
interface DEstimate {
  totalEstimate: number;
  perUnit: number;
  budgetTip: string;
  breakdown: {
    materialsCost: number; wasteAllowance: number; adjustedMaterials: number;
    laborCost: number; laborHours: number; hourlyRate: number;
    contingency: number; contingencyRate: string;
  };
}
interface DSafety {
  riskLevel: string;
  requiredPPE: string[];
  hazards: string[];
  precautions: string[];
  safetyScore: number;
  clearToStart: boolean;
  firstAid: string[];
}
interface DBuildTime {
  grandTotalMinutes: number;
  grandTotalHours: number;
  setupCleanupMinutes: number;
  weekends: number;
  experienceMultiplier: number;
  tip: string;
  steps?: { step: string; baseMinutes: number; adjustedMinutes: number }[];
}

const DIFFICULTIES = ['beginner', 'intermediate', 'advanced', 'expert'];
const CATEGORIES = ['Woodworking', 'Electronics', 'Sewing', 'Metalwork', 'Painting', '3D Printing', 'Plumbing', 'Automotive', 'Garden', 'Other'];
const TOOL_CONDITIONS = ['Good', 'Fair', 'Needs Repair', 'Out of Service'];

const diffColor: Record<string, string> = {
  beginner: 'text-green-400',
  intermediate: 'text-cyan-400',
  advanced: 'text-orange-400',
  expert: 'text-red-400',
};
const statusColor: Record<string, string> = {
  planning: 'bg-gray-500/20 text-gray-300',
  in_progress: 'bg-cyan-500/20 text-cyan-300',
  completed: 'bg-green-500/20 text-green-300',
};

type WTab = 'steps' | 'bom' | 'tools' | 'cutlist' | 'insights';

export function ProjectWorkshop() {
  const [projects, setProjects] = useState<DProject[]>([]);
  const [facets, setFacets] = useState<DFacets | null>(null);
  const [catalog, setCatalog] = useState<DCatalogEntry[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [active, setActive] = useState<DProject | null>(null);
  const [tab, setTab] = useState<WTab>('steps');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [view, setView] = useState<'mine' | 'browse'>('mine');
  const [filterDiff, setFilterDiff] = useState('all');

  // create-project form
  const [showCreate, setShowCreate] = useState(false);
  const [npName, setNpName] = useState('');
  const [npCategory, setNpCategory] = useState(CATEGORIES[0]);
  const [npDifficulty, setNpDifficulty] = useState('intermediate');
  const [npHours, setNpHours] = useState('');
  const [npDesc, setNpDesc] = useState('');

  // unwrap the double-wrapped { ok, result: { ok, result } } envelope
  const unwrap = <T,>(d: { ok: boolean; result: any }): T | null => {
    if (!d.ok) return null;
    const macro = d.result as { ok?: boolean; result?: T } | null;
    if (!macro || macro.ok === false) return null;
    return (macro && 'result' in macro ? macro.result : (macro as unknown as T)) ?? null;
  };

  const refreshList = useCallback(async () => {
    const [pl, fc, cat] = await Promise.all([
      lensRun('diy', 'project-list', {}),
      lensRun('diy', 'project-facets', {}),
      lensRun('diy', 'project-browse-published', {}),
    ]);
    const plr = unwrap<{ projects: DProject[]; count: number }>(pl.data);
    const fcr = unwrap<DFacets>(fc.data);
    const catr = unwrap<{ catalog: DCatalogEntry[] }>(cat.data);
    if (plr) {
      // Bridge (F-cycle-2): notebook projects live in the artifact
      // store and never reached My Builds. Merge them in as
      // library rows; a name already in the workshop supersedes
      // its notebook original (the brought-in copy).
      let libraryRows: DProject[] = [];
      try {
        const res = await api.get('/api/lens/diy?type=Project&limit=200');
        const artifacts = (res.data?.artifacts || []) as Array<Record<string, any>>;
        const workshopNames = new Set(plr.projects.map((p) => p.name.trim().toLowerCase()));
        libraryRows = artifacts
          .filter((a) => !workshopNames.has(String(a.data?.name || a.title || '').trim().toLowerCase()))
          .map((a) => ({
            id: `library:${a.id}`,
            name: String(a.data?.name || a.title || 'Notebook project'),
            category: String(a.data?.category || 'Other'),
            difficulty: String(a.data?.difficulty || 'intermediate').toLowerCase(),
            description: String(a.data?.description || ''),
            estimatedHours: typeof a.data?.estimatedHours === 'number' ? a.data.estimatedHours : 0,
            tags: [],
            steps: [],
            bom: [],
            cutList: null,
            status: 'planning',
            published: false,
            forkedFrom: null,
            createdAt: String(a.createdAt || ''),
            stepCount: 0,
            completeSteps: 0,
            progressPct: 0,
            bomLineCount: 0,
            bomOwnedCount: 0,
            materialsCost: 0,
            toBuyCost: 0,
          }));
      } catch {
        libraryRows = [];
      }
      setProjects([...plr.projects, ...libraryRows]);
    }
    if (fcr) setFacets(fcr);
    if (catr) setCatalog(catr.catalog);
  }, []);

  const loadProject = useCallback(async (id: string) => {
    if (id.startsWith('library:')) {
      const local = projects.find((p) => p.id === id);
      if (local) {
        setActive(local);
        setActiveId(id);
      }
      return;
    }
    const r = await lensRun('diy', 'project-get', { projectId: id });
    const res = unwrap<{ project: DProject }>(r.data);
    if (res) {
      setActive(res.project);
      setActiveId(id);
    }
  }, [projects]);

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        await refreshList();
      } catch (e) {
        setErr(e instanceof Error ? e.message : 'load failed');
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // /api/lens/run double-wraps: route returns { ok, result } where `result`
  // is the macro's own { ok, result } envelope. Unwrap to the inner result.
  const run = useCallback(
    async (action: string, input: Record<string, unknown>, after?: (res: any) => void) => {
      setBusy(true);
      setErr(null);
      try {
        const r = await lensRun('diy', action, input);
        if (!r.data.ok) {
          setErr(r.data.error || `${action} failed`);
          return null;
        }
        const macro = r.data.result as { ok?: boolean; result?: any; error?: string } | null;
        if (macro && macro.ok === false) {
          setErr(macro.error || `${action} failed`);
          return null;
        }
        const inner = macro && 'result' in macro ? macro.result : macro;
        if (after) after(inner);
        return inner;
      } catch (e) {
        setErr(e instanceof Error ? e.message : `${action} failed`);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const createProject = async () => {
    if (!npName.trim()) return;
    const res = await run('project-create', {
      name: npName.trim(),
      category: npCategory,
      difficulty: npDifficulty,
      estimatedHours: npHours ? parseFloat(npHours) : 0,
      description: npDesc,
    });
    if (res?.project) {
      setShowCreate(false);
      setNpName('');
      setNpHours('');
      setNpDesc('');
      await refreshList();
      await loadProject(res.project.id);
    }
  };

  const bringIntoWorkshop = async (p: DProject) => {
    const res = await run('project-create', {
      name: p.name,
      category: p.category,
      difficulty: DIFFICULTIES.includes(p.difficulty) ? p.difficulty : 'intermediate',
      estimatedHours: p.estimatedHours || 0,
      description: p.description,
    });
    if (res?.project) {
      await refreshList();
      await loadProject(res.project.id);
    }
  };

  const filteredProjects = useMemo(
    () => (filterDiff === 'all' ? projects : projects.filter((p) => p.difficulty === filterDiff)),
    [projects, filterDiff],
  );

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-orange-500/15 pb-3">
        <div className="flex items-center gap-2">
          <Hammer className="h-5 w-5 text-orange-400" />
          <h2 className={ds.heading3}>Project Workshop</h2>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg border border-[#A9C9BA] overflow-hidden">
            <button
              onClick={() => setView('mine')}
              className={cn('px-3 py-1.5 text-xs', view === 'mine' ? 'bg-orange-500/20 text-orange-300' : 'text-[#4F5A54]')}
            >
              My Builds
            </button>
            <button
              onClick={() => setView('browse')}
              className={cn('px-3 py-1.5 text-xs', view === 'browse' ? 'bg-orange-500/20 text-orange-300' : 'text-[#4F5A54]')}
            >
              Remix Catalog
            </button>
          </div>
          <button onClick={() => setShowCreate(true)} className={ds.btnPrimary}>
            <Plus className="h-4 w-4" /> New Project
          </button>
        </div>
      </header>

      {err && (
        <div className="rounded border border-red-500/20 bg-red-500/5 px-3 py-2 text-xs text-red-300">{err}</div>
      )}
      {loading && (
        <div className="flex items-center gap-2 text-xs text-[#4F5A54]">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading workshop…
        </div>
      )}

      {!loading && view === 'browse' && (
        <RemixCatalog
          catalog={catalog}
          busy={busy}
          onFork={async (id) => {
            const res = await run('project-fork', { projectId: id });
            if (res?.project) {
              setView('mine');
              await refreshList();
              await loadProject(res.project.id);
            }
          }}
        />
      )}

      {!loading && view === 'mine' && (
        <div className="grid gap-4 md:grid-cols-[280px_1fr]">
          {/* project list + facets */}
          <div className="space-y-3">
            {facets && facets.total > 0 && <FacetPanel facets={facets} onPick={setFilterDiff} active={filterDiff} />}
            <div className="space-y-1.5">
              {filteredProjects.length === 0 && (
                <div className="rounded border border-dashed border-[#A9C9BA] p-4 text-center text-[11px] text-[#4F5A54]">
                  No projects yet. Start a new build.
                </div>
              )}
              {filteredProjects.map((p) => (
                <button
                  key={p.id}
                  onClick={() => loadProject(p.id)}
                  className={cn(
                    'w-full rounded-lg border p-2.5 text-left transition-colors',
                    activeId === p.id
                      ? 'border-orange-500/50 bg-orange-500/10'
                      : 'border-[#A9C9BA] bg-[#FBF6EA] hover:border-orange-500/30',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm text-white">{p.name}</span>
                    {p.id.startsWith('library:') && (
                      <span className="shrink-0 rounded-full bg-[#E6EFE6] px-1.5 py-0.5 text-[9px] text-[#1C1C1A]">
                        Projects
                      </span>
                    )}
                    {p.published && <Globe className="h-3 w-3 shrink-0 text-cyan-400" />}
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-[10px] text-[#4F5A54]">
                    <span className={diffColor[p.difficulty] || 'text-[#4F5A54]'}>{p.difficulty}</span>
                    <span>· {p.category}</span>
                    {p.forkedFrom && <GitFork className="h-3 w-3 text-[#4F5A54]" />}
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E6EFE6]">
                    <div
                      className="h-full rounded-full bg-orange-500"
                      style={{ width: `${p.progressPct}%` }}
                    />
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10px] text-[#4F5A54]">
                    <span>
                      {p.completeSteps}/{p.stepCount} steps
                    </span>
                    <span>${p.materialsCost.toFixed(0)} mat</span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* active project detail */}
          <div>
            {!active && (
              <div className="rounded-lg border border-dashed border-[#A9C9BA] p-10 text-center text-sm text-[#4F5A54]">
                Select a project to open the workshop.
              </div>
            )}
            {active && active.id.startsWith('library:') && (
              <div className="rounded-lg border border-[#A9C9BA] bg-[#FBF6EA] p-6 text-center space-y-3">
                <p className="text-sm text-white font-medium">{active.name}</p>
                {active.description && <p className="text-xs text-[#4F5A54]">{active.description}</p>}
                <p className="text-xs text-[#4F5A54]">
                  This project lives in the Projects notebook. Bring it into the workshop to add steps and a materials list.
                </p>
                <button
                  onClick={() => bringIntoWorkshop(active)}
                  disabled={busy}
                  className="rounded bg-orange-600 hover:bg-orange-500 disabled:opacity-50 px-3 py-1.5 text-xs text-white"
                >
                  Bring into workshop
                </button>
              </div>
            )}
            {active && !active.id.startsWith('library:') && (
              <ProjectDetail
                project={active}
                tab={tab}
                setTab={setTab}
                busy={busy}
                run={run}
                onChanged={async (proj) => {
                  if (proj) setActive(proj);
                  await refreshList();
                }}
                onReload={() => activeId && loadProject(activeId)}
                onDelete={async () => {
                  await run('project-delete', { projectId: active.id });
                  setActive(null);
                  setActiveId(null);
                  await refreshList();
                }}
              />
            )}
          </div>
        </div>
      )}

      {showCreate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
          onClick={() => setShowCreate(false)} role="button" tabIndex={0} onKeyDown={activateOnEnterOrSpace}>
          <div className={cn(ds.panel, 'w-full max-w-md')} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="New project">
            <div className="mb-4 flex items-center justify-between">
              <h3 className={ds.heading3}>New Project</h3>
              <button onClick={() => setShowCreate(false)} className={ds.btnGhost} aria-label="Close">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className={ds.label}>Project name</label>
                <input className={ds.input} aria-label="Project name" value={npName} onChange={(e) => setNpName(e.target.value)} autoFocus />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={ds.label}>Category</label>
                  <select className={ds.select} aria-label="Category" value={npCategory} onChange={(e) => setNpCategory(e.target.value)}>
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={ds.label}>Difficulty</label>
                  <select className={ds.select} aria-label="Difficulty" value={npDifficulty} onChange={(e) => setNpDifficulty(e.target.value)}>
                    {DIFFICULTIES.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className={ds.label}>Estimated hours</label>
                <input
                  type="number"
                  className={ds.input}
                  aria-label="Estimated hours"
                  value={npHours}
                  onChange={(e) => setNpHours(e.target.value)}
                />
              </div>
              <div>
                <label className={ds.label}>Description</label>
                <textarea
                  className={ds.textarea}
                  rows={2}
                  aria-label="Description"
                  value={npDesc}
                  onChange={(e) => setNpDesc(e.target.value)}
                />
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setShowCreate(false)} className={ds.btnSecondary}>
                Cancel
              </button>
              <button onClick={createProject} className={ds.btnPrimary} disabled={!npName.trim() || busy}>
                Create
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Browse facets ───────────────────────────────────────────────────
function FacetPanel({
  facets,
  onPick,
  active,
}: {
  facets: DFacets;
  onPick: (d: string) => void;
  active: string;
}) {
  return (
    <div className={cn(ds.panel, 'space-y-2')}>
      <div className="flex items-center gap-1.5 text-xs font-medium text-[#1C1C1A]">
        <Filter className="h-3.5 w-3.5 text-orange-400" /> Browse by difficulty
      </div>
      <div className="flex flex-wrap gap-1.5">
        <button
          onClick={() => onPick('all')}
          className={cn(
            'rounded-full px-2 py-0.5 text-[10px]',
            active === 'all' ? 'bg-orange-500/30 text-orange-200' : 'bg-[#E6EFE6] text-[#4F5A54]',
          )}
        >
          all ({facets.total})
        </button>
        {Object.entries(facets.byDifficulty).map(([d, n]) => (
          <button
            key={d}
            onClick={() => onPick(d)}
            className={cn(
              'rounded-full px-2 py-0.5 text-[10px]',
              active === d ? 'bg-orange-500/30 text-orange-200' : 'bg-[#E6EFE6] text-[#4F5A54]',
            )}
          >
            {d} ({n})
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-1.5 pt-1 text-[10px] text-[#4F5A54]">
        <div>
          <div className="mb-0.5 uppercase tracking-wider">Cost bands</div>
          {Object.entries(facets.costBands).map(([k, v]) => (
            <div key={k} className="flex justify-between">
              <span>{k}</span>
              <span className="text-[#1C1C1A]">{v}</span>
            </div>
          ))}
        </div>
        <div>
          <div className="mb-0.5 uppercase tracking-wider">Time bands</div>
          {Object.entries(facets.timeBands).map(([k, v]) => (
            <div key={k} className="flex justify-between">
              <span>{k}</span>
              <span className="text-[#1C1C1A]">{v}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── Remix catalog ───────────────────────────────────────────────────
function RemixCatalog({
  catalog,
  busy,
  onFork,
}: {
  catalog: DCatalogEntry[];
  busy: boolean;
  onFork: (id: string) => void;
}) {
  if (catalog.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-[#A9C9BA] p-10 text-center text-sm text-[#4F5A54]">
        No published projects to remix yet. Publish one of your builds to share it.
      </div>
    );
  }
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {catalog.map((c) => (
        <div key={c.projectId} className={cn(ds.panel, 'space-y-2')}>
          <div className="flex items-start justify-between gap-2">
            <span className="text-sm font-medium text-white">{c.name}</span>
            {c.isMine && (
              <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[9px] text-cyan-300">yours</span>
            )}
          </div>
          <div className="flex flex-wrap gap-2 text-[10px] text-[#4F5A54]">
            <span className={diffColor[c.difficulty] || 'text-[#4F5A54]'}>{c.difficulty}</span>
            <span>· {c.category}</span>
            <span>· {c.stepCount} steps</span>
            <span>· {c.bomLineCount} materials</span>
          </div>
          <div className="flex items-center justify-between text-[10px] text-[#4F5A54]">
            <span>~{c.estimatedHours}h · ${c.materialsCost.toFixed(0)} materials</span>
          </div>
          <button
            onClick={() => onFork(c.projectId)}
            disabled={busy}
            className={cn(ds.btnSecondary, 'w-full justify-center text-xs')}
          >
            <GitFork className="h-3.5 w-3.5" /> Remix this build
          </button>
        </div>
      ))}
    </div>
  );
}

// ── Project detail (steps / bom / tools / cutlist) ──────────────────
function ProjectDetail({
  project,
  tab,
  setTab,
  busy,
  run,
  onChanged,
  onReload,
  onDelete,
}: {
  project: DProject;
  tab: WTab;
  setTab: (t: WTab) => void;
  busy: boolean;
  run: (a: string, i: Record<string, unknown>, after?: (r: any) => void) => Promise<any>;
  onChanged: (p: DProject | null) => void;
  onReload: () => void;
  onDelete: () => void;
}) {
  const togglePublish = async () => {
    await run(project.published ? 'project-unpublish' : 'project-publish', { projectId: project.id });
    onReload();
    onChanged(null);
  };

  return (
    <div className={cn(ds.panel, 'space-y-3')}>
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#A9C9BA] pb-2.5">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-base font-semibold text-white">{project.name}</h3>
            <span className={cn('rounded px-1.5 py-0.5 text-[9px]', statusColor[project.status] || statusColor.planning)}>
              {project.status.replace('_', ' ')}
            </span>
          </div>
          {project.forkedFrom && (
            <p className="mt-0.5 flex items-center gap-1 text-[10px] text-[#4F5A54]">
              <GitFork className="h-3 w-3" /> remixed from {project.forkedFrom.name}
            </p>
          )}
          <p className="mt-1 text-xs text-[#4F5A54]">{project.description || 'No description.'}</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={togglePublish} disabled={busy} className={cn(ds.btnSecondary, 'text-xs')}>
            <Globe className="h-3.5 w-3.5" /> {project.published ? 'Unpublish' : 'Publish'}
          </button>
          <StickyDeleteConfirm
            onConfirm={onDelete}
            disabled={busy}
            armLabel={<Trash2 className="h-4 w-4 text-red-400" />}
            armAriaLabel="Delete project"
            confirmAriaLabel="Confirm delete project"
            className={ds.btnGhost}
          />
        </div>
      </div>

      {/* progress summary */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
        <Stat label="Progress" value={`${project.progressPct}%`} />
        <Stat label="Steps" value={`${project.completeSteps}/${project.stepCount}`} />
        <Stat label="Materials" value={`$${project.materialsCost.toFixed(0)}`} />
        <Stat label="To buy" value={`$${project.toBuyCost.toFixed(0)}`} />
      </div>

      <nav className="flex gap-1.5 border-b border-[#A9C9BA] pb-2">
        {([
          { id: 'steps', label: 'Steps', icon: ListChecks },
          { id: 'bom', label: 'Materials', icon: Package },
          { id: 'tools', label: 'Tool Gate', icon: Wrench },
          { id: 'cutlist', label: 'Cut List', icon: Scissors },
          { id: 'insights', label: 'Insights', icon: Calculator },
        ] as { id: WTab; label: string; icon: typeof ListChecks }[]).map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              'flex items-center gap-1.5 rounded px-2.5 py-1 text-xs',
              tab === t.id ? 'bg-orange-500/20 text-orange-300' : 'text-[#4F5A54] hover:text-white',
            )}
          >
            <t.icon className="h-3.5 w-3.5" /> {t.label}
          </button>
        ))}
      </nav>

      {tab === 'steps' && <StepBuilder project={project} busy={busy} run={run} onChanged={onChanged} />}
      {tab === 'bom' && <BomEditor project={project} busy={busy} run={run} onChanged={onChanged} />}
      {tab === 'tools' && <ToolGate project={project} busy={busy} run={run} />}
      {tab === 'cutlist' && <CutListPanel key={project.id} project={project} busy={busy} run={run} />}
      {tab === 'insights' && <InsightsPanel project={project} busy={busy} run={run} />}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-[#A9C9BA] bg-[#FBF6EA] px-2 py-1.5">
      <div className="text-[9px] uppercase tracking-wider text-[#4F5A54]">{label}</div>
      <div className="font-mono text-sm text-orange-300">{value}</div>
    </div>
  );
}

// ── Step builder + progress ─────────────────────────────────────────
function StepBuilder({
  project,
  busy,
  run,
  onChanged,
}: {
  project: DProject;
  busy: boolean;
  run: (a: string, i: Record<string, unknown>, after?: (r: any) => void) => Promise<any>;
  onChanged: (p: DProject) => void;
}) {
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState('');
  const [minutes, setMinutes] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState({ title: '', text: '', estimatedMinutes: '' });

  const apply = (res: any) => {
    if (res?.project) onChanged(res.project);
  };

  const startEdit = (s: DStep) => {
    setEditingId(s.id);
    setEditDraft({ title: s.title, text: s.text, estimatedMinutes: String(s.estimatedMinutes || '') });
  };
  const saveEdit = async (stepId: string) => {
    await run(
      'step-update',
      {
        projectId: project.id,
        stepId,
        title: editDraft.title.trim(),
        text: editDraft.text.trim(),
        estimatedMinutes: editDraft.estimatedMinutes ? parseFloat(editDraft.estimatedMinutes) : 0,
      },
      apply,
    );
    setEditingId(null);
  };

  const addStep = async () => {
    if (!text.trim()) return;
    await run(
      'step-add',
      {
        projectId: project.id,
        title: title.trim(),
        text: text.trim(),
        photoUrl: photo.trim(),
        estimatedMinutes: minutes ? parseFloat(minutes) : 0,
      },
      apply,
    );
    setTitle('');
    setText('');
    setPhoto('');
    setMinutes('');
  };

  return (
    <div className="space-y-3">
      {project.steps.length === 0 && (
        <p className="text-xs text-[#4F5A54]">No steps yet. Build your illustrated guide below.</p>
      )}
      <ol className="space-y-2">
        {project.steps.map((s, i) => (
          <li key={s.id} className="rounded-lg border border-[#A9C9BA] bg-[#FBF6EA] p-2.5">
            <div className="flex items-start gap-2.5">
              <button
                onClick={() => run('step-progress', { projectId: project.id, stepId: s.id }, apply)}
                disabled={busy}
                aria-label={s.complete ? 'Mark incomplete' : 'Mark complete'}
                className="mt-0.5 shrink-0"
              >
                {s.complete ? (
                  <CheckCircle2 className="h-5 w-5 text-green-400" />
                ) : (
                  <Circle className="h-5 w-5 text-[#4F5A54]" />
                )}
              </button>
              <div className="min-w-0 flex-1">
                {editingId === s.id ? (
                  <div className="space-y-1.5">
                    <input
                      aria-label="Step title"
                      value={editDraft.title}
                      onChange={(e) => setEditDraft((d) => ({ ...d, title: e.target.value }))}
                      className="w-full rounded border border-orange-600/50 bg-[#FBF6EA] px-2 py-1 text-sm text-white focus:outline-none"
                      placeholder="Step title"
                    />
                    <textarea
                      aria-label="Step instructions"
                      value={editDraft.text}
                      onChange={(e) => setEditDraft((d) => ({ ...d, text: e.target.value }))}
                      rows={2}
                      className="w-full rounded border border-orange-600/50 bg-[#FBF6EA] px-2 py-1 text-xs text-white focus:outline-none"
                      placeholder="Step instructions"
                    />
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        aria-label="Estimated minutes"
                        value={editDraft.estimatedMinutes}
                        onChange={(e) => setEditDraft((d) => ({ ...d, estimatedMinutes: e.target.value }))}
                        className="w-24 rounded border border-[#A9C9BA] bg-[#FBF6EA] px-2 py-1 text-xs text-white focus:outline-none"
                        placeholder="Minutes"
                      />
                      <button
                        onClick={() => void saveEdit(s.id)}
                        disabled={busy || editDraft.title.trim().length === 0}
                        className="flex items-center gap-1 rounded bg-orange-600 px-2 py-1 text-[11px] text-white disabled:opacity-40"
                      >
                        <Save className="h-3 w-3" /> Save
                      </button>
                      <button
                        onClick={() => setEditingId(null)}
                        className="text-[11px] text-[#4F5A54] hover:text-[#1C1C1A]"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-orange-500/20 px-1.5 py-0.5 font-mono text-[10px] text-orange-300">
                        {s.order}
                      </span>
                      <span className={cn('text-sm', s.complete ? 'text-[#4F5A54] line-through' : 'text-white')}>
                        {s.title}
                      </span>
                      {s.estimatedMinutes > 0 && (
                        <span className="text-[10px] text-[#4F5A54]">~{s.estimatedMinutes} min</span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-[#4F5A54]">{s.text}</p>
                  </>
                )}
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {s.photoUrl && (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={s.photoUrl}
                      alt={`Step ${s.order} guide`}
                      className="h-20 w-28 rounded border border-[#A9C9BA] object-cover"
                    />
                  )}
                  {s.resultPhotoUrl && (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={s.resultPhotoUrl}
                      alt={`Step ${s.order} result`}
                      className="h-20 w-28 rounded border border-green-500/30 object-cover"
                    />
                  )}
                </div>
                <div className="mt-1.5 flex items-center gap-2">
                  <ResultPhotoInput
                    onSave={(url) =>
                      run('step-progress', { projectId: project.id, stepId: s.id, complete: s.complete, resultPhotoUrl: url }, apply)
                    }
                  />
                </div>
              </div>
              <div className="flex shrink-0 flex-col gap-1">
                <button
                  onClick={() => startEdit(s)}
                  disabled={busy || editingId === s.id}
                  aria-label="Edit step"
                  className={ds.btnGhost}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => run('step-reorder', { projectId: project.id, stepId: s.id, toIndex: i - 1 }, apply)}
                  disabled={busy || i === 0}
                  aria-label="Move step up"
                  className={ds.btnGhost}
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => run('step-reorder', { projectId: project.id, stepId: s.id, toIndex: i + 1 }, apply)}
                  disabled={busy || i === project.steps.length - 1}
                  aria-label="Move step down"
                  className={ds.btnGhost}
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
                <StickyDeleteConfirm
                  onConfirm={() => run('step-delete', { projectId: project.id, stepId: s.id }, apply)}
                  disabled={busy}
                  armLabel={<Trash2 className="h-3.5 w-3.5 text-red-400" />}
                  armAriaLabel="Delete step"
                  confirmAriaLabel="Confirm delete step"
                  className={ds.btnGhost}
                />
              </div>
            </div>
          </li>
        ))}
      </ol>

      <div className="rounded-lg border border-orange-500/20 bg-orange-500/5 p-3 space-y-2">
        <div className="flex items-center gap-1.5 text-xs font-medium text-orange-300">
          <Plus className="h-3.5 w-3.5" /> Add a step
        </div>
        <div className="grid grid-cols-2 gap-2">
          <input className={ds.input} placeholder="Step title" aria-label="New step title" value={title} onChange={(e) => setTitle(e.target.value)} />
          <input
            type="number"
            className={ds.input}
            placeholder="Est. minutes"
            aria-label="New step minutes"
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
          />
        </div>
        <textarea
          className={ds.textarea}
          rows={2}
          placeholder="What to do in this step…"
          aria-label="New step instructions"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <input
          className={ds.input}
          placeholder="Photo URL for this step (optional)"
          aria-label="Step photo URL"
          value={photo}
          onChange={(e) => setPhoto(e.target.value)}
        />
        <button onClick={addStep} className={ds.btnPrimary} disabled={!text.trim() || busy}>
          <Plus className="h-4 w-4" /> Add step
        </button>
      </div>
    </div>
  );
}

function ResultPhotoInput({ onSave }: { onSave: (url: string) => void }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="flex items-center gap-1 text-[10px] text-cyan-400 hover:text-cyan-300">
        <Camera className="h-3 w-3" /> Add result photo
      </button>
    );
  }
  return (
    <div className="flex items-center gap-1.5">
      <input
        className={cn(ds.input, 'h-7 py-0 text-[11px]')}
        placeholder="Result photo URL"
        aria-label="Result photo URL"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
      />
      <button
        onClick={() => {
          if (url.trim()) onSave(url.trim());
          setOpen(false);
          setUrl('');
        }}
        className="text-[10px] text-green-400"
      >
        save
      </button>
      <button onClick={() => setOpen(false)} className="text-[10px] text-[#4F5A54]">
        cancel
      </button>
    </div>
  );
}

// ── BOM editor with cost rollup ─────────────────────────────────────
function BomEditor({
  project,
  busy,
  run,
  onChanged,
}: {
  project: DProject;
  busy: boolean;
  run: (a: string, i: Record<string, unknown>, after?: (r: any) => void) => Promise<any>;
  onChanged: (p: DProject) => void;
}) {
  const [item, setItem] = useState('');
  const [qty, setQty] = useState('1');
  const [unit, setUnit] = useState('pcs');
  const [price, setPrice] = useState('');
  const [supplier, setSupplier] = useState('');
  const [rollup, setRollup] = useState<DRollup | null>(null);

  const refreshRollup = useCallback(async () => {
    const r = await run('bom-rollup', { projectId: project.id });
    if (r) setRollup(r as DRollup);
  }, [project.id, run]);

  useEffect(() => {
    refreshRollup();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, project.bomLineCount]);

  const apply = async (res: any) => {
    if (res?.project) onChanged(res.project);
    await refreshRollup();
  };

  const addLine = async () => {
    if (!item.trim()) return;
    const quantity = Number(qty);
    const unitPrice = price.trim() ? Number(price) : 0;
    if (!Number.isFinite(quantity) || quantity <= 0) return;
    if (!Number.isFinite(unitPrice) || unitPrice < 0) return;
    await run(
      'bom-add',
      {
        projectId: project.id,
        item: item.trim(),
        quantity,
        unit,
        unitPrice,
        supplier: supplier.trim(),
      },
      apply,
    );
    setItem('');
    setQty('1');
    setPrice('');
    setSupplier('');
  };

  return (
    <div className="space-y-3">
      {rollup && rollup.lineCount > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          <Stat label="Total cost" value={`$${rollup.totalCost.toFixed(2)}`} />
          <Stat label="Owned value" value={`$${rollup.ownedValue.toFixed(2)}`} />
          <Stat label="Still to buy" value={`$${rollup.toBuyCost.toFixed(2)}`} />
        </div>
      )}
      {rollup && Object.keys(rollup.bySupplier).length > 0 && (
        <div className="rounded-lg border border-[#A9C9BA] bg-[#FBF6EA] p-2.5">
          <div className="mb-1.5 text-[10px] uppercase tracking-wider text-[#4F5A54]">Shopping cost by supplier</div>
          <ChartKit
            kind="bar"
            height={140}
            xKey="supplier"
            showLegend={false}
            data={Object.entries(rollup.bySupplier).map(([supplier, cost]) => ({ supplier, cost }))}
            series={[{ key: 'cost', label: 'To buy ($)', color: '#fb923c' }]}
          />
        </div>
      )}

      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-[#A9C9BA] text-left text-[10px] uppercase tracking-wider text-[#4F5A54]">
            <th className="py-1.5">Material</th>
            <th>Qty</th>
            <th>Unit $</th>
            <th>Line $</th>
            <th>Have</th>
            <th>Shop</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {(rollup?.lines || []).map((l) => (
            <tr key={l.id} className="border-b border-[#A9C9BA]">
              <td className="py-1.5 text-white">
                {l.item}
                {l.supplier && <span className="ml-1 text-[10px] text-[#4F5A54]">· {l.supplier}</span>}
              </td>
              <td className="text-[#4F5A54]">
                {l.quantity} {l.unit}
              </td>
              <td className="text-[#4F5A54]">${l.unitPrice.toFixed(2)}</td>
              <td className="font-mono text-orange-300">${(l.lineTotal ?? l.quantity * l.unitPrice).toFixed(2)}</td>
              <td>
                <button
                  onClick={() => run('bom-update', { projectId: project.id, lineId: l.id, owned: !l.owned }, apply)}
                  disabled={busy}
                  aria-label="Toggle owned"
                >
                  {l.owned ? (
                    <CheckCircle2 className="h-4 w-4 text-green-400" />
                  ) : (
                    <Circle className="h-4 w-4 text-[#4F5A54]" />
                  )}
                </button>
              </td>
              <td>
                <div className="flex gap-1">
                  {l.links.slice(0, 3).map((lk) => (
                    <a
                      key={lk.retailer}
                      href={lk.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={`Search ${lk.retailer}`}
                      className="text-[#4F5A54] hover:text-orange-400"
                    >
                      <ShoppingCart className="h-3.5 w-3.5" />
                    </a>
                  ))}
                </div>
              </td>
              <td>
                <StickyDeleteConfirm
                  onConfirm={() => run('bom-delete', { projectId: project.id, lineId: l.id }, apply)}
                  disabled={busy}
                  armLabel={<Trash2 className="h-3.5 w-3.5 text-red-400" />}
                  armAriaLabel="Delete material"
                  confirmAriaLabel="Confirm delete material"
                  className={ds.btnGhost}
                />
              </td>
            </tr>
          ))}
          {(!rollup || rollup.lineCount === 0) && (
            <tr>
              <td colSpan={7} className="py-3 text-center text-[#4F5A54]">
                No materials yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {rollup && rollup.lineCount > 0 && (
        <p className="text-[11px] text-[#4F5A54]">{rollup.budgetTip}</p>
      )}

      <div className="rounded-lg border border-orange-500/20 bg-orange-500/5 p-3 space-y-2">
        <div className="flex items-center gap-1.5 text-xs font-medium text-orange-300">
          <Plus className="h-3.5 w-3.5" /> Add a material
        </div>
        <input className={ds.input} placeholder="Material name" aria-label="Material name" value={item} onChange={(e) => setItem(e.target.value)} />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
          <input type="number" className={ds.input} placeholder="Qty" aria-label="Material quantity" value={qty} onChange={(e) => setQty(e.target.value)} />
          <input className={ds.input} placeholder="Unit" aria-label="Material unit" value={unit} onChange={(e) => setUnit(e.target.value)} />
          <input
            type="number"
            className={ds.input}
            placeholder="Unit $"
            aria-label="Material unit price"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
          <input
            className={ds.input}
            placeholder="Supplier"
            aria-label="Material supplier"
            value={supplier}
            onChange={(e) => setSupplier(e.target.value)}
          />
        </div>
        {(!Number.isFinite(Number(qty)) || Number(qty) <= 0) && (
          <p role="alert" className="text-xs text-rose-300">Quantity has to be a number greater than 0.</p>
        )}
        {Number.isFinite(Number(qty)) && Number(qty) > 0 && price.trim() !== '' && (!Number.isFinite(Number(price)) || Number(price) < 0) && (
          <p role="alert" className="text-xs text-rose-300">Unit price has to be a number that is 0 or more.</p>
        )}
        <button onClick={addLine} className={ds.btnPrimary} disabled={!item.trim() || busy || !Number.isFinite(Number(qty)) || Number(qty) <= 0 || (price.trim() !== '' && (!Number.isFinite(Number(price)) || Number(price) < 0))}>
          <Plus className="h-4 w-4" /> Add to BOM
        </button>
      </div>
    </div>
  );
}

// ── Tool availability gate ──────────────────────────────────────────
function ToolGate({
  project,
  busy,
  run,
}: {
  project: DProject;
  busy: boolean;
  run: (a: string, i: Record<string, unknown>, after?: (r: any) => void) => Promise<any>;
}) {
  const [required, setRequired] = useState('');
  const [inventory, setInventory] = useState<{ name: string; condition: string }[]>([]);
  const [invName, setInvName] = useState('');
  const [invCond, setInvCond] = useState('Good');
  const [gate, setGate] = useState<DGate | null>(null);

  const addTool = () => {
    if (!invName.trim()) return;
    setInventory((prev) => [...prev, { name: invName.trim(), condition: invCond }]);
    setInvName('');
  };

  const checkGate = async () => {
    const tools = required
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    if (tools.length === 0) return;
    const r = await run('project-tool-gate', {
      projectId: project.id,
      requiredTools: tools,
      inventory,
      persist: true,
    });
    if (r) setGate(r as DGate);
  };

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-[#A9C9BA] bg-[#FBF6EA] p-3 space-y-2">
        <label className={ds.label}>Required tools for this project (comma-separated)</label>
        <input
          className={ds.input}
          placeholder="table saw, drill, sander…"
          aria-label="Required tools"
          value={required}
          onChange={(e) => setRequired(e.target.value)}
        />
      </div>

      <div className="rounded-lg border border-[#A9C9BA] bg-[#FBF6EA] p-3 space-y-2">
        <label className={ds.label}>Your tool inventory</label>
        <div className="flex gap-2">
          <input className={ds.input} placeholder="Tool name" aria-label="Tool name" value={invName} onChange={(e) => setInvName(e.target.value)} />
          <select className={cn(ds.select, 'w-36')} aria-label="Tool condition" value={invCond} onChange={(e) => setInvCond(e.target.value)}>
            {TOOL_CONDITIONS.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <button aria-label="Add" onClick={addTool} className={ds.btnSecondary}>
            <Plus className="h-4 w-4" />
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {inventory.map((t, i) => (
            <span
              key={`${t.name}-${i}`}
              className="flex items-center gap-1 rounded-full bg-[#E6EFE6] px-2 py-0.5 text-[10px] text-[#1C1C1A]"
            >
              {t.name} · {t.condition}
              <button onClick={() => setInventory((p) => p.filter((_, idx) => idx !== i))} aria-label="Remove tool">
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
          {inventory.length === 0 && <span className="text-[11px] text-[#4F5A54]">No tools added.</span>}
        </div>
      </div>

      <button onClick={checkGate} className={ds.btnPrimary} disabled={busy || !required.trim()}>
        <Wrench className="h-4 w-4" /> Check readiness
      </button>

      {gate && (
        <div
          className={cn(
            'rounded-lg border p-3',
            gate.readyToStart ? 'border-green-500/30 bg-green-500/5' : 'border-red-500/30 bg-red-500/5',
          )}
        >
          <div className={cn('text-sm font-medium', gate.readyToStart ? 'text-green-300' : 'text-red-300')}>
            {gate.verdict}
          </div>
          <ul className="mt-2 space-y-1">
            {gate.checks.map((c) => (
              <li key={c.tool} className="flex items-center gap-2 text-xs">
                {c.usable ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-green-400" />
                ) : (
                  <Circle className="h-3.5 w-3.5 text-red-400" />
                )}
                <span className="text-white">{c.tool}</span>
                <span className="text-[#4F5A54]">
                  {c.owned ? `owned · ${c.condition}` : 'missing'}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// ── Cut-list optimizer with board-layout diagram ────────────────────
function CutListPanel({
  project,
  busy,
  run,
}: {
  project: DProject;
  busy: boolean;
  run: (a: string, i: Record<string, unknown>, after?: (r: any) => void) => Promise<any>;
}) {
  // Hydrate from the project's saved cut list (FIX-diy-003) — the panel used
  // to keep stock + cuts in component state only, so the work vanished on
  // reload. Inputs persist via diy.cutlist-save; the estimate is recomputed
  // from the restored inputs on mount.
  const saved = project.cutList;
  const [stock, setStock] = useState(saved ? String(saved.stockLength) : '96');
  const [cuts, setCuts] = useState<{ label: string; length: string; quantity: string }[]>(
    (saved?.cuts || []).map((c) => ({ label: c.label, length: String(c.length), quantity: String(c.quantity) })),
  );
  const [cLabel, setCLabel] = useState('');
  const [cLen, setCLen] = useState('');
  const [cQty, setCQty] = useState('1');
  const [result, setResult] = useState<DCutList | null>(null);
  const hydratedRef = useRef(false);
  const autoRanRef = useRef(false);

  const addCut = () => {
    if (!cLen.trim()) return;
    setCuts((prev) => [
      ...prev,
      { label: cLabel.trim() || `Cut ${prev.length + 1}`, length: cLen.trim(), quantity: cQty || '1' },
    ]);
    setCLabel('');
    setCLen('');
    setCQty('1');
  };

  const optimize = async () => {
    if (cuts.length === 0) return;
    // cutList is a pure-compute macro that reads artifact.data; the /api/lens/run
    // route builds the virtual artifact's `data` from the input payload, so the
    // stockLength + cuts fields go at the top level of the input.
    const r = await run('cutList', {
      stockLength: parseFloat(stock) || 96,
      cuts: cuts.map((c) => ({
        label: c.label,
        length: parseFloat(c.length) || 0,
        quantity: parseInt(c.quantity) || 1,
      })),
    });
    if (r) setResult(r as DCutList);
  };

  // Persist the working inputs on the project (debounced), and re-run the
  // optimizer once on mount when a saved cut list was restored so the
  // estimate the user left is what they come back to.
  useEffect(() => {
    if (!hydratedRef.current) {
      hydratedRef.current = true;
      if (!autoRanRef.current && cuts.length > 0) {
        autoRanRef.current = true;
        void optimize();
      }
      return;
    }
    const t = setTimeout(() => {
      void run('cutlist-save', {
        projectId: project.id,
        stockLength: parseFloat(stock) || 96,
        cuts: cuts.map((c) => ({
          label: c.label,
          length: parseFloat(c.length) || 0,
          quantity: parseInt(c.quantity) || 1,
        })),
      });
    }, 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stock, cuts]);

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-[#A9C9BA] bg-[#FBF6EA] p-3 space-y-2">
        <label className={ds.label}>Stock board length (inches)</label>
        <input type="number" className={cn(ds.input, 'w-40')} aria-label="Stock board length (inches)" value={stock} onChange={(e) => setStock(e.target.value)} />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
          <input className={ds.input} placeholder="Label" aria-label="Cut label" value={cLabel} onChange={(e) => setCLabel(e.target.value)} />
          <input
            type="number"
            className={ds.input}
            placeholder="Length"
            aria-label="Cut length"
            value={cLen}
            onChange={(e) => setCLen(e.target.value)}
          />
          <input
            type="number"
            className={ds.input}
            placeholder="Qty"
            aria-label="Cut quantity"
            value={cQty}
            onChange={(e) => setCQty(e.target.value)}
          />
          <button onClick={addCut} className={ds.btnSecondary}>
            <Plus className="h-4 w-4" /> Add cut
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {cuts.map((c, i) => (
            <span
              key={`${c.label}-${i}`}
              className="flex items-center gap-1 rounded-full bg-[#E6EFE6] px-2 py-0.5 text-[10px] text-[#1C1C1A]"
            >
              {c.label}: {c.length}&quot; ×{c.quantity}
              <button onClick={() => setCuts((p) => p.filter((_, idx) => idx !== i))} aria-label="Remove cut">
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
        <button onClick={optimize} className={ds.btnPrimary} disabled={busy || cuts.length === 0}>
          <Scissors className="h-4 w-4" /> Optimize cut list
        </button>
      </div>

      {result && result.boards && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            <Stat label="Boards needed" value={`${result.boardsNeeded}`} />
            <Stat label="Efficiency" value={`${result.efficiency}%`} />
            <Stat label="Total waste" value={`${result.totalWaste}"`} />
          </div>
          {/* board-layout diagram: each board as a proportional strip */}
          <div className="space-y-2">
            {result.boards.map((b) => {
              const usedPct = Math.max(0, Math.min(100, b.utilization));
              return (
                <div key={b.board}>
                  <div className="mb-0.5 flex justify-between text-[10px] text-[#4F5A54]">
                    <span>Board {b.board}</span>
                    <span>{usedPct}% used · {b.remaining}&quot; left</span>
                  </div>
                  <div className="flex h-7 overflow-hidden rounded border border-[#A9C9BA] bg-[#FBF6EA]">
                    {b.cuts.map((c, ci) => {
                      // parse "Label: 40"" → numeric length for proportional width
                      const m = c.match(/:\s*([\d.]+)/);
                      const len = m ? parseFloat(m[1]) : 0;
                      const widthPct = (len / result.stockLength) * 100;
                      return (
                        <div
                          key={ci}
                          className="flex items-center justify-center border-r border-[#A9C9BA] bg-orange-500/40 text-[9px] text-orange-100"
                          style={{ width: `${widthPct}%` }}
                          title={c}
                        >
                          {widthPct > 8 ? c.split(':')[0] : ''}
                        </div>
                      );
                    })}
                    <div className="flex-1 bg-[#E6EFE6]" title={`${b.remaining}" offcut`} />
                  </div>
                </div>
              );
            })}
          </div>
          <p className="flex items-center gap-1 text-[11px] text-[#4F5A54]">
            <ExternalLink className="h-3 w-3" /> {result.wasteTip}
          </p>
        </div>
      )}
    </div>
  );
}

// ── Project insights — cost estimate, safety check, build-time estimate.
// Every input is mechanically derived from the project's own BOM/steps/
// difficulty (never hand-typed placeholder data): diy.estimateProject,
// diy.safetyCheck and diy.buildTimeEstimate are pure-compute macros that
// read `artifact.data`, so the real project state IS the artifact here.
function InsightsPanel({
  project,
  busy,
  run,
}: {
  project: DProject;
  busy: boolean;
  run: (a: string, i: Record<string, unknown>, after?: (r: any) => void) => Promise<any>;
}) {
  const [estimate, setEstimate] = useState<DEstimate | null>(null);
  const [safety, setSafety] = useState<DSafety | null>(null);
  const [buildTime, setBuildTime] = useState<DBuildTime | null>(null);

  const runEstimate = () => run('estimateProject', {
    name: project.name,
    category: project.category,
    difficulty: project.difficulty,
    estimatedHours: project.estimatedHours,
    materials: (project.bom || []).map((b) => ({ name: b.item, quantity: b.quantity, unit: b.unit, unitPrice: b.unitPrice })),
  }, (r) => setEstimate(r as DEstimate));

  const runSafety = () => run('safetyCheck', {
    category: project.category,
    difficulty: project.difficulty,
    materials: (project.bom || []).map((b) => b.item),
  }, (r) => setSafety(r as DSafety));

  const runBuildTime = () => run('buildTimeEstimate', {
    difficulty: project.difficulty,
    estimatedHours: project.estimatedHours,
    steps: (project.steps || []).map((s) => ({ name: s.title, estimatedMinutes: s.estimatedMinutes })),
  }, (r) => setBuildTime(r as DBuildTime));

  const riskTone: Record<string, string> = {
    low: 'text-green-400', moderate: 'text-orange-400', high: 'text-red-400',
  };

  return (
    <div className="space-y-4">
      {/* Cost estimate */}
      <div className="rounded-lg border border-[#A9C9BA] bg-[#FBF6EA] p-3 space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="flex items-center gap-1.5 text-xs font-semibold text-white">
            <Calculator className="h-3.5 w-3.5 text-orange-300" /> Full cost estimate
          </h4>
          <button onClick={runEstimate} disabled={busy} className={cn(ds.btnSecondary, 'text-[11px]')}>
            Compute from {(project.bom || []).length} BOM line{(project.bom || []).length === 1 ? '' : 's'}
          </button>
        </div>
        {estimate ? (
          <div className="space-y-1.5">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
              <Stat label="Total" value={`$${estimate.totalEstimate.toFixed(0)}`} />
              <Stat label="Materials" value={`$${estimate.breakdown.adjustedMaterials.toFixed(0)}`} />
              <Stat label="Labor" value={`$${estimate.breakdown.laborCost.toFixed(0)}`} />
              <Stat label="Contingency" value={`$${estimate.breakdown.contingency.toFixed(0)} (${estimate.breakdown.contingencyRate})`} />
            </div>
            <p className="text-[11px] text-[#4F5A54]">{estimate.budgetTip}</p>
          </div>
        ) : (
          <p className="text-[11px] text-[#4F5A54] italic">Rolls materials cost + labor ({project.estimatedHours}h) + waste + contingency into one number.</p>
        )}
      </div>

      {/* Safety check */}
      <div className="rounded-lg border border-[#A9C9BA] bg-[#FBF6EA] p-3 space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="flex items-center gap-1.5 text-xs font-semibold text-white">
            <ShieldAlert className="h-3.5 w-3.5 text-orange-300" /> Safety check
          </h4>
          <button onClick={runSafety} disabled={busy} className={cn(ds.btnSecondary, 'text-[11px]')}>
            Assess hazards
          </button>
        </div>
        {safety ? (
          <div className="space-y-1.5">
            <div className="flex items-center gap-3">
              <span className={cn('text-sm font-bold uppercase', riskTone[safety.riskLevel] || 'text-[#1C1C1A]')}>{safety.riskLevel} risk</span>
              <span className="text-[11px] text-[#4F5A54]">safety score {safety.safetyScore}/100</span>
              <span className={cn('text-[11px]', safety.clearToStart ? 'text-green-400' : 'text-red-400')}>
                {safety.clearToStart ? 'clear to start' : 'review before starting'}
              </span>
            </div>
            {safety.requiredPPE.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {safety.requiredPPE.map((p) => (
                  <span key={p} className="rounded-full bg-[#E6EFE6] px-2 py-0.5 text-[10px] text-[#1C1C1A]">{p}</span>
                ))}
              </div>
            )}
            {safety.hazards.length > 0 && (
              <ul className="list-inside list-disc text-[11px] text-[#4F5A54]">
                {safety.hazards.map((h, i) => <li key={i}>{h}</li>)}
              </ul>
            )}
          </div>
        ) : (
          <p className="text-[11px] text-[#4F5A54] italic">
            Derives PPE + hazards from this project&apos;s material list. Add tools in the Tool Gate tab first for tool-based hazards too.
          </p>
        )}
      </div>

      {/* Build-time estimate */}
      <div className="rounded-lg border border-[#A9C9BA] bg-[#FBF6EA] p-3 space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="flex items-center gap-1.5 text-xs font-semibold text-white">
            <Clock3 className="h-3.5 w-3.5 text-orange-300" /> Build-time estimate
          </h4>
          <button onClick={runBuildTime} disabled={busy} className={cn(ds.btnSecondary, 'text-[11px]')}>
            Compute from {(project.steps || []).length || project.stepCount} step{((project.steps || []).length || project.stepCount) === 1 ? '' : 's'}
          </button>
        </div>
        {buildTime ? (
          <div className="space-y-1.5">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              {/* FIX-diy-004: the headline rendered hours only, so a
                  sub-hour build read 'Total time 0h' while its own
                  payload carried the minutes. Under an hour the total
                  reads in minutes; a zero-rounded setup share of a
                  nonzero build reads '<1m', not '0m'. */}
              <Stat label="Total time" value={buildTime.grandTotalMinutes < 60 ? `${buildTime.grandTotalMinutes}m` : `${buildTime.grandTotalHours}h`} />
              <Stat label="Setup/cleanup" value={buildTime.setupCleanupMinutes === 0 && buildTime.grandTotalMinutes > 0 ? '<1m' : `${buildTime.setupCleanupMinutes}m`} />
              <Stat label="Weekends" value={`${buildTime.weekends}`} />
            </div>
            <p className="text-[11px] text-[#4F5A54]">{buildTime.tip}</p>
          </div>
        ) : (
          <p className="text-[11px] text-[#4F5A54] italic">Adjusts step time for &quot;{project.difficulty}&quot; experience and adds 15% setup/cleanup overhead.</p>
        )}
      </div>
    </div>
  );
}
