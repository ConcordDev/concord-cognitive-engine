'use client';

import { useLensNav } from '@/hooks/useLensNav';
import { useLensCommand } from '@/hooks/useLensCommand';
import { LensShell } from '@/components/lens/LensShell';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { ArxivLabFeed } from '@/components/lab/ArxivLabFeed';
import { ELNWorkbench } from '@/components/lab/ELNWorkbench';
import { LabOrgPanel } from '@/components/lab/LabOrgPanel';
import { useMutation } from '@tanstack/react-query';
import { apiHelpers } from '@/lib/api/client';
import { useUIStore } from '@/store/ui';
import { useLensData, type LensItem } from '@/lib/hooks/use-lens-data';
import { useState, useRef, useCallback } from 'react';
import { motion } from 'framer-motion';
import { FlaskConical, Play, Square, History, Zap, Search, Plus, Trash2, CheckCircle, AlertTriangle, Lightbulb, Microscope, Activity, Loader2, ChevronDown, ChevronRight } from 'lucide-react';
import { useRunArtifact } from '@/lib/hooks/use-lens-artifacts';
import { ErrorState } from '@/components/common/EmptyState';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import { LiveIndicator } from '@/components/lens/LiveIndicator';
import { DTUExportButton } from '@/components/lens/DTUExportButton';
import { RealtimeDataPanel } from '@/components/lens/RealtimeDataPanel';
import { activateOnEnterOrSpace } from '@/lib/a11y/editable-target';

export default function LabLensPage() {
  useLensNav('lab');
  const { latestData: realtimeData, alerts: realtimeAlerts, insights: realtimeInsights, isLive, lastUpdated } = useRealtimeLens('lab');

  const [code, setCode] = useState('');
  const [selectedOrgan, setSelectedOrgan] = useState('abstraction_governor');
  const [showArxivFeed, setShowArxivFeed] = useState(false);
  const codeAreaRef = useRef<HTMLTextAreaElement>(null);

  // Load a previously-run experiment back into the editor.  Letting
  // experiments be dead-end log entries was a real switch-blocker —
  // every notebook tool (Jupyter, Observable) lets you re-run prior
  // cells.  Now we set the code AND the organ to recreate the prior
  // state, then focus the editor so they can tweak and re-run.
  const loadExperiment = useCallback((exp: Record<string, unknown>) => {
    if (typeof exp.code === 'string') setCode(exp.code);
    if (typeof exp.organ === 'string') setSelectedOrgan(exp.organ);
    requestAnimationFrame(() => codeAreaRef.current?.focus());
  }, []);

  const { items: organItems, isLoading, isError: isError, error: error, refetch: refetch } = useLensData<Record<string, unknown>>('lab', 'organ', { seed: [] });
  const organs = organItems.map(i => ({ id: i.id, ...(i.data || {}) })) as unknown as Record<string, unknown>[];

  const { items: experimentItems, isError: isError2, error: error2, refetch: refetch2, create: createExperiment } = useLensData<Record<string, unknown>>('lab', 'experiment', { seed: [] });
  const experiments = experimentItems.map(i => ({ id: i.id, ...(i.data || {}) })) as unknown as Record<string, unknown>[];

  const runAction = useRunArtifact('lab');
  const [actionResult, setActionResult] = useState<Record<string, unknown> | null>(null);
  const [isRunning, setIsRunning] = useState<string | null>(null);
  const handleAction = async (action: string) => {
    const targetId = experimentItems[0]?.id;
    if (!targetId) return;
    setIsRunning(action);
    try {
      const res = await runAction.mutateAsync({ id: targetId, action });
      if (res.ok === false) { setActionResult({ message: `Action failed: ${(res as Record<string, unknown>).error || 'Unknown error'}` }); } else { setActionResult(res.result as Record<string, unknown>); }
    } catch (e) { console.error(`Action ${action} failed:`, e); setActionResult({ message: `Action failed: ${e instanceof Error ? e.message : 'Unknown error'}` }); }
    finally { setIsRunning(null); }
  };

  const runExperiment = useMutation({
    mutationFn: (payload: { code: string; organ: string }) =>
      createExperiment({ title: `experiment-${Date.now()}`, data: { ...payload, ranAt: new Date().toISOString() } }),
    onSuccess: () => {
      refetch2();
    },
    onError: (err) => console.error('runExperiment failed:', err instanceof Error ? err.message : err),
  });

  // Jupyter / Observable idiom: ⌘⏎ runs the cell.  ⌘l focuses the
  // code area, ⌘\ clears it.  Shortcuts are global so they fire even
  // when the cursor is in the code textarea.
  useLensCommand(
    [
      { id: 'run', keys: 'mod+enter', description: 'Run experiment', category: 'actions',
        action: () => { if (code.trim() && !runExperiment.isPending) runExperiment.mutate({ code, organ: selectedOrgan }); }, global: true },
      { id: 'focus-code', keys: 'mod+l', description: 'Focus code editor', category: 'navigation',
        action: () => codeAreaRef.current?.focus(), global: true },
      { id: 'clear-code', keys: 'mod+\\', description: 'Clear code', category: 'actions',
        action: () => setCode(''), global: true },
    ],
    { lensId: 'lab' }
  );


  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-full p-8">
        <div className="text-center space-y-3">
          <div className="w-8 h-8 border-2 border-neon-green border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm text-gray-400">Loading...</p>
        </div>
      </div>
    );
  }

  if (isError || isError2) {
    return (
      <div className="flex items-center justify-center h-full p-8">
        <ErrorState error={error?.message || error2?.message} onRetry={() => { refetch(); refetch2(); }} />
      </div>
    );
  }
  return (
    <LensShell lensId="lab" asMain={false}>

      <DepthBadge lensId="lab" size="sm" className="ml-2" />
    <div data-lens-theme="lab" className="relative min-h-full space-y-6 px-4 pb-28 pt-6 sm:px-6 lg:px-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <h1 className="mt-1 font-vault text-[2.25rem] leading-tight text-zinc-100 sm:text-5xl">Lab</h1>
          <p className="mt-2 max-w-2xl text-[14px] text-lattice-muted">
            Run experiments against the growth organs, keep the notebook and inventory, and explore what could be.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 sm:shrink-0 sm:pt-2">
          <LiveIndicator isLive={isLive} lastUpdated={lastUpdated} compact />
          <DTUExportButton domain="lab" data={realtimeData || {}} compact />
          {realtimeAlerts.length > 0 && (
            <span className="rounded-full bg-yellow-500/10 px-2.5 py-0.5 text-xs text-yellow-400">
              {realtimeAlerts.length} alert{realtimeAlerts.length !== 1 ? 's' : ''}
            </span>
          )}
        </div>
      </div>


      {/* Stats Row */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0 }} className="rounded-2xl border border-white/10 bg-[#111] p-3 flex items-center gap-3">
          <FlaskConical className="w-5 h-5 text-neon-purple" />
          <div><p className="text-lg font-bold">{experiments.length}</p><p className="text-xs text-gray-400">Experiments</p></div>
        </motion.div>
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 }} className="rounded-2xl border border-white/10 bg-[#111] p-3 flex items-center gap-3">
          <Microscope className="w-5 h-5 text-neon-cyan" />
          <div><p className="text-lg font-bold">{organs.length}</p><p className="text-xs text-gray-400">Equipment Count</p></div>
        </motion.div>
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }} className="rounded-2xl border border-white/10 bg-[#111] p-3 flex items-center gap-3">
          <Activity className="w-5 h-5 text-neon-green" />
          <div><p className="text-lg font-bold">{organs.filter((o: Record<string, unknown>) => o.active).length}</p><p className="text-xs text-gray-400">Active Today</p></div>
        </motion.div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Experiment Editor */}
        <div className="lg:col-span-2 rounded-2xl border border-white/10 bg-[#111] p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-neon-purple" />
              Experiment Sandbox
            </h2>
            <select
              value={selectedOrgan}
              onChange={(e) => setSelectedOrgan(e.target.value)}
              className="input-lattice w-auto"
            >
              {organs?.map((organ: Record<string, unknown>) => (
                <option key={organ.name as string} value={organ.name as string}>
                  {String(organ.name)}
                </option>
              ))}
            </select>
          </div>

          <textarea
            ref={codeAreaRef}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="// Write experiment code here…  ⌘⏎ to run · ⌘\ to clear"
            className="input-lattice font-mono text-sm h-64 resize-none"
          />

          <div className="flex gap-2">
            <button
              onClick={() => runExperiment.mutate({ code, organ: selectedOrgan })}
              disabled={runExperiment.isPending}
              className="btn-neon purple flex items-center gap-2"
            >
              <Play className="w-4 h-4" />
              {runExperiment.isPending ? 'Running...' : 'Run Experiment'}
            </button>
            <button
              onClick={() => setCode('')}
              className="btn-neon flex items-center gap-2"
            >
              <Square className="w-4 h-4" />
              Clear
            </button>
          </div>
          {/* FIX-lab-004: Run gave no compute disclosure. The truth for
              this sandbox: Run only RECORDS the experiment (code +
              organ) to the user's lab data — no code executes, so the
              label says exactly that instead of implying a compute
              backend. */}
          <p className="text-[11px] text-lattice-muted" data-testid="lab-compute-disclosure">
            Compute: none. Run records this experiment (code + selected organ) to your lab
            notebook — code is not executed, no GPU or paid compute is used, and there is no cost.
          </p>
        </div>

        {/* Organ Status */}
        <div className="rounded-2xl border border-white/10 bg-[#111] p-4 space-y-4">
          <h2 className="font-semibold flex items-center gap-2">
            <Zap className="w-4 h-4 text-neon-green" />
            Growth Organs
          </h2>
          <div className="space-y-2">
            {organs?.map((organ: Record<string, unknown>) => (
              <div
                key={organ.name as string}
                className={`lens-card cursor-pointer ${
                  selectedOrgan === (organ.name as string) ? 'border-neon-purple' : ''
                }`}
                onClick={() => setSelectedOrgan(organ.name as string)} role="button" tabIndex={0} onKeyDown={activateOnEnterOrSpace}>
                <div className="flex items-center justify-between">
                  <span className="font-medium text-sm">{String(organ.name)}</span>
                  <span
                    className={`text-xs px-2 py-0.5 rounded ${
                      organ.active
                        ? 'bg-neon-green/20 text-neon-green'
                        : 'bg-gray-500/20 text-gray-400'
                    }`}
                  >
                    {organ.active ? 'Active' : 'Dormant'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <RealtimeDataPanel data={realtimeInsights} />

      {/* Multi-user lab roles/permissions (PI / tech / guest tiers) — reuses
          the org/roster substrate (server/lib/world-organizations.js) via
          the additive lab.org-* macros; switches the notebook/inventory
          view into a lab's shared state instead of the personal one. */}
      <section className="space-y-2">
        <LabOrgPanel />
      </section>

      {/* Electronic Lab Notebook + LIMS — Benchling-shaped workbench:
          notebook, reagent inventory, protocol library, plate designer,
          instrument-run import, construct registry, Levey-Jennings QC. */}
      <section className="space-y-2">
        <h2 className="font-semibold flex items-center gap-2">
          <Microscope className="w-4 h-4 text-neon-cyan" />
          Electronic Lab Notebook &amp; LIMS
        </h2>
        <ELNWorkbench />
      </section>

      {/* Adjacent Reality Explorer */}
      <RealityExplorerSection
        handleAction={handleAction}
        isRunning={isRunning}
        experimentItems={experimentItems}
        actionResult={actionResult}
      />

      {/* Experiment History */}
      <div className="rounded-2xl border border-white/10 bg-[#111] p-4">
        <h2 className="font-semibold mb-4 flex items-center gap-2">
          <History className="w-4 h-4 text-neon-blue" />
          Recent Experiments
        </h2>
        <div className="space-y-2">
          {experiments?.length === 0 ? (
            <p className="text-center py-8 text-gray-400">
              No experiments yet. Run your first experiment!
            </p>
          ) : (
            experiments?.map((exp: Record<string, unknown>, index: number) => (
              <motion.button
                key={exp.id as string}
                onClick={() => loadExperiment(exp)}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: index * 0.05 }}
                className="lens-card w-full text-left hover:border-neon-purple/50 transition-colors group"
                title="Click to load this experiment back into the editor"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-sm">{String(exp.organ)}</span>
                  <span className="text-xs text-gray-400 group-hover:text-neon-purple transition-colors">
                    {new Date((exp.timestamp || exp.ranAt) as string).toLocaleString()} · click to load ↺
                  </span>
                </div>
                {exp.code !== undefined && (
                  <pre className="text-xs text-gray-400 mt-2 overflow-auto max-h-16 font-mono">
                    {String(exp.code).slice(0, 200)}{String(exp.code).length > 200 ? '…' : ''}
                  </pre>
                )}
                {exp.result !== undefined && (
                  <pre className="text-xs text-gray-300 mt-2 overflow-auto max-h-24">
                    {String(exp.result)}
                  </pre>
                )}
              </motion.button>
            ))
          )}
        </div>
      </div>
      <section className="mt-6 rounded-2xl border border-white/10 bg-[#111] p-4">
        <button
          type="button"
          onClick={() => setShowArxivFeed(v => !v)}
          className="flex w-full items-center justify-between text-left text-sm font-semibold text-white"
        >
          <span>Lab research (external reference)</span>
          {showArxivFeed ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </button>
        {showArxivFeed && (
          <div className="mt-3">
            <ArxivLabFeed />
          </div>
        )}
      </section>
      <CrossLensRecentsPanel lensId="lab" sinceDays={7} limit={6} hideWhenEmpty className="mt-3" />

      <button
        type="button"
        onClick={() => {
          if (code.trim()) { if (!runExperiment.isPending) runExperiment.mutate({ code, organ: selectedOrgan }); }
          else codeAreaRef.current?.focus();
        }}
        disabled={runExperiment.isPending}
        title="Run experiment (⌘⏎)"
        className="fixed bottom-8 right-8 z-30 inline-flex items-center gap-2 rounded-full bg-teal-400 px-6 py-3.5 text-[15px] font-medium text-black shadow-[0_8px_32px_rgba(45,212,191,0.25)] transition-colors hover:bg-teal-300 disabled:opacity-60"
      >
        {runExperiment.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
        {runExperiment.isPending ? 'Running…' : code.trim() ? 'Run experiment' : 'New experiment'}
      </button>
    </div>
    </LensShell>
  );
}

/* ── Adjacent Reality Explorer Section ──────────────────────────────────── */

interface ExploreConstraint { key: string; min: string; max: string; }

interface RealityExplorerSectionProps {
  handleAction: (action: string) => void;
  isRunning: string | null;
  experimentItems: LensItem<Record<string, unknown>>[];
  actionResult: Record<string, unknown> | null;
}

function RealityExplorerSection({ handleAction, isRunning, experimentItems, actionResult }: RealityExplorerSectionProps) {
  const [domain, setDomain] = useState('');
  const [constraints, setConstraints] = useState<ExploreConstraint[]>([{ key: '', min: '', max: '' }]);
  const [results, setResults] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(false);

  const addConstraint = () => setConstraints([...constraints, { key: '', min: '', max: '' }]);
  const removeConstraint = (idx: number) => setConstraints(constraints.filter((_, i) => i !== idx));
  const updateConstraint = (idx: number, field: keyof ExploreConstraint, value: string) => {
    const updated = [...constraints];
    updated[idx] = { ...updated[idx], [field]: value };
    setConstraints(updated);
  };

  const explore = async () => {
    // FIX-lab-003 (residual leg): the constraint validation below has
    // refused in words since 2026-11-14, but this early return was
    // silent — with constraints filled and no domain, Explore did
    // nothing at all, which is exactly the silence B6's walk recorded
    // (its -1/0 pair is a valid range; the click never reached the
    // validation). Say what is missing, in the panel's own idiom.
    if (!domain.trim()) {
      useUIStore.getState().addToast({ type: 'error', message: 'Give the exploration a domain first — e.g. physics.' });
      return;
    }
    setLoading(true);
    const constraintObj: Record<string, { min: number; max: number }> = {};
    for (const c of constraints) {
      if (!c.key.trim()) continue;
      // FIX-lab-003: a named constraint was silently dropped when one
      // bound was blank, and any numbers at all were sent — NaN
      // poisoned the range and min >= max made the explorer report
      // 'adjacent realities' for a range that cannot vary. Refuse in
      // words, naming the parameter.
      const key = c.key.trim();
      const min = parseFloat(c.min), max = parseFloat(c.max);
      if (c.min.trim() === '' || c.max.trim() === '' || !Number.isFinite(min) || !Number.isFinite(max)) {
        useUIStore.getState().addToast({ type: 'error', message: `Constraint "${key}" needs a numeric min and max.` });
        setLoading(false);
        return;
      }
      if (min >= max) {
        useUIStore.getState().addToast({ type: 'error', message: `Constraint "${key}": min must be less than max.` });
        setLoading(false);
        return;
      }
      constraintObj[key] = { min, max };
    }
    try {
      const resp = await apiHelpers.explore.run(domain, constraintObj);
      setResults(resp.data);
    } catch (e) { console.error('[Lab] Exploration failed:', e); useUIStore.getState().addToast({ type: 'error', message: 'Exploration failed' }); }
    setLoading(false);
  };

  const adjacentRealities = (results as Record<string, unknown>)?.adjacentRealities as Array<{
    configuration: Record<string, unknown>; confidence: number;
    physicsCheck: { valid: boolean }; nextStep: string;
  }> | undefined;

  return (
    <div data-lens-theme="lab" className="rounded-2xl border border-white/10 bg-[#111] p-4 space-y-4">
      <h2 className="font-semibold flex items-center gap-2">
        <Search className="w-4 h-4 text-neon-cyan" />
        Adjacent Reality Explorer
      </h2>
      <p className="text-xs text-gray-400">
        Explore what COULD BE. Define constraints, discover configurations beyond known data.
      </p>

      <div className="flex items-center gap-3">
        <input type="text" value={domain} onChange={(e) => setDomain(e.target.value)}
          placeholder="Domain (e.g., physics)" className="flex-1 input-lattice" />
      </div>

      <div className="space-y-2">
        {constraints.map((c, idx) => (
          <div key={idx} className="flex items-center gap-2">
            <input type="text" value={c.key} onChange={(e) => updateConstraint(idx, 'key', e.target.value)}
              placeholder="parameter" className="flex-1 input-lattice text-sm" />
            <input type="text" value={c.min} onChange={(e) => updateConstraint(idx, 'min', e.target.value)}
              placeholder="min" className="w-20 input-lattice text-sm" />
            <span className="text-gray-400">–</span>
            <input type="text" value={c.max} onChange={(e) => updateConstraint(idx, 'max', e.target.value)}
              placeholder="max" className="w-20 input-lattice text-sm" />
            {constraints.length > 1 && (
              <button onClick={() => removeConstraint(idx)} className="text-gray-400 hover:text-red-400" aria-label="Delete">
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        ))}
        <button onClick={addConstraint} className="text-xs text-neon-cyan flex items-center gap-1 hover:underline focus:outline-none focus:ring-2 focus:ring-amber-500">
          <Plus className="w-3 h-3" /> Add constraint
        </button>
      </div>

      <button onClick={explore} disabled={loading}
        className="btn-neon cyan flex items-center gap-2">
        <FlaskConical className="w-4 h-4" />
        {loading ? 'Exploring...' : 'Explore'}
      </button>

      {adjacentRealities && adjacentRealities.length > 0 && (
        <div className="space-y-2 mt-4">
          <h3 className="text-sm font-medium flex items-center gap-2">
            <Lightbulb className="w-4 h-4 text-yellow-400" />
            {adjacentRealities.length} configurations found
          </h3>
          {adjacentRealities.slice(0, 8).map((cfg, idx) => (
            <div key={idx} className="lens-card text-xs space-y-1">
              <div className="flex items-center justify-between">
                <span className={`font-mono ${cfg.confidence > 0.7 ? 'text-green-400' : cfg.confidence > 0.4 ? 'text-yellow-400' : 'text-red-400'}`}>
                  {(cfg.confidence * 100).toFixed(0)}%
                </span>
                {cfg.physicsCheck.valid
                  ? <span className="text-green-400 flex items-center gap-1"><CheckCircle className="w-3 h-3" /> valid</span>
                  : <span className="text-red-400 flex items-center gap-1"><AlertTriangle className="w-3 h-3" /> violation</span>
                }
              </div>
              <pre className="text-gray-300 bg-black/30 rounded p-1 overflow-x-auto">{JSON.stringify(cfg.configuration, null, 2)}</pre>
              <p className="text-gray-400">{cfg.nextStep}</p>
            </div>
          ))}
        </div>
      )}

      {/* Backend Action Panel */}
      <div className="rounded-2xl border border-white/10 bg-[#111] p-4 space-y-3">
        <h2 className="font-semibold flex items-center gap-2"><FlaskConical className="w-4 h-4 text-neon-green" />Lab Analysis</h2>
        <div className="flex flex-wrap gap-2">
          {['calibrationCurve','qcAnalysis','sampleTracker','experimentDesign'].map((action) => (
            <button key={action} onClick={() => handleAction(action)} disabled={!!isRunning || !experimentItems[0]}
              className="btn-secondary text-sm flex items-center gap-1 disabled:opacity-50">
              {isRunning === action ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
              {action === 'calibrationCurve' ? 'Calibration Curve' : action === 'qcAnalysis' ? 'QC Analysis' : action === 'sampleTracker' ? 'Sample Tracker' : 'Experiment Design'}
            </button>
          ))}
        </div>
        {!experimentItems[0] && <p className="text-xs text-gray-400">Create a lab experiment artifact to run analysis.</p>}
        {actionResult && (
          <div className="bg-lattice-deep rounded-lg p-4 space-y-3 text-sm">
            {'model' in actionResult && 'rSquared' in actionResult && (
              <>
                <div className="font-semibold text-neon-cyan">Calibration Curve — {String(actionResult.model)}</div>
                <div className="text-gray-300 font-mono text-xs">{String(actionResult.equation)}</div>
                <div className="flex gap-4 text-xs">
                  <span>R²: <span className="font-bold text-neon-green">{String(actionResult.rSquared)}</span></span>
                  <span>Fit: <span className="font-bold">{String(actionResult.fitQuality)}</span></span>
                  <span>Range: {String((actionResult.range as Record<string,unknown>)?.min)} – {String((actionResult.range as Record<string,unknown>)?.max)}</span>
                </div>
                {Array.isArray(actionResult.unknownResults) && actionResult.unknownResults.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-xs text-gray-400 font-semibold">Unknown Results:</div>
                    {(actionResult.unknownResults as Record<string,unknown>[]).map((u, i) => (
                      <div key={i} className="text-xs flex gap-3"><span>ID: {String(u.id)}</span><span>Response: {String(u.response)}</span><span>Conc: {String(u.computedConcentration)}</span><span className={u.withinRange ? 'text-neon-green' : 'text-yellow-400'}>{u.withinRange ? 'In range' : 'Extrapolated'}</span></div>
                    ))}
                  </div>
                )}
              </>
            )}
            {'inControl' in actionResult && (
              <>
                <div className="flex items-center gap-2">
                  <span className={`font-semibold ${actionResult.inControl ? 'text-neon-green' : 'text-red-400'}`}>{actionResult.inControl ? 'In Control' : 'Out of Control'}</span>
                  <span className="text-gray-400 text-xs">Violations: {String(actionResult.violationCount)} ({String(actionResult.rejectCount)} rejects)</span>
                </div>
                {actionResult.statistics && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                    {Object.entries(actionResult.statistics as Record<string,unknown>).map(([k,v]) => (
                      <div key={k} className="bg-lattice-surface rounded p-2"><div className="text-gray-400">{k}</div><div className="font-bold">{String(v)}</div></div>
                    ))}
                  </div>
                )}
              </>
            )}
            {'totalSamples' in actionResult && (
              <>
                <div className="font-semibold text-neon-cyan">Sample Tracking — {String(actionResult.totalSamples)} samples</div>
                <div className="flex gap-4 text-xs">
                  <span>Completed: <span className="text-neon-green font-bold">{String(actionResult.completedCount)}</span></span>
                  <span>In progress: <span className="font-bold">{String(actionResult.inProgressCount)}</span></span>
                  <span>Custody compliance: <span className="font-bold">{String(actionResult.custodyCompliance)}%</span></span>
                </div>
                {actionResult.turnaroundStats && (
                  <div className="text-xs text-gray-400">Avg TAT: {String((actionResult.turnaroundStats as Record<string,unknown>).avgHours)}h · Median: {String((actionResult.turnaroundStats as Record<string,unknown>).medianMinutes)}min</div>
                )}
              </>
            )}
            {'designType' in actionResult && (
              <>
                <div className="font-semibold text-neon-cyan">Experiment Design — {String(actionResult.designType)}</div>
                <div className="flex gap-4 text-xs">
                  <span>Runs: <span className="font-bold">{String(actionResult.totalRuns)}</span></span>
                  <span>Replicates: <span className="font-bold">{String(actionResult.replicates)}</span></span>
                </div>
                {actionResult.degreesOfFreedom && (
                  <div className="text-xs text-gray-400">DoF — Total: {String((actionResult.degreesOfFreedom as Record<string,unknown>).total)}, Error: {String((actionResult.degreesOfFreedom as Record<string,unknown>).error)}</div>
                )}
                {actionResult.recommendation && <div className="text-xs text-yellow-400">{String(actionResult.recommendation)}</div>}
              </>
            )}
            {'message' in actionResult && <p className="text-gray-400">{String(actionResult.message)}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
