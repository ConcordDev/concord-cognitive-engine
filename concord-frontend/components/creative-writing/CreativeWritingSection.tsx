'use client';

/**
 * CreativeWritingSection — Scrivener + Dabble + Plottr shape manuscript
 * studio. Owns the project roster + active project; panels hydrate via
 * lensRun().
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  PenTool, Plus, BookText, LayoutGrid, Users, GitBranch, TrendingUp, Loader2,
  Globe, FileDown, Target, BarChart3, GitCompare, Settings2, Check, X,
} from 'lucide-react';
import { motion } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { cn } from '@/lib/utils';
import { CwBinderPanel } from './CwBinderPanel';
import { CwCorkboardPanel } from './CwCorkboardPanel';
import { CwCharactersPanel } from './CwCharactersPanel';
import { CwThreadsPanel } from './CwThreadsPanel';
import { CwProgressPanel } from './CwProgressPanel';
import { CwResearchPanel } from './CwResearchPanel';
import { CwBiblePanel } from './CwBiblePanel';
import { CwCompilePanel } from './CwCompilePanel';
import { CwTargetsPanel } from './CwTargetsPanel';
import { CwStatsPanel } from './CwStatsPanel';
import { CwSnapshotDiffPanel } from './CwSnapshotDiffPanel';

interface Project { id: string; title: string; genre: string; targetWords: number; wordCount?: number }
interface Dash {
  title: string; wordCount: number; targetWords: number; chapters: number;
  scenes: number; characters: number; threads: number;
  byStatus: Record<string, number>;
}
type TabId = 'binder' | 'corkboard' | 'characters' | 'plot' | 'research'
  | 'bible' | 'progress' | 'targets' | 'stats' | 'revisions' | 'compile';
const TABS: { id: TabId; label: string; icon: typeof BookText }[] = [
  { id: 'binder', label: 'Binder', icon: BookText },
  { id: 'corkboard', label: 'Corkboard', icon: LayoutGrid },
  { id: 'characters', label: 'Characters', icon: Users },
  { id: 'plot', label: 'Plot', icon: GitBranch },
  { id: 'research', label: 'Research', icon: BookText },
  { id: 'bible', label: 'Setting Bible', icon: Globe },
  { id: 'progress', label: 'Progress', icon: TrendingUp },
  { id: 'targets', label: 'Targets', icon: Target },
  { id: 'stats', label: 'Statistics', icon: BarChart3 },
  { id: 'revisions', label: 'Revisions', icon: GitCompare },
  { id: 'compile', label: 'Compile', icon: FileDown },
];

export function CreativeWritingSection() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProject, setActiveProject] = useState<string>('');
  const [dash, setDash] = useState<Dash | null>(null);
  const [tab, setTab] = useState<TabId>('binder');
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [armedId, setArmedId] = useState<string | null>(null);
  const [form, setForm] = useState({ title: '', genre: 'fiction', targetWords: '' });
  const [editingSettings, setEditingSettings] = useState(false);
  const [settingsForm, setSettingsForm] = useState({ title: '', genre: '', targetWords: '' });

  const refreshProjects = useCallback(async () => {
    const r = await lensRun('creative-writing', 'project-list', {});
    if (r.data?.ok === false) {
      setError(r.data?.error || 'Could not load manuscripts.');
      setLoading(false);
      return;
    }
    setError(null);
    const list: Project[] = r.data?.result?.projects || [];
    setProjects(list);
    setActiveProject((prev) => (list.some((p) => p.id === prev) ? prev : list[0]?.id || ''));
    setLoading(false);
  }, []);

  const refreshDash = useCallback(async () => {
    if (!activeProject) { setDash(null); return; }
    const r = await lensRun('creative-writing', 'project-dashboard', { projectId: activeProject });
    setDash((r.data?.result as Dash | null) || null);
  }, [activeProject]);

  useEffect(() => { void refreshProjects(); }, [refreshProjects]);
  useEffect(() => { void refreshDash(); }, [refreshDash]);

  const addProject = async () => {
    if (!form.title.trim()) { setError('Project title is required.'); return; }
    const r = await lensRun('creative-writing', 'project-create', {
      title: form.title.trim(), genre: form.genre.trim() || 'fiction',
      targetWords: Number(form.targetWords) || 0,
    });
    if (r.data?.ok === false) { setError(r.data?.error || 'Failed'); return; }
    setForm({ title: '', genre: 'fiction', targetWords: '' });
    setError(null);
    await refreshProjects();
    // Land in the new manuscript with the binder open — no extra click.
    const newId = (r.data?.result?.project as { id?: string } | undefined)?.id;
    if (newId) { setActiveProject(newId); setTab('binder'); }
  };

  const delProject = async (id: string) => {
    await lensRun('creative-writing', 'project-delete', { id });
    await refreshProjects();
  };

  const activeProjectMeta = projects.find((p) => p.id === activeProject) || null;

  const openSettings = () => {
    if (!activeProjectMeta) return;
    setSettingsForm({
      title: activeProjectMeta.title,
      genre: activeProjectMeta.genre || 'fiction',
      targetWords: activeProjectMeta.targetWords ? String(activeProjectMeta.targetWords) : '',
    });
    setEditingSettings(true);
  };
  const saveSettings = async () => {
    if (!activeProject || !settingsForm.title.trim()) { setError('Manuscript title is required.'); return; }
    const r = await lensRun('creative-writing', 'project-update', {
      id: activeProject, title: settingsForm.title.trim(), genre: settingsForm.genre.trim() || 'fiction',
      targetWords: Number(settingsForm.targetWords) || 0,
    });
    if (r.data?.ok === false) { setError(r.data?.error || 'Failed'); return; }
    setError(null);
    setEditingSettings(false);
    await refreshProjects();
    await refreshDash();
  };

  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-950/60 overflow-hidden">
      <header className="flex items-center gap-2 px-4 py-3 border-b border-zinc-800 bg-gradient-to-r from-amber-600/15 to-transparent">
        <PenTool className="w-5 h-5 text-amber-400" />
        <h2 className="text-sm font-bold text-zinc-100">Manuscript Studio</h2>
      </header>

      {error && <div className="mx-4 mt-3 text-xs text-rose-400 bg-rose-950/40 border border-rose-900/50 rounded-lg px-3 py-2">{error}</div>}

      {loading ? (
        <div className="flex items-center justify-center py-6 text-zinc-400"><Loader2 className="w-4 h-4 animate-spin" /></div>
      ) : (
        <>
          <div className="px-4 py-3 border-b border-zinc-800 space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {projects.map((p) => (
                <span key={p.id} className={cn('relative flex items-center gap-1.5 text-[11px] pl-2.5 pr-1.5 py-1 rounded-lg',
                  activeProject === p.id ? 'text-white' : 'text-zinc-300')}>
                  {activeProject === p.id && (
                    <motion.span layoutId="cw-project-pill" className="absolute inset-0 bg-amber-600 rounded-lg -z-10" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />
                  )}
                  {activeProject !== p.id && <span className="absolute inset-0 bg-zinc-800 rounded-lg -z-10" aria-hidden="true" />}
                  <button type="button" onClick={() => setActiveProject(p.id)}>{p.title}</button>
                  <StickyDeleteConfirm
                    armed={armedId === p.id}
                    onArm={() => setArmedId(p.id)}
                    onCancel={() => setArmedId(null)}
                    onConfirm={() => { setArmedId(null); void delProject(p.id); }}
                    armLabel="×"
                    confirmLabel={`Delete “${p.title}”?`}
                    armAriaLabel={`Delete ${p.title}`}
                    className="text-zinc-300/70 hover:text-rose-200"
                  />
                </span>
              ))}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <input placeholder="New manuscript title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })}
                className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
              <input placeholder="Genre" value={form.genre} onChange={(e) => setForm({ ...form, genre: e.target.value })}
                className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
              <input placeholder="Word target" inputMode="numeric" value={form.targetWords}
                onChange={(e) => setForm({ ...form, targetWords: e.target.value })}
                className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
              <button type="button" onClick={addProject}
                className="flex items-center justify-center gap-1 bg-amber-700 hover:bg-amber-500 text-white text-xs font-medium rounded-lg">
                <Plus className="w-3.5 h-3.5" /> Manuscript
              </button>
            </div>
          </div>

          {!activeProject ? (
            <p className="text-[12px] text-zinc-400 px-4 py-8 text-center">No manuscripts yet — name one above and press &ldquo;Manuscript&rdquo; to start. The binder, corkboard, characters, targets and compile open right after.</p>
          ) : (
            <>
              {editingSettings ? (
                <div className="px-4 py-3 border-b border-zinc-800 space-y-2 bg-zinc-900/40">
                  <p className="text-[10px] font-semibold text-zinc-400 uppercase">Manuscript settings</p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    <input placeholder="Title" value={settingsForm.title}
                      onChange={(e) => setSettingsForm({ ...settingsForm, title: e.target.value })}
                      className="bg-zinc-950 border border-amber-600/50 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
                    <input placeholder="Genre" value={settingsForm.genre}
                      onChange={(e) => setSettingsForm({ ...settingsForm, genre: e.target.value })}
                      className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
                    <input placeholder="Word target" inputMode="numeric" value={settingsForm.targetWords}
                      onChange={(e) => setSettingsForm({ ...settingsForm, targetWords: e.target.value })}
                      className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
                  </div>
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={saveSettings}
                      className="flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-amber-700 hover:bg-amber-500 text-white rounded-lg">
                      <Check className="w-3.5 h-3.5" /> Save
                    </button>
                    <button type="button" onClick={() => setEditingSettings(false)}
                      className="flex items-center gap-1 px-3 py-1.5 text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded-lg">
                      <X className="w-3.5 h-3.5" /> Cancel
                    </button>
                  </div>
                </div>
              ) : dash && (
                <div className="px-4 py-3 border-b border-zinc-800 space-y-2">
                  <div className="flex items-center gap-2">
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 flex-1">
                      <Stat label="Words" value={dash.wordCount.toLocaleString()} />
                      <Stat label="Target" value={dash.targetWords ? dash.targetWords.toLocaleString() : '—'} />
                      <Stat label="Chapters" value={dash.chapters} />
                      <Stat label="Scenes" value={dash.scenes} />
                      <Stat label="Characters" value={dash.characters} />
                      <Stat label="Threads" value={dash.threads} />
                    </div>
                    <button aria-label="Manuscript settings" type="button" onClick={openSettings}
                      className="text-lattice-muted hover:text-amber-300 shrink-0" title="Edit manuscript settings">
                      <Settings2 className="w-4 h-4" />
                    </button>
                  </div>
                  {/* NaNoWriMo-style manuscript goal bar — the one number every
                      manuscript-tracking reference app leads with. Animates to
                      the real wordCount/targetWords ratio on every dash refresh
                      (project switch, scene save, session log). */}
                  {dash.targetWords > 0 && (
                    <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden" title={`${Math.min(100, Math.round((dash.wordCount / dash.targetWords) * 100))}% of target`}>
                      <motion.div
                        className="h-full bg-amber-500 rounded-full"
                        initial={{ width: 0 }}
                        animate={{ width: `${Math.min(100, Math.round((dash.wordCount / dash.targetWords) * 100))}%` }}
                        transition={{ duration: 0.6, ease: 'easeOut' }}
                      />
                    </div>
                  )}
                </div>
              )}
              <div role="tablist" aria-label="Manuscript studio" className="flex gap-1 px-2 pt-2 border-b border-zinc-800 overflow-x-auto"
                onKeyDown={(e) => {
                  const i = TABS.findIndex((t) => t.id === tab);
                  let n = i;
                  if (e.key === 'ArrowRight') n = (i + 1) % TABS.length;
                  else if (e.key === 'ArrowLeft') n = (i - 1 + TABS.length) % TABS.length;
                  else if (e.key === 'Home') n = 0;
                  else if (e.key === 'End') n = TABS.length - 1;
                  else return;
                  e.preventDefault();
                  setTab(TABS[n].id);
                  tabRefs.current[TABS[n].id]?.focus();
                }}>
                {TABS.map((t) => {
                  const Icon = t.icon;
                  const active = tab === t.id;
                  return (
                    <button key={t.id} type="button" role="tab" id={`cw-tab-${t.id}`} aria-selected={active}
                      aria-controls="cw-tabpanel" tabIndex={active ? 0 : -1}
                      ref={(el) => { tabRefs.current[t.id] = el; }}
                      onClick={() => setTab(t.id)}
                      className={cn('relative flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-t-lg whitespace-nowrap focus:outline-none focus:ring-2 focus:ring-amber-500',
                        active ? 'text-amber-300 border-x border-t border-zinc-800' : 'text-zinc-400 hover:text-zinc-200')}>
                      {active && (
                        <motion.span layoutId="cw-tab-fill" className="absolute inset-0 bg-zinc-900 rounded-t-lg -z-10" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />
                      )}
                      <Icon className="w-3.5 h-3.5" /> {t.label}
                    </button>
                  );
                })}
              </div>
              <div className="p-4" role="tabpanel" id="cw-tabpanel" aria-labelledby={`cw-tab-${tab}`}>
                {tab === 'binder' && <CwBinderPanel projectId={activeProject} onChange={refreshDash} />}
                {tab === 'corkboard' && <CwCorkboardPanel projectId={activeProject} />}
                {tab === 'characters' && <CwCharactersPanel projectId={activeProject} onChange={refreshDash} />}
                {tab === 'plot' && <CwThreadsPanel projectId={activeProject} onChange={refreshDash} />}
                {tab === 'research' && <CwResearchPanel projectId={activeProject} />}
                {tab === 'bible' && <CwBiblePanel projectId={activeProject} />}
                {tab === 'progress' && <CwProgressPanel projectId={activeProject} />}
                {tab === 'targets' && <CwTargetsPanel projectId={activeProject} />}
                {tab === 'stats' && <CwStatsPanel projectId={activeProject} />}
                {tab === 'revisions' && <CwSnapshotDiffPanel projectId={activeProject} />}
                {tab === 'compile' && <CwCompilePanel projectId={activeProject} />}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="text-center">
      <p className="text-base font-bold text-zinc-100">{value}</p>
      <p className="text-[10px] text-zinc-400 uppercase tracking-wide">{label}</p>
    </div>
  );
}
