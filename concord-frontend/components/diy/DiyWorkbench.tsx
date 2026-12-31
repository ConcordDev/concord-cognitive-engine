'use client';

/**
 * DIY — The Workbench Drawer (approved look 2026-12-22 12:33 ET),
 * the Workshop room inside Home. Beech drawer trays, cream enamel,
 * sage, workshop-orange sole primary. Progress ticks only on
 * server-confirmed step completion (2 of 6 = 33%, never current-step
 * math); materials have/need follow the owned flag with source tags;
 * safety warnings attach to the step they apply to; measurements are
 * user-stated with units; prices operator-entered in an operator-
 * chosen currency or none. Trades escape hatch and Calendar session
 * are server-confirmed + deduped or plainly record-only; ConKay /
 * Marketplace / Photos are link-only and labelled. Old library /
 * workshop / showcase panels remain unmounted (do-not-rewire),
 * their records preserved.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import './diyworkbench.css';

type Room = 'projects' | 'steps' | 'materials' | 'safety' | 'done';
const ROOMS: { id: Room; label: string }[] = [
  { id: 'projects', label: 'Projects' }, { id: 'steps', label: 'Steps' },
  { id: 'materials', label: 'Materials' }, { id: 'safety', label: 'Safety' },
  { id: 'done', label: 'Done' },
];
const ORANGE = 'var(--dw-orange)';
const SAGE = 'var(--dw-sage)';

const tray: React.CSSProperties = {
  background: 'linear-gradient(180deg,var(--dw-card),var(--dw-paper))',
  border: '3px solid var(--dw-tray-edge)',
  borderRadius: 14,
  boxShadow: 'inset 0 0 0 2px var(--dw-tray-inset), 0 3px 10px var(--dw-shadow-2)',
};
const panel = 'rounded-xl border border-[color:var(--dw-line)] bg-[color:var(--dw-card)] shadow-[0_2px_8px_var(--dw-shadow)]';
const inputCls = 'w-full rounded border border-[color:var(--dw-line-2)] bg-[color:var(--dw-field)] px-2.5 py-2 text-sm text-[color:var(--dw-ink)] placeholder:text-[color:var(--dw-mute)] focus:outline-none focus:ring-2 focus:ring-[color:color-mix(in_srgb,var(--dw-orange)_30%,transparent)]';
const labelCls = 'block text-[11px] font-bold uppercase tracking-[0.13em] text-[color:var(--dw-ink-3)]';
const btnMain = 'min-h-[40px] rounded-lg px-4 py-2 text-sm font-bold text-[color:var(--dw-on-orange)] disabled:opacity-50';
const btnQuiet = 'min-h-[40px] rounded-lg border border-[color:var(--dw-ink-3)] bg-[color:var(--dw-card)] px-3 py-1.5 text-sm font-medium text-[color:var(--dw-ink)] hover:bg-[color:var(--dw-paper)] disabled:opacity-50';
const btnLink = 'text-xs font-medium text-[color:var(--dw-ink-3)] underline-offset-2 hover:underline disabled:opacity-50';
const chip = 'rounded-full border border-[color:var(--dw-sage-line)] bg-[color:var(--dw-sage-soft)] px-2 py-0.5 text-[11px] font-bold text-[color:var(--dw-sage-deep)]';
const needChip = 'rounded-full border border-[color:var(--dw-line-soft)] bg-[color:var(--dw-warn-bg)] px-2 py-0.5 text-[11px] font-bold text-[color:var(--dw-warn-ink)]';

function drawerWords(message: string): string {
  // Refusals render in words inline — never a raw error code toast.
  if (/STATE unavailable/i.test(message)) return 'The drawer could not reach its records just now — nothing was changed. Try again in a moment.';
  if (/project not found/i.test(message)) return 'That project is no longer in your drawer — nothing was changed.';
  if (/step not found/i.test(message)) return 'That step is no longer on this project — nothing was changed.';
  return message;
}

async function runRaw(action: string, input: Record<string, unknown> = {}) {
  const r: any = await lensRun({ domain: 'diy', action, input, inlineError: true });
  const macro = r?.data?.result ?? r?.data ?? r;
  if (r?.data?.ok === false) throw new Error(drawerWords(r.data.error || `${action} failed`));
  if (macro?.ok === false) throw new Error(drawerWords(macro.error || `${action} failed`));
  return { data: macro?.result ?? macro, note: macro?.note as string | undefined };
}

export function DiyWorkbench() {
  const [room, setRoom] = useState<Room>('projects');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [board, setBoard] = useState<any>(null);
  const [selectedId, setSelectedId] = useState('');
  const [search, setSearch] = useState('');
  const [projectForm, setProjectForm] = useState({ name: '', category: 'Home', difficulty: 'beginner', estimatedHours: '', description: '' });
  const [stepForm, setStepForm] = useState({ title: '', text: '', estimatedMinutes: '', tools: '', safetyNote: '' });
  const [editStep, setEditStep] = useState<any>(null);
  const [bomForm, setBomForm] = useState({ item: '', quantity: '1', unit: 'pcs', unitPrice: '', supplier: '', owned: false });
  const [measureForm, setMeasureForm] = useState({ label: '', value: '', unit: 'cm', source: '' });
  const [settingsForm, setSettingsForm] = useState({ currency: '', ownedTools: '' });
  const [estimate, setEstimate] = useState<any>(null);
  const [labour, setLabour] = useState({ hours: '', rate: '' });
  const [safety, setSafety] = useState<any>(null);
  const [toolGate, setToolGate] = useState<any>(null);
  const [buildTime, setBuildTime] = useState<any>(null);
  const [cutForm, setCutForm] = useState({ stockLength: '', label: '', length: '', quantity: '1' });
  const [cuts, setCuts] = useState<any[]>([]);
  const [cutResult, setCutResult] = useState<any>(null);
  const [calendarDate, setCalendarDate] = useState('');
  const [tradesName, setTradesName] = useState('Me (DIY handoff)');
  const [confirmDelete, setConfirmDelete] = useState('');
  const [timerSec, setTimerSec] = useState(0);
  const [timerOn, setTimerOn] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);

  const projects: any[] = board?.projects || [];
  const settings = board?.settings || { currency: '', ownedTools: [] };
  const project = projects.find((p) => p.id === selectedId) || projects[0] || null;
  const money = useCallback((n: number) => settings.currency ? `${settings.currency} ${Number(n).toFixed(2)}` : Number(n).toFixed(2), [settings.currency]);

  const load = useCallback(async () => {
    const { data } = await runRaw('drawer-board');
    setBoard(data);
    setSettingsForm({ currency: data.settings?.currency || '', ownedTools: (data.settings?.ownedTools || []).join(', ') });
    setSelectedId((prev) => (data.projects?.some((p: any) => p.id === prev) ? prev : data.projects?.[0]?.id || ''));
    return data;
  }, []);

  useEffect(() => {
    load().catch((e) => setError(String(e.message || e))).finally(() => setLoading(false));
  }, [load]);

  useEffect(() => {
    if (!timerOn) return;
    const t = setInterval(() => setTimerSec((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [timerOn]);

  useEffect(() => {
    setEstimate(null); setSafety(null); setToolGate(null); setBuildTime(null); setCutResult(null);
    setCuts(project?.cutList?.cuts || []);
    setCutForm((f) => ({ ...f, stockLength: project?.cutList?.stockLength ? String(project.cutList.stockLength) : '' }));
    setTimerSec(0); setTimerOn(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id]);

  const act = useCallback(async (fn: () => Promise<{ data: any; note?: string }>, reload = true) => {
    setBusy(true); setError('');
    try {
      const r = await fn();
      if (reload) await load();
      if (r.note) setNotice(r.note);
      return r;
    } catch (e: any) {
      setError(String(e.message || e));
      return null;
    } finally { setBusy(false); }
  }, [load]);

  const currentStep = project?.steps?.find((s: any) => !s.complete) || null;
  const stepTools = useMemo(() => [...new Set((project?.steps || []).flatMap((s: any) => s.tools || []))], [project]);

  if (loading) return <div role="status" className="p-6 text-sm">Opening the drawer…</div>;

  const agg = board?.aggregate || {};
  const visibleProjects = projects.filter((p) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return p.name.toLowerCase().includes(q)
      || (p.steps || []).some((s: any) => s.title.toLowerCase().includes(q) || (s.tools || []).join(' ').toLowerCase().includes(q))
      || (p.bom || []).some((b: any) => b.item.toLowerCase().includes(q));
  });

  const projectTray = (p: any) => (
    <article key={p.id} style={tray} className={`p-3 ${project?.id === p.id ? 'outline outline-2 outline-[color:var(--dw-sage)]' : ''}`}>
      <button type="button" className="w-full text-left" onClick={() => { setSelectedId(p.id); setRoom('steps'); }}
        aria-label={`Open ${p.name} steps`}>
        <span className="flex items-start gap-2">
          <span className="mt-1 inline-block h-10 w-2 rounded bg-[color:var(--dw-wood)]" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-lg font-extrabold text-[color:var(--dw-ink)]">{p.name}</span>
            <span className="mt-1 block h-2 overflow-hidden rounded-full bg-[color:var(--dw-hover)]">
              <span className="block h-full rounded-full" style={{ width: `${p.progressPct}%`, backgroundColor: SAGE }} />
            </span>
            <span className="mt-1 flex flex-wrap gap-x-3 text-xs text-[color:var(--dw-ink-2)]">
              <span>{p.completeSteps} of {p.stepCount} steps done · {p.progressPct}%</span>
              <span>{p.estimatedHours ? `~${p.estimatedHours} hrs (your estimate)` : 'no time estimate stated'}</span>
              <span className="capitalize">{p.difficulty}</span>
              <span>{p.status.replace('_', ' ')}</span>
            </span>
            <span className="mt-1 block text-xs text-[color:var(--dw-ink-3)]">
              Materials: {p.bomOwnedCount} have · {p.bomLineCount - p.bomOwnedCount} need
              {p.bomLineCount > 0 ? ` · to-buy ${money(p.toBuyCost)} at entered prices` : ''}
              {p.tradesJob ? ` · in Trades as ${p.tradesJob.jobNumber}` : ''}
            </span>
          </span>
          <span aria-hidden="true" className="text-[color:var(--dw-ink-3)]">›</span>
        </span>
      </button>
    </article>
  );

  const noProject = (
    <p className={`${panel} p-4 text-sm text-[color:var(--dw-ink-2)]`}>
      No project in the drawer yet. Start one in Projects — steps, materials and safety attach to it.
    </p>
  );

  return (
    <div className="dw-root text-[color:var(--dw-ink)]">
      <header className="mb-3">
        <h2 className="text-2xl font-extrabold">DIY — Make &amp; Mend Workshop</h2>
        <p className="mt-1 max-w-3xl text-sm text-[color:var(--dw-ink-2)]">
          Plan a real project tray by tray: tick steps as you finish them, track materials
          have vs need, keep safety notes on the step they apply to, and hand a too-big job
          to Trades. Progress moves only on confirmed ticks.
        </p>
      </header>
      <nav aria-label="DIY rooms" className="flex flex-wrap gap-1.5 border-b border-[color:var(--dw-line)]">
        {ROOMS.map((r) => (
          <button key={r.id} type="button" onClick={() => setRoom(r.id)}
            aria-current={room === r.id ? 'page' : undefined}
            className={`relative min-h-11 rounded-t-lg px-3 py-2 text-base transition-colors ${room === r.id ? 'font-bold' : 'text-[color:var(--dw-ink-3)] hover:text-[color:var(--dw-ink)]'}`}>
            {/* A strip of sage tape slides to the chosen drawer. */}
            {room === r.id && (
              <motion.span layoutId="dw-room-tape" aria-hidden
                className="absolute inset-0 rounded-t-lg bg-[color:var(--dw-sage-soft)] shadow-[inset_0_-3px_0_var(--dw-sage)]"
                transition={{ type: 'spring', stiffness: 520, damping: 40 }} />
            )}
            <span className="relative">{r.label}</span>
          </button>
        ))}
        <span className="ml-auto hidden items-center text-xs text-[color:var(--dw-ink-3)] sm:flex">
          {agg.projects ?? 0} projects · {agg.inProgress ?? 0} in progress · {agg.stepsDone ?? 0}/{agg.stepsTotal ?? 0} steps ticked · {agg.materialsNeed ?? 0} material{(agg.materialsNeed ?? 0) === 1 ? '' : 's'} to get
        </span>
      </nav>

      {error && <p role="alert" className="mt-3 rounded border border-[color:var(--dw-err-line)] bg-[color:var(--dw-err-bg)] px-3 py-2 text-sm font-medium text-[color:var(--dw-err-ink)]">{error}</p>}
      {notice && !error && <p role="status" className="mt-3 rounded border border-[color:color-mix(in_srgb,var(--dw-sage)_50%,transparent)] bg-[color:var(--dw-card)] px-3 py-2 text-sm font-medium text-[color:var(--dw-sage-ink)]">{notice}</p>}

      <AnimatePresence mode="wait" initial={false}>
      <motion.div key={room} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
        transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
      {room === 'projects' && (
        <section aria-label="Projects" className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="space-y-3">
            <div className="flex flex-wrap items-end gap-2">
              <span className="min-w-[240px] flex-1">
                <label className={labelCls} htmlFor="diy-search">Search projects, tools, materials</label>
                <input id="diy-search" className={inputCls} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="e.g. gate, sander, sandpaper" />
              </span>
              <span className="text-sm text-[color:var(--dw-ink-2)]">Showing {visibleProjects.length} of {projects.length} project trays</span>
            </div>
            {visibleProjects.length === 0 && (
              <p className={`${panel} p-4 text-sm text-[color:var(--dw-ink-2)]`}>
                {projects.length === 0
                  ? 'The drawer is empty. Name a project on the right — a gate, a shoe rack, a hallway — and its tray appears here. Nothing is pre-filled.'
                  : 'No tray matches that search. Clear it to see every project.'}
              </p>
            )}
            {visibleProjects.map(projectTray)}
            <p className="text-xs text-[color:var(--dw-ink-3)]">Tick a step as done to update progress — progress moves only on server-confirmed ticks, never on the step you are looking at.</p>
          </div>
          <form className={`${panel} h-fit p-4`} onSubmit={(e) => {
            e.preventDefault();
            act(() => runRaw('project-create', {
              name: projectForm.name, category: projectForm.category, difficulty: projectForm.difficulty,
              estimatedHours: projectForm.estimatedHours === '' ? 0 : Number(projectForm.estimatedHours),
              description: projectForm.description,
            })).then((r) => {
              if (r) {
                setNotice(`Project tray created: ${projectForm.name}. Add steps next — the runner starts at the first unticked step.`);
                setProjectForm({ name: '', category: 'Home', difficulty: 'beginner', estimatedHours: '', description: '' });
                setRoom('steps');
              }
            });
          }}>
            <h3 className="text-lg font-extrabold">New project</h3>
            <label className={`${labelCls} mt-3`} htmlFor="proj-name">Project name</label>
            <input id="proj-name" required className={inputCls} value={projectForm.name}
              onChange={(e) => setProjectForm({ ...projectForm, name: e.target.value })} placeholder="e.g. Fix the garden gate" />
            <div className="mt-3 grid grid-cols-2 gap-3">
              <span>
                <label className={labelCls} htmlFor="proj-category">Category</label>
                <input id="proj-category" className={inputCls} value={projectForm.category}
                  onChange={(e) => setProjectForm({ ...projectForm, category: e.target.value })} />
              </span>
              <span>
                <label className={labelCls} htmlFor="proj-difficulty">Difficulty</label>
                <select id="proj-difficulty" aria-label="Difficulty" className={`${inputCls} min-h-11`} value={projectForm.difficulty}
                  onChange={(e) => setProjectForm({ ...projectForm, difficulty: e.target.value })}>
                  <option value="beginner">Beginner</option><option value="intermediate">Intermediate</option>
                  <option value="advanced">Advanced</option><option value="expert">Expert</option>
                </select>
              </span>
            </div>
            <label className={`${labelCls} mt-3`} htmlFor="proj-hours">Your time estimate, hours (optional)</label>
            <input id="proj-hours" type="number" min="0" step="any" className={inputCls} value={projectForm.estimatedHours}
              onChange={(e) => setProjectForm({ ...projectForm, estimatedHours: e.target.value })} placeholder="blank if unknown" />
            <label className={`${labelCls} mt-3`} htmlFor="proj-desc">What does done look like?</label>
            <textarea id="proj-desc" className={inputCls} rows={3} value={projectForm.description}
              onChange={(e) => setProjectForm({ ...projectForm, description: e.target.value })} placeholder="e.g. Gate closes and latches without lifting" />
            <button type="submit" disabled={busy} className={`${btnMain} mt-4 w-full`} style={{ backgroundColor: ORANGE }}>Start project tray</button>
          </form>
        </section>
      )}

      {room === 'steps' && (
        <section aria-label="Steps" className="mt-4">
          {!project ? noProject : (
            <div className="grid gap-4 xl:grid-cols-[340px_minmax(0,1fr)_340px]">
              <div className="space-y-3">
                <div className={`${panel} p-4`}>
                  <h3 className="font-extrabold">{project.name}</h3>
                  <p className="mt-1 text-sm text-[color:var(--dw-ink-2)]">{project.completeSteps} of {project.stepCount} steps done · {project.progressPct}% — from confirmed ticks only.</p>
                  <ol className="mt-3 space-y-1">
                    {(project.steps || []).map((s: any) => (
                      <li key={s.id} className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm ${currentStep?.id === s.id ? 'bg-[color:var(--dw-sage-soft)] font-bold' : ''}`}>
                        <span aria-hidden="true" className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-bold ${s.complete ? 'border-[color:var(--dw-sage)] bg-[color:var(--dw-sage)] text-white' : 'border-[color:var(--dw-line-2)] text-[color:var(--dw-ink-3)]'}`}>
                          {s.complete ? '✓' : s.order}
                        </span>
                        <span className={`min-w-0 flex-1 ${s.complete ? 'text-[color:var(--dw-ink-3)] line-through' : ''}`}>{s.title}</span>
                        {currentStep?.id === s.id && <span className={chip}>You are here</span>}
                        <button type="button" disabled={busy} className={btnLink}
                          onClick={() => act(() => runRaw('step-progress', { projectId: project.id, stepId: s.id, complete: !s.complete }))
                            .then((r) => r && setNotice(s.complete ? `Step unticked: ${s.title}. Progress follows confirmed ticks.` : `Ticked on the server: ${s.title}.`))}>
                          {s.complete ? 'Undo' : 'Done'}
                        </button>
                      </li>
                    ))}
                  </ol>
                  {(project.steps || []).length === 0 && <p className="mt-2 text-sm text-[color:var(--dw-ink-3)]">No steps yet — add the first one below.</p>}
                </div>
                <form className={`${panel} p-4`} onSubmit={(e) => {
                  e.preventDefault();
                  act(async () => {
                    const r = await runRaw('step-add', {
                      projectId: project.id, title: stepForm.title, text: stepForm.text,
                      estimatedMinutes: stepForm.estimatedMinutes === '' ? 0 : Number(stepForm.estimatedMinutes),
                    });
                    const stepId = r.data.step?.id;
                    if (stepId && (stepForm.tools.trim() || stepForm.safetyNote.trim())) {
                      await runRaw('drawer-step-meta', {
                        projectId: project.id, stepId,
                        tools: stepForm.tools.split(',').map((t) => t.trim()).filter(Boolean),
                        safetyNote: stepForm.safetyNote,
                      });
                    }
                    return r;
                  }).then((r) => {
                    if (r) {
                      setNotice(`Step added: ${stepForm.title || 'next step'}.`);
                      setStepForm({ title: '', text: '', estimatedMinutes: '', tools: '', safetyNote: '' });
                    }
                  });
                }}>
                  <h3 className="font-extrabold">Add a step</h3>
                  <label className={`${labelCls} mt-3`} htmlFor="step-title">Step title</label>
                  <input id="step-title" className={inputCls} value={stepForm.title}
                    onChange={(e) => setStepForm({ ...stepForm, title: e.target.value })} placeholder="e.g. Sand the rough edges" />
                  <label className={`${labelCls} mt-3`} htmlFor="step-text">Plain instructions</label>
                  <textarea id="step-text" required className={inputCls} rows={3} value={stepForm.text}
                    onChange={(e) => setStepForm({ ...stepForm, text: e.target.value })} placeholder="What to do, in order, in plain words" />
                  <div className="mt-3 grid grid-cols-2 gap-3">
                    <span>
                      <label className={labelCls} htmlFor="step-minutes">Your minutes estimate</label>
                      <input id="step-minutes" type="number" min="0" className={inputCls} value={stepForm.estimatedMinutes}
                        onChange={(e) => setStepForm({ ...stepForm, estimatedMinutes: e.target.value })} placeholder="optional" />
                    </span>
                    <span>
                      <label className={labelCls} htmlFor="step-tools">Tools needed, comma separated</label>
                      <input id="step-tools" className={inputCls} value={stepForm.tools}
                        onChange={(e) => setStepForm({ ...stepForm, tools: e.target.value })} placeholder="sander, dust mask" />
                    </span>
                  </div>
                  <label className={`${labelCls} mt-3`} htmlFor="step-safety">Safety note for this step</label>
                  <input id="step-safety" className={inputCls} value={stepForm.safetyNote}
                    onChange={(e) => setStepForm({ ...stepForm, safetyNote: e.target.value })} placeholder="e.g. Wear a dust mask — sanding creates fine dust" />
                  <button type="submit" disabled={busy} className={`${btnQuiet} mt-3`}>Add step</button>
                </form>
              </div>

              <div className="space-y-4">
                {currentStep ? (
                  <div style={tray} className="p-5">
                    <p className="text-xs font-bold uppercase tracking-[0.16em] text-[color:var(--dw-sage)]">
                      Step {currentStep.order} of {project.stepCount} · {project.completeSteps} ticked so far
                    </p>
                    <h3 className="mt-1 text-3xl font-extrabold">{currentStep.title}</h3>
                    <p className="mt-2 whitespace-pre-wrap text-base leading-relaxed">{currentStep.text}</p>
                    {currentStep.photoUrl && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={currentStep.photoUrl} alt={`Photo for step: ${currentStep.title}`} className="mt-3 max-h-72 w-full rounded-lg object-cover" />
                    )}
                    {(currentStep.tools || []).length > 0 && (
                      <p className="mt-3 flex flex-wrap items-center gap-1.5 text-sm">
                        <strong>Tools needed:</strong>
                        {currentStep.tools.map((t: string) => <span key={t} className={chip}>{t}</span>)}
                      </p>
                    )}
                    {currentStep.safetyNote && (
                      <p role="note" className="mt-3 rounded-lg border border-[color:var(--dw-brass)] bg-[color:var(--dw-warn-bg)] px-3 py-2 text-sm">
                        <strong>⚠ {currentStep.safetyNote}</strong>
                        <span className="block text-xs text-[color:var(--dw-warn-ink)]">Step safety — attached to this step. <button type="button" className={btnLink} onClick={() => setRoom('safety')}>See all safety</button></span>
                      </p>
                    )}
                    <div className="mt-4 flex flex-wrap items-center gap-3">
                      <span className="rounded-lg border border-[color:var(--dw-line)] bg-[color:var(--dw-field)] px-3 py-2 font-mono text-lg" aria-label="Session timer">
                        {String(Math.floor(timerSec / 60)).padStart(2, '0')}:{String(timerSec % 60).padStart(2, '0')}
                      </span>
                      <button type="button" className={btnQuiet} onClick={() => setTimerOn(!timerOn)}>{timerOn ? 'Pause timer' : 'Start timer'}</button>
                      <button type="button" className={btnLink} onClick={() => { setTimerSec(0); setTimerOn(false); }}>Reset</button>
                      <span className="text-xs text-[color:var(--dw-ink-3)]">Session timer on this device — not recorded as build time.</span>
                      <button type="button" disabled={busy} className={`${btnMain} ml-auto`} style={{ backgroundColor: ORANGE }}
                        onClick={() => act(() => runRaw('step-progress', { projectId: project.id, stepId: currentStep.id, complete: true }))
                          .then((r) => { if (r) { setTimerSec(0); setTimerOn(false); setNotice(`Ticked on the server: ${currentStep.title}. Progress ticks only when you tap Done.`); } })}>
                        Done — next step →
                      </button>
                    </div>
                    <p className="mt-3 flex flex-wrap gap-3">
                      <button type="button" className={btnLink} onClick={() => setEditStep({ ...currentStep, tools: (currentStep.tools || []).join(', ') })}>Edit this step</button>
                      {confirmDelete === `step:${currentStep.id}` ? (
                        <span role="alertdialog" aria-label={`Delete step ${currentStep.title}?`} className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                          Delete “{currentStep.title}”? The steps after it renumber.
                          <button type="button" disabled={busy} className={btnLink}
                            onClick={() => { setConfirmDelete(''); act(() => runRaw('step-delete', { projectId: project.id, stepId: currentStep.id }))
                              .then((r) => r && setNotice(`Step removed: ${currentStep.title}. Remaining steps renumbered.`)); }}>
                            Delete step
                          </button>
                          <button type="button" className={btnLink} onClick={() => setConfirmDelete('')}>Keep</button>
                        </span>
                      ) : (
                        <button type="button" disabled={busy} className={btnLink} onClick={() => setConfirmDelete(`step:${currentStep.id}`)}>
                          Delete this step
                        </button>
                      )}
                    </p>
                    {editStep?.id === currentStep.id && (
                      <form className="mt-3 grid gap-2" onSubmit={(e) => {
                        e.preventDefault();
                        act(async () => {
                          await runRaw('step-update', { projectId: project.id, stepId: editStep.id, title: editStep.title, text: editStep.text, estimatedMinutes: Number(editStep.estimatedMinutes) || 0 });
                          return runRaw('drawer-step-meta', { projectId: project.id, stepId: editStep.id, tools: editStep.tools.split(',').map((t: string) => t.trim()).filter(Boolean), safetyNote: editStep.safetyNote || '' });
                        }).then((r) => { if (r) setEditStep(null); });
                      }}>
                        <label className={labelCls} htmlFor="edit-step-title">Step title</label>
                        <input id="edit-step-title" className={inputCls} value={editStep.title} onChange={(e) => setEditStep({ ...editStep, title: e.target.value })} />
                        <label className={labelCls} htmlFor="edit-step-text">Instructions</label>
                        <textarea id="edit-step-text" className={inputCls} rows={3} value={editStep.text} onChange={(e) => setEditStep({ ...editStep, text: e.target.value })} />
                        <label className={labelCls} htmlFor="edit-step-tools">Tools, comma separated</label>
                        <input id="edit-step-tools" className={inputCls} value={editStep.tools} onChange={(e) => setEditStep({ ...editStep, tools: e.target.value })} />
                        <label className={labelCls} htmlFor="edit-step-safety">Safety note</label>
                        <input id="edit-step-safety" className={inputCls} value={editStep.safetyNote || ''} onChange={(e) => setEditStep({ ...editStep, safetyNote: e.target.value })} />
                        <span className="flex gap-2">
                          <button type="submit" disabled={busy} className={btnQuiet}>Save step</button>
                          <button type="button" className={btnLink} onClick={() => setEditStep(null)}>Cancel</button>
                        </span>
                      </form>
                    )}
                  </div>
                ) : (
                  <div style={tray} className="p-5">
                    <h3 className="text-2xl font-extrabold">{project.stepCount > 0 ? 'Every step ticked 🎉' : 'No steps yet'}</h3>
                    <p className="mt-2 text-sm text-[color:var(--dw-ink-2)]">
                      {project.stepCount > 0
                        ? `${project.completeSteps} of ${project.stepCount} done on the server. Publish it in Done so others can remix, or untick a step if it needs another pass.`
                        : 'Add steps on the left; the runner shows the first unticked one here.'}
                    </p>
                  </div>
                )}
                <div className={`${panel} p-4`}>
                  <h3 className="font-extrabold">Build time, with basis</h3>
                  <button type="button" disabled={busy} className={`${btnQuiet} mt-2`}
                    onClick={() => act(() => runRaw('buildTimeEstimate', {
                      difficulty: project.difficulty, estimatedHours: project.estimatedHours,
                      steps: (project.steps || []).map((s: any) => ({ name: s.title, estimatedMinutes: s.estimatedMinutes })),
                    }), false).then((r) => r && setBuildTime(r.data))}>
                    Estimate from step minutes
                  </button>
                  {buildTime && (buildTime.message
                    ? <p className="mt-2 text-sm">{buildTime.message}</p>
                    : <p className="mt-2 text-sm">
                        {buildTime.grandTotalHours !== undefined
                          ? <>About {buildTime.grandTotalHours} hours: your step minutes × {buildTime.experienceMultiplier} ({buildTime.difficulty} multiplier) + 15% setup/cleanup. An estimate from your numbers, not a promise.</>
                          : <>About {buildTime.adjustedHours} hours: your {buildTime.baseHours}h estimate × {buildTime.multiplier} ({buildTime.difficulty} multiplier).</>}
                      </p>)}
                </div>
              </div>

              <div className="space-y-4">
                <div className={`${panel} p-4`}>
                  <h3 className="font-extrabold">Materials</h3>
                  <p className="text-xs text-[color:var(--dw-ink-3)]">Have/need follows each line's owned flag — a material in use on the current step still shows its real state.</p>
                  {(project.bom || []).map((b: any) => (
                    <p key={b.id} className="mt-2 flex flex-wrap items-center gap-2 border-b border-[color:var(--dw-chip)] pb-2 text-sm">
                      <span className="font-medium">{b.item}</span>
                      <span className={b.owned ? chip : needChip}>{b.owned ? 'Have' : 'Need'}</span>
                      <span className="text-xs text-[color:var(--dw-ink-3)]">{b.supplier || 'source not stated'}</span>
                    </p>
                  ))}
                  {(project.bom || []).length === 0 && <p className="mt-2 text-sm text-[color:var(--dw-ink-3)]">No materials listed yet.</p>}
                  <p className="mt-2 text-sm">{project.bomLineCount - project.bomOwnedCount} to get · {project.bomOwnedCount} already at hand</p>
                  <button type="button" className={`${btnLink} mt-1`} onClick={() => setRoom('materials')}>Open Materials</button>
                </div>
                <div className={`${panel} p-4`}>
                  <h3 className="font-extrabold">Measurements</h3>
                  {(project.measurements || []).map((m: any) => (
                    <p key={m.id} className="mt-2 flex flex-wrap items-baseline gap-2 border-b border-[color:var(--dw-chip)] pb-2 text-sm">
                      <span>{m.label}</span>
                      <strong className="ml-auto text-lg">{m.value} {m.unit}</strong>
                      <span className="w-full text-xs text-[color:var(--dw-ink-3)]">{m.source} · recorded {new Date(m.recordedAt).toLocaleDateString()}</span>
                      <button type="button" disabled={busy} className={btnLink}
                        onClick={() => act(() => runRaw('drawer-measurement', { projectId: project.id, deleteId: m.id }))}>Remove</button>
                    </p>
                  ))}
                  {(project.measurements || []).length === 0 && <p className="mt-2 text-sm text-[color:var(--dw-ink-3)]">No measurements recorded. Units are yours to state — nothing is assumed from locale.</p>}
                  <form className="mt-3 grid gap-2" onSubmit={(e) => {
                    e.preventDefault();
                    act(() => runRaw('drawer-measurement', { projectId: project.id, label: measureForm.label, value: Number(measureForm.value), unit: measureForm.unit, source: measureForm.source }))
                      .then((r) => {
                        if (!r) return;
                        setNotice(`${measureForm.label}: ${measureForm.value} ${measureForm.unit}, recorded by you. Concord did not measure it.`);
                        setMeasureForm({ label: '', value: '', unit: measureForm.unit, source: '' });
                      });
                  }}>
                    <label className={labelCls} htmlFor="meas-label">Measurement name</label>
                    <input id="meas-label" required className={inputCls} value={measureForm.label}
                      onChange={(e) => setMeasureForm({ ...measureForm, label: e.target.value })} placeholder="e.g. Gate width" />
                    <span className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      <span>
                        <label className={labelCls} htmlFor="meas-value">Value</label>
                        <input id="meas-value" required type="number" step="any" className={inputCls} value={measureForm.value}
                          onChange={(e) => setMeasureForm({ ...measureForm, value: e.target.value })} />
                      </span>
                      <span>
                        <label className={labelCls} htmlFor="meas-unit">Unit</label>
                        <input id="meas-unit" required className={inputCls} value={measureForm.unit}
                          onChange={(e) => setMeasureForm({ ...measureForm, unit: e.target.value })} placeholder="cm" />
                      </span>
                      <span className="col-span-2 sm:col-span-1">
                        <label className={labelCls} htmlFor="meas-source">How measured</label>
                        <input id="meas-source" className={inputCls} value={measureForm.source}
                          onChange={(e) => setMeasureForm({ ...measureForm, source: e.target.value })} placeholder="tape measure" />
                      </span>
                    </span>
                    <button type="submit" disabled={busy} className={btnQuiet}>Record measurement</button>
                    <p className="text-xs text-[color:var(--dw-ink-3)]">Recorded by you, as stated. <Link className="underline" href="/lenses/conkay">Measure in ConKay</Link> is link-only — values do not copy across automatically.</p>
                  </form>
                </div>
                <div className="rounded-xl border border-[color:var(--dw-sage-line)] bg-[color:var(--dw-sage-soft)] p-4">
                  <h3 className="font-extrabold">Too big for DIY?</h3>
                  <p className="mt-1 text-sm text-[color:var(--dw-sage-deep)]">Hand this project to your Trades desk with its summary attached. No tradesperson is contacted and no quote exists until Trades does that work.</p>
                  <label className={`${labelCls} mt-3`} htmlFor="trades-name">Customer name on the Trades job</label>
                  <input id="trades-name" className={inputCls} value={tradesName} onChange={(e) => setTradesName(e.target.value)} />
                  <button type="button" disabled={busy} className={`${btnQuiet} mt-3`}
                    onClick={() => act(() => runRaw('drawer-trades', { projectId: project.id, customerName: tradesName }))
                      .then((r) => r && setNotice(r.data.confirmed
                        ? r.data.deduped
                          ? `Already in Trades as ${r.data.jobNumber} — sending again made no duplicate. Nothing was sent to any tradesperson.`
                          : `In Trades as ${r.data.jobNumber} on your own desk, with the project summary attached. No tradesperson was contacted and no quote exists yet.`
                        : 'Trades did not confirm — record-only here, not sent anywhere. Your project is unchanged.'))}>
                    Get a quote in Trades →
                  </button>
                  {project.tradesJob && <p className="mt-2 text-xs">Already handed over as {project.tradesJob.jobNumber} — sending again dedupes.</p>}
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {room === 'materials' && (
        <section aria-label="Materials" className="mt-4">
          {!project ? noProject : (
            <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
              <div className="space-y-4">
                <div className={`${panel} p-4`}>
                  <h3 className="text-lg font-extrabold">Materials for {project.name}</h3>
                  <p className="mt-1 text-sm text-[color:var(--dw-ink-2)]">
                    {project.bomOwnedCount} have · {project.bomLineCount - project.bomOwnedCount} need ·
                    entered-price total {money(project.materialsCost)} · to-buy {money(project.toBuyCost)}
                    {settings.currency ? ` (${settings.currency}, your chosen code)` : ' (no currency chosen — plain entered numbers)'}.
                    Concord sells nothing here; retailer search links from the old workshop are not surfaced.
                  </p>
                  {(project.bom || []).map((b: any) => (
                    <div key={b.id} className="mt-2 flex flex-wrap items-center gap-2 border-b border-[color:var(--dw-chip)] pb-2 text-sm">
                      <label className="flex min-h-11 items-center gap-2">
                        <input type="checkbox" checked={!!b.owned} disabled={busy} className="h-5 w-5 accent-[color:var(--dw-sage)]"
                          aria-label={`I have ${b.item}`}
                          onChange={(e) => act(() => runRaw('bom-update', { projectId: project.id, lineId: b.id, owned: e.target.checked }))
                            .then((r) => r && setNotice(e.target.checked ? `Marked have: ${b.item}.` : `Marked need: ${b.item}.`))} />
                        <span className="font-medium">{b.item}</span>
                      </label>
                      <span className={b.owned ? chip : needChip}>{b.owned ? 'Have' : 'Need'}</span>
                      <span>{b.quantity} {b.unit} × {money(b.unitPrice)} = {money(b.quantity * b.unitPrice)}</span>
                      <span className="text-xs text-[color:var(--dw-ink-3)]">{b.supplier || 'source not stated'}</span>
                      {confirmDelete === `bom:${b.id}` ? (
                        <span role="alertdialog" aria-label={`Remove ${b.item}?`} className="ml-auto flex items-center gap-2 text-sm font-semibold">
                          Remove {b.item}?
                          <button type="button" disabled={busy} className={btnLink}
                            onClick={() => { setConfirmDelete(''); act(() => runRaw('bom-delete', { projectId: project.id, lineId: b.id }))
                              .then((r) => r && setNotice(`Material removed: ${b.item}.`)); }}>Remove</button>
                          <button type="button" className={btnLink} onClick={() => setConfirmDelete('')}>Keep</button>
                        </span>
                      ) : (
                        <button type="button" disabled={busy} className={`${btnLink} ml-auto`} onClick={() => setConfirmDelete(`bom:${b.id}`)}>Remove</button>
                      )}
                    </div>
                  ))}
                  {(project.bom || []).length === 0 && <p className="mt-2 text-sm text-[color:var(--dw-ink-3)]">No materials yet — add what the steps call for.</p>}
                  <form className="mt-4 grid gap-2 sm:grid-cols-2" onSubmit={(e) => {
                    e.preventDefault();
                    act(() => runRaw('bom-add', {
                      projectId: project.id, item: bomForm.item, quantity: Number(bomForm.quantity) || 1,
                      unit: bomForm.unit, unitPrice: bomForm.unitPrice === '' ? 0 : Number(bomForm.unitPrice),
                      supplier: bomForm.supplier, owned: bomForm.owned,
                    })).then((r) => {
                      if (r) {
                        setNotice(`Material added: ${bomForm.item} (${bomForm.owned ? 'have' : 'need'}).`);
                        setBomForm({ item: '', quantity: '1', unit: 'pcs', unitPrice: '', supplier: '', owned: false });
                      }
                    });
                  }}>
                    <span className="sm:col-span-2">
                      <label className={labelCls} htmlFor="bom-item">Material</label>
                      <input id="bom-item" required className={inputCls} value={bomForm.item}
                        onChange={(e) => setBomForm({ ...bomForm, item: e.target.value })} placeholder="e.g. Sandpaper 120 grit" />
                    </span>
                    <span>
                      <label className={labelCls} htmlFor="bom-qty">Quantity</label>
                      <input id="bom-qty" type="number" min="0" step="any" className={inputCls} value={bomForm.quantity}
                        onChange={(e) => setBomForm({ ...bomForm, quantity: e.target.value })} />
                    </span>
                    <span>
                      <label className={labelCls} htmlFor="bom-unit">Unit</label>
                      <input id="bom-unit" className={inputCls} value={bomForm.unit}
                        onChange={(e) => setBomForm({ ...bomForm, unit: e.target.value })} placeholder="sheet, tub, board…" />
                    </span>
                    <span>
                      <label className={labelCls} htmlFor="bom-price">Price each, as entered{settings.currency ? ` (${settings.currency})` : ''}</label>
                      <input id="bom-price" type="number" min="0" step="any" className={inputCls} value={bomForm.unitPrice}
                        onChange={(e) => setBomForm({ ...bomForm, unitPrice: e.target.value })} placeholder="blank = not priced yet" />
                    </span>
                    <span>
                      <label className={labelCls} htmlFor="bom-source">Source tag</label>
                      <input id="bom-source" className={inputCls} value={bomForm.supplier}
                        onChange={(e) => setBomForm({ ...bomForm, supplier: e.target.value })} placeholder="Already at home / Marketplace / Trades kit" />
                    </span>
                    <label className="flex min-h-11 items-center gap-2 text-sm">
                      <input type="checkbox" checked={bomForm.owned} className="h-5 w-5 accent-[color:var(--dw-sage)]"
                        onChange={(e) => setBomForm({ ...bomForm, owned: e.target.checked })} />
                      I already have this
                    </label>
                    <button type="submit" disabled={busy} className={`${btnMain} self-end`} style={{ backgroundColor: ORANGE }}>Add material</button>
                  </form>
                </div>

                <div className={`${panel} p-4`}>
                  <h3 className="font-extrabold">Cut list (inches)</h3>
                  <p className="mt-1 text-xs text-[color:var(--dw-ink-3)]">First-fit-decreasing packing with 1/8″ saw kerf per cut. Stock length is yours to state — no 8-foot board is assumed. Inputs save on the project.</p>
                  <div className="mt-3 flex flex-wrap items-end gap-2">
                    <span>
                      <label className={labelCls} htmlFor="cut-stock">Stock length, inches</label>
                      <input id="cut-stock" type="number" min="0" step="any" className={inputCls} value={cutForm.stockLength}
                        onChange={(e) => setCutForm({ ...cutForm, stockLength: e.target.value })} placeholder="e.g. 96" />
                    </span>
                    <span>
                      <label className={labelCls} htmlFor="cut-label">Cut label</label>
                      <input id="cut-label" className={inputCls} value={cutForm.label}
                        onChange={(e) => setCutForm({ ...cutForm, label: e.target.value })} placeholder="e.g. Shelf side" />
                    </span>
                    <span>
                      <label className={labelCls} htmlFor="cut-length">Length, inches</label>
                      <input id="cut-length" type="number" min="0" step="any" className={inputCls} value={cutForm.length}
                        onChange={(e) => setCutForm({ ...cutForm, length: e.target.value })} />
                    </span>
                    <span>
                      <label className={labelCls} htmlFor="cut-qty">Qty</label>
                      <input id="cut-qty" type="number" min="1" className={inputCls} value={cutForm.quantity}
                        onChange={(e) => setCutForm({ ...cutForm, quantity: e.target.value })} />
                    </span>
                    <button type="button" className={btnQuiet} onClick={() => {
                      if (!Number(cutForm.length)) { setError('Give the cut a length in inches.'); return; }
                      setCuts([...cuts, { label: cutForm.label || `Cut ${cuts.length + 1}`, length: Number(cutForm.length), quantity: Number(cutForm.quantity) || 1 }]);
                      setCutForm({ ...cutForm, label: '', length: '', quantity: '1' });
                    }}>Add cut</button>
                  </div>
                  {cuts.map((c, i) => (
                    <p key={i} className="mt-1 flex gap-2 text-sm">
                      <span>{c.label}: {c.length}″ × {c.quantity}</span>
                      <button type="button" className={btnLink} onClick={() => setCuts(cuts.filter((_, j) => j !== i))}>Remove</button>
                    </p>
                  ))}
                  <span className="mt-3 flex flex-wrap gap-2">
                    <button type="button" disabled={busy || cuts.length === 0 || !Number(cutForm.stockLength)} className={btnQuiet}
                      onClick={() => act(async () => {
                        await runRaw('cutlist-save', { projectId: project.id, stockLength: Number(cutForm.stockLength), cuts });
                        return runRaw('cutList', { stockLength: Number(cutForm.stockLength), cuts });
                      }, false).then((r) => { if (r) { setCutResult(r.data); setNotice('Cut list saved on the project and packed.'); } })}>
                      Save + pack cuts
                    </button>
                  </span>
                  {cutResult && (
                    <div className="mt-3 text-sm">
                      <p><strong>{cutResult.boardsNeeded} board(s)</strong> of {cutResult.stockLength}″ for {cutResult.totalCuts} cuts · efficiency {cutResult.efficiency}% · waste {cutResult.totalWaste}″ (kerf {cutResult.kerfWidth}″ per cut included).</p>
                      {(cutResult.boards || []).map((b: any) => (
                        <p key={b.board} className="mt-1">Board {b.board} ({b.utilization}% used, {b.remaining}″ left): {b.cuts.join(' · ')}</p>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-4">
                <div className={`${panel} p-4`}>
                  <h3 className="font-extrabold">Cost estimate, with basis</h3>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <span>
                      <label className={labelCls} htmlFor="labour-hours">Labour hours (optional)</label>
                      <input id="labour-hours" type="number" min="0" step="any" className={inputCls} value={labour.hours}
                        onChange={(e) => setLabour({ ...labour, hours: e.target.value })} placeholder="blank = materials only" />
                    </span>
                    <span>
                      <label className={labelCls} htmlFor="labour-rate">Your hourly rate</label>
                      <input id="labour-rate" type="number" min="0" step="any" className={inputCls} value={labour.rate}
                        onChange={(e) => setLabour({ ...labour, rate: e.target.value })} placeholder="required if hours given" />
                    </span>
                  </div>
                  <button type="button" disabled={busy} className={`${btnQuiet} mt-3`}
                    onClick={() => act(() => runRaw('estimateProject', {
                      name: project.name, category: project.category, difficulty: project.difficulty,
                      materials: (project.bom || []).map((b: any) => ({ name: b.item, quantity: b.quantity, unit: b.unit, unitPrice: b.unitPrice })),
                      estimatedHours: labour.hours === '' ? 0 : Number(labour.hours),
                      ...(labour.rate === '' ? {} : { hourlyRate: Number(labour.rate) }),
                    }), false).then((r) => r && setEstimate(r.data))}>
                    Compute from {project.bomLineCount} material lines
                  </button>
                  {estimate && (
                    <div className="mt-3 space-y-1 text-sm">
                      <p>Materials at entered prices: {money(estimate.breakdown.materialsCost)}</p>
                      <p>+ 10% waste allowance: {money(estimate.breakdown.wasteAllowance)}</p>
                      {estimate.breakdown.laborHours > 0 && <p>Labour {estimate.breakdown.laborHours}h × {money(estimate.breakdown.hourlyRate)}: {money(estimate.breakdown.laborCost)}</p>}
                      <p>+ {estimate.breakdown.contingencyRate} contingency ({estimate.difficulty}): {money(estimate.breakdown.contingency)}</p>
                      <p className="text-base font-extrabold">Estimate total: {money(estimate.totalEstimate)}</p>
                      <p className="text-xs text-[color:var(--dw-ink-3)]">Waste and contingency are stated allowances on your entered prices — not quotes, not market prices.</p>
                    </div>
                  )}
                </div>
                <div className={`${panel} p-4`}>
                  <h3 className="font-extrabold">Tool gate</h3>
                  <p className="mt-1 text-sm text-[color:var(--dw-ink-2)]">
                    Required by steps: {stepTools.length ? stepTools.join(', ') : 'none listed yet'}.
                    Your stated toolbox: {settings.ownedTools.length ? settings.ownedTools.join(', ') : 'empty — set it in Done'}.
                  </p>
                  <button type="button" disabled={busy || stepTools.length === 0} className={`${btnQuiet} mt-3`}
                    onClick={() => act(() => runRaw('project-tool-gate', {
                      projectId: project.id, requiredTools: stepTools,
                      inventory: settings.ownedTools.map((name: string) => ({ name, condition: 'good' })), persist: true,
                    }), false).then((r) => r && setToolGate(r.data))}>
                    Check tools against my toolbox
                  </button>
                  {toolGate && (
                    <div className="mt-3 text-sm">
                      <p className="font-bold">{toolGate.verdict}</p>
                      {(toolGate.checks || []).map((c: any) => (
                        <p key={c.tool} className="mt-1 flex gap-2"><span>{c.tool}</span><span className={c.usable ? chip : needChip}>{c.usable ? 'Have' : c.owned ? 'Needs repair' : 'Missing'}</span></p>
                      ))}
                      <p className="mt-2 text-xs text-[color:var(--dw-ink-3)]">Matched by name against the toolbox you stated — condition is as you recorded it, nothing was inspected.</p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {room === 'safety' && (
        <section aria-label="Safety" className="mt-4">
          {!project ? noProject : (
            <div className="grid gap-4 lg:grid-cols-2">
              <div className={`${panel} p-4`}>
                <h3 className="text-lg font-extrabold">Safety check for {project.name}</h3>
                <p className="mt-1 text-sm text-[color:var(--dw-ink-2)]">
                  Rule-based from the tools on your steps ({stepTools.join(', ') || 'none listed'}) and materials
                  ({(project.bom || []).map((b: any) => b.item).join(', ') || 'none listed'}).
                  It is a checklist prompt, not a safety certification and not a substitute for tool manuals or a qualified professional.
                  Electrical, gas, structural and roof work: stop and get a pro — the Trades handoff is in Steps.
                </p>
                <button type="button" disabled={busy} className={`${btnMain} mt-3`} style={{ backgroundColor: ORANGE }}
                  onClick={() => act(() => runRaw('safetyCheck', {
                    category: project.category, difficulty: project.difficulty,
                    tools: stepTools, materials: (project.bom || []).map((b: any) => b.item),
                  }), false).then((r) => r && setSafety(r.data))}>
                  Run safety check
                </button>
                {safety && (
                  <div className="mt-4 space-y-3 text-sm">
                    <p><strong>Matched hazard level: {safety.riskLevel}</strong> — counted from {safety.hazards.length} matched rule(s); more matched tools/materials, higher count. No score is shown because a number would pretend to precision this checklist does not have.</p>
                    <div>
                      <h4 className="font-bold">PPE the rules call for</h4>
                      <p className="mt-1 flex flex-wrap gap-1.5">{safety.requiredPPE.map((p: string) => <span key={p} className={chip}>{p}</span>)}</p>
                    </div>
                    {safety.hazards.length > 0 && (
                      <div><h4 className="font-bold">Hazards matched</h4>
                        <ul className="mt-1 list-disc pl-5">{safety.hazards.map((h: string) => <li key={h}>{h}</li>)}</ul></div>
                    )}
                    {safety.precautions.length > 0 && (
                      <div><h4 className="font-bold">Precautions</h4>
                        <ul className="mt-1 list-disc pl-5">{[...new Set<string>(safety.precautions)].map((p) => <li key={p}>{p}</li>)}</ul></div>
                    )}
                    <div><h4 className="font-bold">Before you start</h4>
                      <ul className="mt-1 list-disc pl-5">{safety.firstAid.map((f: string) => <li key={f}>{f}</li>)}</ul></div>
                  </div>
                )}
              </div>
              <div className={`${panel} p-4`}>
                <h3 className="text-lg font-extrabold">Warnings on their steps</h3>
                {(project.steps || []).filter((s: any) => s.safetyNote).map((s: any) => (
                  <p key={s.id} className="mt-2 rounded-lg border border-[color:var(--dw-brass)] bg-[color:var(--dw-warn-bg)] px-3 py-2 text-sm">
                    <strong>Step {s.order} — {s.title}:</strong> {s.safetyNote}
                    {s.complete ? <span className="block text-xs">Step ticked done; warning kept with the record.</span> : null}
                  </p>
                ))}
                {(project.steps || []).every((s: any) => !s.safetyNote) && (
                  <p className="mt-2 text-sm text-[color:var(--dw-ink-3)]">No step carries a safety note yet. Add one when you add or edit a step — the warning then shows in the runner exactly where it applies.</p>
                )}
                <h3 className="mt-5 font-extrabold">Toolbox you stated</h3>
                <p className="mt-1 text-sm">{settings.ownedTools.length ? settings.ownedTools.join(', ') : 'Nothing stated yet — set your toolbox in Done so the tool gate can check against it.'}</p>
              </div>
            </div>
          )}
        </section>
      )}

      {room === 'done' && (
        <section aria-label="Done" className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className="space-y-4">
            <div className={`${panel} p-4`}>
              <h3 className="text-lg font-extrabold">Finished trays</h3>
              {projects.filter((p) => p.status === 'completed').map(projectTray)}
              {projects.every((p) => p.status !== 'completed') && (
                <p className="mt-2 text-sm text-[color:var(--dw-ink-3)]">Nothing finished yet — a tray lands here when every step is ticked on the server.</p>
              )}
              {project && (
                <div className="mt-4 border-t border-[color:var(--dw-chip)] pt-3">
                  <h4 className="font-bold">Selected: {project.name}</h4>
                  <p className="mt-1 flex flex-wrap gap-2">
                    {project.published ? (
                      <button type="button" disabled={busy} className={btnQuiet}
                        onClick={() => act(() => runRaw('project-unpublish', { projectId: project.id }))
                          .then((r) => r && setNotice('Withdrawn from the remix catalog. Your tray is unchanged.'))}>
                        Unpublish remix
                      </button>
                    ) : (
                      <button type="button" disabled={busy} className={btnQuiet}
                        onClick={() => act(() => runRaw('project-publish', { projectId: project.id }))
                          .then((r) => r && setNotice('Published to the remix catalog — others can fork steps/materials; your tray stays yours.'))}>
                        Publish for remix
                      </button>
                    )}
                    {confirmDelete === project.id ? (
                      <>
                        <button type="button" disabled={busy} className={btnQuiet}
                          onClick={() => act(() => runRaw('project-delete', { projectId: project.id }))
                            .then((r) => { if (r) { setConfirmDelete(''); setNotice(`Project deleted: ${project.name}.`); } })}>
                          Confirm delete tray
                        </button>
                        <button type="button" className={btnLink} onClick={() => setConfirmDelete('')}>Keep</button>
                      </>
                    ) : (
                      <button type="button" className={btnLink} onClick={() => setConfirmDelete(project.id)}>Delete project</button>
                    )}
                  </p>
                  <form className="mt-4" onSubmit={(e) => {
                    e.preventDefault();
                    act(() => runRaw('drawer-calendar', { projectId: project.id, date: calendarDate }))
                      .then((r) => r && setNotice(r.data.confirmed
                        ? r.data.deduped
                          ? 'Already in Calendar for that date and title — no duplicate made. No push reminder is claimed.'
                          : `Build session in Calendar for ${calendarDate}. Server-confirmed and deduped; no push reminder is claimed.`
                        : 'Calendar did not confirm — record-only here. No reminder is claimed.'));
                  }}>
                    <label className={labelCls} htmlFor="build-date">Schedule a build session</label>
                    <span className="mt-1 flex gap-2">
                      <input id="build-date" type="date" required className={inputCls} value={calendarDate}
                        onChange={(e) => setCalendarDate(e.target.value)} />
                      <button type="submit" disabled={busy} className={btnQuiet}>Add to Calendar</button>
                    </span>
                    <span className="mt-1 block text-xs text-[color:var(--dw-ink-3)]">Server-confirmed and deduped by date + title. No push reminder is claimed.</span>
                  </form>
                </div>
              )}
            </div>
            <div className={`${panel} p-4`}>
              <h3 className="text-lg font-extrabold">Remix catalog</h3>
              {(board?.catalog || []).map((c: any) => (
                <p key={c.projectId} className="mt-2 flex flex-wrap items-center gap-2 border-b border-[color:var(--dw-chip)] pb-2 text-sm">
                  <strong>{c.name}</strong>
                  <span className="text-xs text-[color:var(--dw-ink-3)]">{c.category} · {c.difficulty} · {c.stepCount} steps{c.isMine ? ' · yours' : ''}</span>
                  <button type="button" disabled={busy} className={`${btnLink} ml-auto`}
                    onClick={() => act(() => runRaw('project-fork', { projectId: c.projectId }))
                      .then((r) => r && setNotice(`Remixed into your drawer: ${c.name} (remix). Steps start unticked, materials start as need.`))}>
                    Fork into my drawer
                  </button>
                </p>
              ))}
              {(board?.catalog || []).length === 0 && <p className="mt-2 text-sm text-[color:var(--dw-ink-3)]">Catalog is empty — publish a finished tray and it appears here for remix.</p>}
            </div>
          </div>
          <div className="space-y-4">
            <form className={`${panel} p-4`} onSubmit={(e) => {
              e.preventDefault();
              act(() => runRaw('drawer-settings', {
                currency: settingsForm.currency,
                ownedTools: settingsForm.ownedTools.split(',').map((t) => t.trim()).filter(Boolean),
              })).then((r) => r && setNotice(r.data.settings.currency
                ? `Prices shown in ${r.data.settings.currency} — the code you chose; amounts are the ones you entered. Toolbox: ${r.data.settings.ownedTools.join(', ') || 'empty'}.`
                : 'No currency chosen — amounts show as plain entered numbers.'));
            }}>
              <h3 className="text-lg font-extrabold">Drawer settings</h3>
              <label className={`${labelCls} mt-3`} htmlFor="set-currency">Currency code for entered prices (blank = none)</label>
              <input id="set-currency" className={inputCls} value={settingsForm.currency} maxLength={3}
                onChange={(e) => setSettingsForm({ ...settingsForm, currency: e.target.value.toUpperCase() })} placeholder="USD" />
              <label className={`${labelCls} mt-3`} htmlFor="set-tools">Tools you own, comma separated</label>
              <textarea id="set-tools" className={inputCls} rows={2} value={settingsForm.ownedTools}
                onChange={(e) => setSettingsForm({ ...settingsForm, ownedTools: e.target.value })} placeholder="drill, sander, circular saw" />
              <button type="submit" disabled={busy} className={`${btnQuiet} mt-3`}>Save settings</button>
              <p className="mt-2 text-xs text-[color:var(--dw-ink-3)]">As stated by you — the tool gate matches names against this list; nothing is inspected or synced from an inventory.</p>
            </form>
            <div className={`${panel} p-4`}>
              <h3 className="text-lg font-extrabold">Take the drawer with you</h3>
              <span className="mt-3 flex flex-wrap gap-2">
                <button type="button" disabled={busy} className={btnQuiet} onClick={async () => {
                  const r = await act(() => runRaw('drawer-export'), false);
                  if (!r?.data?.content) return;
                  const blob = new Blob([r.data.content], { type: 'application/json' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url; a.download = r.data.filename || 'diy-workbench-drawer.json'; a.click();
                  URL.revokeObjectURL(url);
                }}>Download drawer export</button>
                <label className={`${btnQuiet} cursor-pointer focus-within:ring-2 focus-within:ring-[color:var(--dw-orange)]`}>
                Import projects
                <input ref={importRef} type="file" accept="application/json" className="sr-only" aria-label="Import projects file" disabled={busy}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    try {
                      const parsed = JSON.parse(await file.text());
                      const r = await act(() => runRaw('drawer-import', { projects: parsed.projects || parsed }));
                      if (r) setNotice(`Import: ${r.data.imported} imported, ${r.data.deduped} already in your drawer (deduped by name), ${r.data.rejected.length} rejected${r.data.rejected.length ? ` (${r.data.rejected.join('; ')})` : ''}.`);
                    } catch {
                      setError('That file is not a Workbench Drawer export (JSON with a projects array).');
                    }
                  }} />
                </label>
              </span>
              <p className="mt-2 text-xs text-[color:var(--dw-ink-3)]">Export carries provenance, steps, materials, measurements and settings. Import dedupes by project name and names rejected rows.</p>
            </div>
          </div>
        </section>
      )}

      </motion.div>
      </AnimatePresence>

      <footer className="mt-6 rounded-b-xl px-4 py-3 text-xs text-[color:var(--dw-wood-ink)]"
        style={{ background: 'linear-gradient(180deg,var(--dw-wood-hi),var(--dw-wood-mid))', border: '3px solid var(--dw-wood)', borderTop: 'none' }}>
        <p className="flex flex-wrap gap-x-4 gap-y-1">
          <Link className="font-bold underline" href="/lenses/conkay">Measure in ConKay</Link><span>link only</span>
          <Link className="font-bold underline" href="/lenses/marketplace">Materials in Marketplace</Link><span>link only — nothing bought here</span>
          <Link className="font-bold underline" href="/lenses/trades">Get a quote in Trades</Link><span>handoff in Steps, confirmed + deduped</span>
          <span><strong>Photos on your computer</strong> — step photos by URL only, no upload yet</span>
          <span><strong>Schedule in Calendar</strong> — in Done, confirmed + deduped</span>
        </p>
        <p className="mt-1">
          Not in the drawer yet, named: old library notebook items (projects/tools/materials/instructions/ideas/gallery DTUs),
          workshop and showcase panels — unmounted, records preserved; photo uploads; retailer buy links (record only);
          tool rental/buy price estimates; safety score or clear-to-start verdict; manifest label held for the Home pass.
        </p>
      </footer>
    </div>
  );
}
