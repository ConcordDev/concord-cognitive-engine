'use client';

/**
 * CreativeWritingSection — Scrivener + Dabble + Plottr shape manuscript
 * studio. Owns the project roster + active project; panels hydrate via
 * lensRun().
 */

import { UnlessVisitor } from '@/components/auth/GuestWelcome';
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
import { WritingStart } from './WritingStart';
import './galley/galley.css';
import { galleyFontVars } from './galley/fonts';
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

/** Ask the studio to open a manuscript and land on one of its scenes (from search). */
export interface OpenSceneRequest { projectId: string; sceneId: string; nonce: number }

export function CreativeWritingSection({ openRequest }: { openRequest?: OpenSceneRequest | null } = {}) {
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
  // A search hit on a scene: open its manuscript's binder (the binder selects the scene).
  useEffect(() => {
    if (!openRequest) return;
    setActiveProject(openRequest.projectId);
    setTab('binder');
  }, [openRequest]);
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
    <div className={`gl-studio-wrap ${galleyFontVars}`}>
      <header className="flex items-center gap-2 pb-2">
        <PenTool className="w-4 h-4" style={{ color: 'var(--gl-green)' }} aria-hidden="true" />
        <h2 className="gl-heading" style={{ fontSize: '1.05rem' }}>Manuscript Studio</h2>
      </header>

      {error && <UnlessVisitor because={error}><div className="mb-2 text-xs gl-card" role="alert" style={{ color: 'var(--gl-bad)' }}>{error}</div></UnlessVisitor>}

      {loading ? (
        <div className="flex items-center justify-center py-6 "><Loader2 className="w-4 h-4 animate-spin" /></div>
      ) : (
        <>
          <div className="space-y-2 pb-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {projects.map((p) => (
                <span key={p.id} className={cn('relative flex items-center gap-1.5 text-[13px] pl-2.5 pr-1.5 py-1 rounded-md border',
                  activeProject === p.id ? 'border-[var(--gl-green)] bg-[var(--gl-green-wash)]' : 'border-[var(--gl-rule-2)]')}
                  style={{ color: 'var(--gl-ink)' }}>
                  <button type="button" onClick={() => setActiveProject(p.id)}>{p.title}</button>
                  <StickyDeleteConfirm
                    armed={armedId === p.id}
                    onArm={() => setArmedId(p.id)}
                    onCancel={() => setArmedId(null)}
                    onConfirm={() => { setArmedId(null); void delProject(p.id); }}
                    armLabel="×"
                    confirmLabel={`Delete “${p.title}”?`}
                    armAriaLabel={`Delete ${p.title}`}
                    className="gl-link"
                  />
                </span>
              ))}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <input placeholder="New manuscript title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })}
                className="gl-input" />
              <input placeholder="Genre" value={form.genre} onChange={(e) => setForm({ ...form, genre: e.target.value })}
                className="gl-input" />
              <input placeholder="Word target" inputMode="numeric" value={form.targetWords}
                onChange={(e) => setForm({ ...form, targetWords: e.target.value })}
                className="gl-input" />
              <button type="button" onClick={addProject}
                className="gl-btn gl-btn-primary flex items-center justify-center gap-1">
                <Plus className="w-3.5 h-3.5" /> Manuscript
              </button>
            </div>
          </div>

          {!activeProject ? (
            <WritingStart onManuscriptCreated={async (id) => { await refreshProjects(); setActiveProject(id); setTab('binder'); }} />
          ) : (
            <>
              {editingSettings ? (
                <div className="gl-card space-y-2 mb-3">
                  <p className="gl-mono uppercase">Manuscript settings</p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    <input placeholder="Title" value={settingsForm.title}
                      onChange={(e) => setSettingsForm({ ...settingsForm, title: e.target.value })}
                      className="gl-input" />
                    <input placeholder="Genre" value={settingsForm.genre}
                      onChange={(e) => setSettingsForm({ ...settingsForm, genre: e.target.value })}
                      className="gl-input" />
                    <input placeholder="Word target" inputMode="numeric" value={settingsForm.targetWords}
                      onChange={(e) => setSettingsForm({ ...settingsForm, targetWords: e.target.value })}
                      className="gl-input" />
                  </div>
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={saveSettings}
                      className="gl-btn gl-btn-primary flex items-center gap-1">
                      <Check className="w-3.5 h-3.5" /> Save
                    </button>
                    <button type="button" onClick={() => setEditingSettings(false)}
                      className="gl-btn flex items-center gap-1">
                      <X className="w-3.5 h-3.5" /> Cancel
                    </button>
                  </div>
                </div>
              ) : dash && (
                <div className="space-y-2 pb-3">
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
                      className="gl-link shrink-0" title="Edit manuscript settings">
                      <Settings2 className="w-4 h-4" />
                    </button>
                  </div>
                  {/* NaNoWriMo-style manuscript goal bar — the one number every
                      manuscript-tracking reference app leads with. Animates to
                      the real wordCount/targetWords ratio on every dash refresh
                      (project switch, scene save, session log). */}
                  {dash.targetWords > 0 && (
                    <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--gl-rule)' }} title={`${Math.min(100, Math.round((dash.wordCount / dash.targetWords) * 100))}% of target`}>
                      <motion.div
                        className="h-full rounded-full" style={{ background: 'var(--gl-green)' }}
                        initial={{ width: 0 }}
                        animate={{ width: `${Math.min(100, Math.round((dash.wordCount / dash.targetWords) * 100))}%` }}
                        transition={{ duration: 0.6, ease: 'easeOut' }}
                      />
                    </div>
                  )}
                </div>
              )}
              <div role="tablist" aria-label="Manuscript studio" className="flex gap-1 pt-2 overflow-x-auto" style={{ borderBottom: '1px solid var(--gl-rule)' }}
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
                      className={cn('gl-tab flex items-center gap-1.5 whitespace-nowrap')}>
                      <Icon className="w-3.5 h-3.5" /> {t.label}
                    </button>
                  );
                })}
              </div>
              <div className="pt-4" role="tabpanel" id="cw-tabpanel" aria-labelledby={`cw-tab-${tab}`}>
                {tab === 'binder' && <CwBinderPanel projectId={activeProject} onChange={refreshDash}
                  openSceneId={openRequest && openRequest.projectId === activeProject ? openRequest.sceneId : undefined} />}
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
      <p className="gl-mono" style={{ fontSize: 15, color: 'var(--gl-ink)' }}>{value}</p>
      <p className="gl-mono uppercase tracking-wide" style={{ fontSize: 10 }}>{label}</p>
    </div>
  );
}
