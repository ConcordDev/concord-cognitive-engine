'use client';

import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { apiHelpers } from '@/lib/api/client';
import { useLensCommand } from '@/hooks/useLensCommand';
import { ErrorState } from '@/components/common/EmptyState';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { RealtimeDataPanel } from '@/components/lens/RealtimeDataPanel';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import {
  Plus, TrendingUp, Award, ArrowRight, BarChart3, Zap, BookOpen,
  Brain, Target, Lightbulb, Puzzle, Sparkles, Waypoints, History, Wand2,
  ThumbsUp, ThumbsDown, Loader2, Trash2, Pencil,
} from 'lucide-react';

interface Strategy {
  id: string;
  name: string;
  domain: string;
  // S-META-1: the success rate (successes / uses) — null until the
  // first outcome, when the card reads "no outcomes yet".
  avgPerformance?: number | null;
  uses?: number;
  successes?: number;
  failures?: number;
  parameters?: {
    learningRate: number;
    explorationRate: number;
    batchSize: number;
    abstractionLevel?: number;
    consolidationThreshold?: number;
  };
}

interface Adaptation {
  strategyId: string;
  strategyName: string;
  adaptations: string[];
  changes?: { parameter: string; from: number; to: number }[];
  triggerPerformance: number;
  triggerSuccessRate?: number;
  outcomesCounted?: number;
  adaptedAt: string;
}

interface CurriculumStep { order: number; title: string; rationale: string }
interface Curriculum {
  id: string;
  topic: string;
  provenance?: string;
  estimatedEffort?: number;
  steps: CurriculumStep[];
  createdAt?: string;
}

export function StrategiesDeskPanel() {
  const { latestData: realtimeData, insights: realtimeInsights, isLive, lastUpdated } = useRealtimeLens('metalearning');
  const queryClient = useQueryClient();
  const [newName, setNewName] = useState('');
  const [newDomain, setNewDomain] = useState('general');
  const [curriculumTopic, setCurriculumTopic] = useState('');
  const [results, setResults] = useState<unknown>(null);
  const [strategySearch, setStrategySearch] = useState('');
  const [strategyTypeFilter, setStrategyTypeFilter] = useState<string>('all');
  const [outcomeBusyId, setOutcomeBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  // Inline edit of one strategy's name/domain (FIX-metalearning-003).
  const [editing, setEditing] = useState<{ id: string; name: string; domain: string } | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [editingCurriculum, setEditingCurriculum] = useState<{ id: string; topic: string } | null>(null);
  const [currEditError, setCurrEditError] = useState<string | null>(null);
  const newNameInputRef = useRef<HTMLInputElement>(null);
  const curriculumInputRef = useRef<HTMLInputElement>(null);
  const strategySearchInputRef = useRef<HTMLInputElement>(null);

  const { data: status, isLoading, isError: isError, error: error, refetch: refetch } = useQuery({
    queryKey: ['metalearning-status'],
    queryFn: () => apiHelpers.metalearning.status().then((r) => r.data),
    refetchInterval: 15000,
  });

  const { data: strategies, isError: isError2, error: error2, refetch: refetch2 } = useQuery({
    queryKey: ['metalearning-strategies'],
    queryFn: () => apiHelpers.metalearning.strategies().then((r) => r.data),
  });

  const { data: best, isError: isError3, error: error3, refetch: refetch3 } = useQuery({
    queryKey: ['metalearning-best'],
    queryFn: () => apiHelpers.metalearning.bestStrategy().then((r) => r.data),
    refetchInterval: 20000,
  });

  const { data: curriculaData } = useQuery({
    queryKey: ['metalearning-curricula'],
    queryFn: () => apiHelpers.metalearning.curricula().then((r) => r.data),
  });
  const savedCurricula: Curriculum[] = useMemo(
    () => (curriculaData as { curricula?: Curriculum[] } | undefined)?.curricula || [],
    [curriculaData],
  );

  const createStrategy = useMutation({
    mutationFn: () => apiHelpers.metalearning.createStrategy({ name: newName, domain: newDomain || 'general' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['metalearning-strategies'] });
      setNewName('');
    },
    onError: (err) => console.error('createStrategy failed:', err instanceof Error ? err.message : err),
  });

  const runCurriculum = useMutation({
    mutationFn: () => apiHelpers.metalearning.curriculum({ topic: curriculumTopic }),
    onSuccess: (res) => {
      setResults((res.data as { curriculum?: Curriculum })?.curriculum || res.data);
      setCurriculumTopic('');
      queryClient.invalidateQueries({ queryKey: ['metalearning-status'] });
      queryClient.invalidateQueries({ queryKey: ['metalearning-curricula'] });
    },
    onError: (err) => console.error('runCurriculum failed:', err instanceof Error ? err.message : err),
  });

  const deleteCurriculumMut = useMutation({
    mutationFn: (curriculumId: string) => apiHelpers.metalearning.deleteCurriculum(curriculumId),
    onSuccess: (res, curriculumId) => {
      const data = res.data as { ok?: boolean; error?: string } | undefined;
      if (data?.ok === false) {
        setResults({ error: data.error || 'That curriculum could not be deleted.' });
        return;
      }
      // The row vanishing from Saved curricula is the receipt; if the
      // deleted curriculum is the one on display, clear the display.
      setResults((prev: unknown) => ((prev as { id?: string } | null)?.id === curriculumId ? null : prev));
      queryClient.invalidateQueries({ queryKey: ['metalearning-curricula'] });
      queryClient.invalidateQueries({ queryKey: ['metalearning-status'] });
    },
    onError: (err) => setResults({ error: err instanceof Error ? err.message : 'That curriculum could not be deleted.' }),
  });

  const updateCurriculumMut = useMutation({
    mutationFn: (e: { id: string; topic: string }) => apiHelpers.metalearning.updateCurriculum(e.id, { topic: e.topic }),
    onSuccess: (res: { data: unknown }) => {
      // A refusal (not yours, empty topic) arrives as a 200 with ok:false: keep the form open with the server's words.
      const data = res.data as { ok?: boolean; error?: string } | undefined;
      if (data?.ok === false) { setCurrEditError(data.error || 'That curriculum could not be saved.'); return; }
      setEditingCurriculum(null);
      setCurrEditError(null);
      queryClient.invalidateQueries({ queryKey: ['metalearning-curricula'] });
    },
    onError: (err) => setCurrEditError(err instanceof Error ? err.message : 'That curriculum could not be saved.'),
  });

  const recordOutcome = useMutation({
    mutationFn: ({ strategyId, success }: { strategyId: string; success: boolean }) =>
      apiHelpers.metalearning.recordOutcome(strategyId, { success }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['metalearning-strategies'] });
      queryClient.invalidateQueries({ queryKey: ['metalearning-adaptations'] });
      queryClient.invalidateQueries({ queryKey: ['metalearning-status'] });
      queryClient.invalidateQueries({ queryKey: ['metalearning-best'] });
    },
    onSettled: () => setOutcomeBusyId(null),
  });

  const adaptStrategyMut = useMutation({
    mutationFn: (strategyId: string) => apiHelpers.metalearning.adaptStrategy(strategyId),
    onSuccess: (res) => {
      // The pass's receipt — changes made, or the reason none were —
      // renders in the Results panel instead of vanishing (S-META-3).
      setResults(res.data);
      queryClient.invalidateQueries({ queryKey: ['metalearning-strategies'] });
      queryClient.invalidateQueries({ queryKey: ['metalearning-adaptations'] });
      queryClient.invalidateQueries({ queryKey: ['metalearning-best'] });
    },
    onSettled: () => setOutcomeBusyId(null),
  });

  const updateStrategyMut = useMutation({
    mutationFn: (e: { id: string; name: string; domain: string }) => apiHelpers.metalearning.updateStrategy(e.id, { name: e.name, domain: e.domain }),
    onSuccess: (res) => {
      // A refusal (not yours, empty name) arrives as a 200 with ok:false: keep the form open with the server's words.
      const data = res.data as { ok?: boolean; error?: string } | undefined;
      if (data?.ok === false) { setEditError(data.error || 'That strategy could not be saved.'); return; }
      setEditing(null);
      setEditError(null);
      queryClient.invalidateQueries({ queryKey: ['metalearning-strategies'] });
      queryClient.invalidateQueries({ queryKey: ['metalearning-best'] });
    },
    onError: (err) => setEditError(err instanceof Error ? err.message : 'That strategy could not be saved.'),
  });

  const deleteStrategyMut = useMutation({
    mutationFn: (strategyId: string) => apiHelpers.metalearning.deleteStrategy(strategyId),
    onSuccess: (res) => {
      // The route answers 200 with the macro's body, so a refusal
      // (not yours / ownerless corpus) resolves here with ok:false —
      // surface it in the Results panel like the curriculum leg does,
      // and keep the confirm armed; only a real delete closes it.
      const data = res.data as { ok?: boolean; error?: string } | undefined;
      if (data?.ok === false) {
        setResults({ error: data.error || 'That strategy could not be deleted.' });
        return;
      }
      setConfirmDeleteId(null);
      queryClient.invalidateQueries({ queryKey: ['metalearning-strategies'] });
      queryClient.invalidateQueries({ queryKey: ['metalearning-status'] });
      queryClient.invalidateQueries({ queryKey: ['metalearning-best'] });
      queryClient.invalidateQueries({ queryKey: ['metalearning-adaptations'] });
    },
    onError: (err) => setResults({ error: err instanceof Error ? err.message : 'That strategy could not be deleted.' }),
  });

  const { data: adaptationsData } = useQuery({
    queryKey: ['metalearning-adaptations'],
    queryFn: () => apiHelpers.metalearning.adaptations().then((r) => r.data),
    refetchInterval: 20000,
  });
  const adaptationLog: Adaptation[] = adaptationsData?.adaptations || [];

  const strategyList: Strategy[] = useMemo(() => strategies?.strategies || strategies || [], [strategies]);
  const statusInfo = status?.status || status || {};
  const bestStrategy = best?.strategy || best || null;

  const visibleStrategies = useMemo(() => {
    let arr = strategyList;
    if (strategyTypeFilter !== 'all') arr = arr.filter((s) => s.domain === strategyTypeFilter);
    const q = strategySearch.trim().toLowerCase();
    if (q) arr = arr.filter((s) => (s.name || '').toLowerCase().includes(q));
    return arr;
  }, [strategyList, strategySearch, strategyTypeFilter]);

  const strategyTypes = useMemo(() => {
    const set = new Set<string>();
    strategyList.forEach((s) => set.add(s.domain));
    return Array.from(set);
  }, [strategyList]);

  useLensCommand(
    [
      { id: 'focus-search', keys: '/', description: 'Search strategies', category: 'navigation', action: () => strategySearchInputRef.current?.focus() },
      { id: 'new-strategy', keys: 'n', description: 'New strategy', category: 'actions', action: () => newNameInputRef.current?.focus() },
      { id: 'focus-curriculum', keys: 'c', description: 'Curriculum topic', category: 'actions', action: () => curriculumInputRef.current?.focus() },
      { id: 'create-strategy', keys: 'mod+enter', description: 'Create strategy', category: 'actions', action: () => { if (newName.trim() && !createStrategy.isPending) createStrategy.mutate(); }, global: true },
    ],
    { lensId: 'metalearning' },
  );

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-full p-8">
        <div className="text-center space-y-3">
          <div className="w-8 h-8 border-2 border-neon-cyan border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm text-gray-400">Loading...</p>
        </div>
      </div>
    );
  }

  if (isError || isError2 || isError3) {
    return (
      <div className="flex items-center justify-center h-full p-8">
        <ErrorState error={error?.message || error2?.message || error3?.message} onRetry={() => { refetch(); refetch2(); refetch3(); }} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="lens-card">
          <Sparkles className="w-5 h-5 text-neon-purple mb-2" />
          <p className="text-2xl font-bold">{strategyList.length}</p>
          <p className="text-sm text-gray-400">Strategies</p>
        </div>
        <div className="lens-card">
          <Waypoints className="w-5 h-5 text-neon-cyan mb-2" />
          <p className="text-2xl font-bold">{(() => { const rated = strategyList.filter((st) => st.avgPerformance != null); return rated.length > 0 ? `${(rated.reduce((sum, st) => sum + (st.avgPerformance as number), 0) / rated.length * 100).toFixed(0)}%` : '—'; })()}</p>
          <p className="text-sm text-gray-400">Avg Success Rate</p>
        </div>
        <div className="lens-card">
          <Brain className="w-5 h-5 text-neon-green mb-2" />
          <p className="text-2xl font-bold">{strategyList.reduce((s, st) => s + (st.uses || 0), 0)}</p>
          <p className="text-sm text-gray-400">Recorded Outcomes</p>
        </div>
        <div className="lens-card">
          <TrendingUp className="w-5 h-5 text-yellow-400 mb-2" />
          <p className="text-2xl font-bold">{statusInfo.adaptations || 0}</p>
          <p className="text-sm text-gray-400">Adaptations</p>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="lens-card">
          <Award className="w-5 h-5 text-neon-yellow mb-2" />
          <p className="text-lg font-bold truncate">
            {bestStrategy ? bestStrategy.name || '—' : '—'}
          </p>
          <p className="text-sm text-gray-400">Best Strategy{bestStrategy?.domain ? ` · ${bestStrategy.domain}` : ''}</p>
        </div>
        <div className="lens-card">
          <BookOpen className="w-5 h-5 text-neon-cyan mb-2" />
          <p className="text-2xl font-bold">{statusInfo.curriculums || 0}</p>
          <p className="text-sm text-gray-400">Curricula Generated</p>
        </div>
        <div className="lens-card">
          <Puzzle className="w-5 h-5 text-neon-purple mb-2" />
          <p className="text-2xl font-bold">{statusInfo.performance || 0}</p>
          <p className="text-sm text-gray-400">Outcomes Logged</p>
        </div>
        <div className="lens-card">
          <History className="w-5 h-5 text-neon-green mb-2" />
          <p className="text-2xl font-bold">{adaptationLog.length}</p>
          <p className="text-sm text-gray-400">Adaptation Events</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="panel p-4 space-y-3">
          <h2 className="font-semibold flex items-center gap-2">
            <Plus className="w-4 h-4 text-neon-purple" /> New Strategy
          </h2>
          <input
            ref={newNameInputRef}
            type="text" value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && newName.trim() && !createStrategy.isPending) { e.preventDefault(); createStrategy.mutate(); } }}
            placeholder="Strategy name…  ⌘⏎ creates"
            className="input-lattice w-full placeholder:text-gray-400"
          />
          <input
            type="text" value={newDomain}
            onChange={(e) => setNewDomain(e.target.value)}
            placeholder="Subject domain…  e.g. math, language, general"
            className="input-lattice w-full text-sm placeholder:text-gray-400"
          />
          <p className="text-[11px] text-gray-400 -mt-1">
            Domain groups strategies for best-strategy lookup — the server tunes
            learning rate / exploration / batch size per strategy as outcomes come in.
          </p>
          <button
            onClick={() => createStrategy.mutate()}
            disabled={!newName || createStrategy.isPending}
            className="btn-neon purple w-full"
          >
            {createStrategy.isPending ? 'Creating...' : 'Create Strategy'}
          </button>

          <div className="border-t border-lattice-border pt-3 mt-3">
            <h3 className="text-sm font-medium mb-2 flex items-center gap-2">
              <Zap className="w-3 h-3 text-neon-cyan" /> Curriculum
            </h3>
            <input
              ref={curriculumInputRef}
              type="text" value={curriculumTopic}
              onChange={(e) => setCurriculumTopic(e.target.value)}
              placeholder="Topic to learn…"
              className="input-lattice w-full placeholder:text-gray-400"
            />
            <button
              onClick={() => runCurriculum.mutate()}
              disabled={!curriculumTopic || runCurriculum.isPending}
              className="btn-neon w-full mt-2"
            >
              {runCurriculum.isPending ? 'Generating...' : 'Generate Curriculum'}
            </button>
          </div>
        </div>

        <div className="panel p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-semibold flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-neon-blue" /> Strategies
              {(strategySearch || strategyTypeFilter !== 'all') && (
                <span className="text-xs text-gray-400 font-normal">
                  ({visibleStrategies.length} of {strategyList.length})
                </span>
              )}
            </h2>
          </div>
          <div className="space-y-2 mb-3">
            <input
              ref={strategySearchInputRef}
              type="text"
              value={strategySearch}
              onChange={(e) => setStrategySearch(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') { setStrategySearch(''); strategySearchInputRef.current?.blur(); } }}
              placeholder="Filter by name…  / focuses"
              className="input-lattice w-full text-sm placeholder:text-gray-400"
            />
            {strategyTypes.length > 1 && (
              <div className="flex gap-1 flex-wrap text-xs">
                <button
                  onClick={() => setStrategyTypeFilter('all')}
                  className={`px-2 py-0.5 rounded transition-colors ${
                    strategyTypeFilter === 'all'
                      ? 'bg-neon-purple/20 text-neon-purple-bright border border-neon-purple/40'
                      : 'bg-white/5 text-gray-400 border border-white/10 hover:text-white'
                  }`}
                >
                  all
                </button>
                {strategyTypes.map((t) => (
                  <button
                    key={t}
                    onClick={() => setStrategyTypeFilter(t)}
                    className={`px-2 py-0.5 rounded transition-colors ${
                      strategyTypeFilter === t
                        ? 'bg-neon-purple/20 text-neon-purple-bright border border-neon-purple/40'
                        : 'bg-white/5 text-gray-400 border border-white/10 hover:text-white'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="space-y-2 max-h-96 overflow-y-auto">
            {visibleStrategies.map((s, index) => (
              <motion.div key={s.id} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.05 }} className="lens-card">
                {editing?.id === s.id ? (
                  <form
                    className="grid gap-2"
                    onSubmit={(e) => { e.preventDefault(); updateStrategyMut.mutate(editing); }}
                    aria-label={`Edit strategy ${s.name}`}
                  >
                    <label className="text-[11px] text-gray-400">
                      Strategy name
                      <input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                        className="mt-0.5 w-full rounded bg-lattice-deep border border-white/10 px-2 py-1 text-sm text-white" autoFocus />
                    </label>
                    <label className="text-[11px] text-gray-400">
                      Subject domain
                      <input value={editing.domain} onChange={(e) => setEditing({ ...editing, domain: e.target.value })}
                        className="mt-0.5 w-full rounded bg-lattice-deep border border-white/10 px-2 py-1 text-sm text-white" />
                    </label>
                    {editError && <p role="alert" className="text-[11px] text-red-400">{editError}</p>}
                    <div className="flex gap-2">
                      <button type="submit" disabled={updateStrategyMut.isPending} className="px-2 py-1 rounded text-[11px] bg-neon-purple/20 text-neon-purple-bright border border-neon-purple/40 disabled:opacity-40">
                        {updateStrategyMut.isPending ? 'Saving…' : 'Save strategy'}
                      </button>
                      <button type="button" onClick={() => { setEditing(null); setEditError(null); }} className="px-2 py-1 rounded text-[11px] text-gray-400 border border-white/10">Cancel</button>
                    </div>
                  </form>
                ) : (
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-sm">{s.name}</span>
                    <span className="text-xs px-2 py-0.5 rounded bg-lattice-surface text-gray-400">{s.domain}</span>
                  </div>
                )}
                {s.avgPerformance != null ? (
                  <div className="mt-2">
                    <div className="h-1.5 bg-lattice-deep rounded-full overflow-hidden">
                      <div className="h-full bg-neon-green" style={{ width: `${Math.round(s.avgPerformance * 100)}%` }} />
                    </div>
                    <p className="text-xs text-gray-400 mt-1">
                      {(s.avgPerformance * 100).toFixed(0)}% success rate · {s.successes ?? 0} of {s.uses || 0} outcomes
                    </p>
                  </div>
                ) : (
                  <p className="text-xs text-gray-400 mt-2">No outcomes yet — record a success or failure and this card will show its success rate.</p>
                )}
                {s.parameters && (
                  <p className="text-[11px] text-gray-400 mt-1">
                    Learning rate {s.parameters.learningRate.toFixed(2)} · Exploration {s.parameters.explorationRate.toFixed(2)} · Batch {s.parameters.batchSize}
                  </p>
                )}
                <div className="mt-2 flex items-center gap-1.5">
                  <button
                    onClick={() => { setOutcomeBusyId(s.id); recordOutcome.mutate({ strategyId: s.id, success: true }); }}
                    disabled={outcomeBusyId === s.id}
                    title="Record a successful outcome for this strategy"
                    className="flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-neon-green/10 text-neon-green border border-neon-green/20 hover:bg-neon-green/20 disabled:opacity-40"
                  >
                    <ThumbsUp className="w-3 h-3" /> Success
                  </button>
                  <button
                    onClick={() => { setOutcomeBusyId(s.id); recordOutcome.mutate({ strategyId: s.id, success: false }); }}
                    disabled={outcomeBusyId === s.id}
                    title="Record a failed outcome for this strategy"
                    className="flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-red-400/10 text-red-400 border border-red-400/20 hover:bg-red-400/20 disabled:opacity-40"
                  >
                    <ThumbsDown className="w-3 h-3" /> Failure
                  </button>
                  <button
                    onClick={() => { setOutcomeBusyId(s.id); adaptStrategyMut.mutate(s.id); }}
                    disabled={outcomeBusyId === s.id}
                    title="Force an adaptation pass now based on recent outcomes"
                    className="flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-neon-purple/10 text-neon-purple-bright border border-neon-purple/20 hover:bg-neon-purple/20 disabled:opacity-40 ml-auto"
                  >
                    {outcomeBusyId === s.id && adaptStrategyMut.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : <Wand2 className="w-3 h-3" />} Adapt
                  </button>
                  <button
                    onClick={() => { setEditError(null); setEditing({ id: s.id, name: s.name, domain: s.domain }); }}
                    className="p-1 rounded text-gray-400 hover:text-white transition-colors"
                    title="Edit strategy"
                    aria-label={`Edit strategy ${s.name}`}
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  {confirmDeleteId === s.id ? (
                    <button
                      onClick={() => deleteStrategyMut.mutate(s.id)}
                      disabled={deleteStrategyMut.isPending}
                      className="px-2 py-1 rounded text-[11px] bg-red-500/25 hover:bg-red-500/35 text-red-300 transition-colors"
                      title="Confirm delete — the strategy and its outcome history are removed"
                    >
                      Delete?
                    </button>
                  ) : (
                    <button
                      onClick={() => setConfirmDeleteId(s.id)}
                      className="p-1 rounded text-gray-400 hover:text-red-400 transition-colors"
                      title="Delete strategy"
                      aria-label={`Delete strategy ${s.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </motion.div>
            ))}
            {strategyList.length === 0 && (
              <p className="text-center py-4 text-gray-400 text-sm">No strategies yet</p>
            )}
            {strategyList.length > 0 && visibleStrategies.length === 0 && (
              <p className="text-center py-4 text-gray-400 text-sm">No matches</p>
            )}
          </div>
        </div>

        <div className="panel p-4">
          <h2 className="font-semibold mb-3 flex items-center gap-2">
            <ArrowRight className="w-4 h-4 text-neon-green" /> Results
          </h2>
          {results == null ? (
            <p className="text-center py-12 text-gray-400 text-sm">
              Generate a curriculum or adapt a strategy to see results
            </p>
          ) : (() => {
            const r = results as Record<string, unknown>;
            if (Array.isArray(r.steps)) {
              const c = r as unknown as Curriculum;
              return (
                <div className="space-y-2">
                  <p className="text-sm font-medium text-gray-200">Curriculum — {c.topic}</p>
                  {!!c.provenance && <p className="text-xs text-gray-400">{c.provenance}</p>}
                  {c.steps.length === 0 ? (
                    <p className="text-xs text-yellow-400/90">No corpus material matched this topic yet — the curriculum is empty rather than filled with unrelated steps.</p>
                  ) : (
                    <ol className="space-y-1.5">
                      {c.steps.map((step) => (
                        <li key={step.order} className="text-xs text-gray-300">
                          <span className="text-neon-cyan font-mono mr-1.5">{step.order}.</span>
                          <span className="text-gray-100">{step.title}</span>
                          <span className="text-gray-400"> — {step.rationale}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                  {typeof c.estimatedEffort === 'number' && c.steps.length > 0 && (
                    <p className="text-[11px] text-gray-400">Estimated effort: {c.estimatedEffort.toFixed(1)}h across {c.steps.length} steps</p>
                  )}
                </div>
              );
            }
            if (typeof r.message === 'string' || Array.isArray(r.changes)) {
              const changes = (r.changes as { parameter: string; from: number; to: number }[] | undefined) || [];
              return (
                <div className="space-y-2">
                  <p className="text-sm font-medium text-gray-200">
                    {r.adapted ? 'Adaptation applied' : 'Adaptation pass — no change'}
                    {typeof r.outcomesCounted === 'number' ? <span className="text-gray-400 font-normal"> · read over {String(r.outcomesCounted)} recent outcomes</span> : null}
                  </p>
                  {changes.length > 0 && (
                    <ul className="space-y-0.5">
                      {changes.map((ch, i) => (
                        <li key={i} className="text-xs text-gray-300">
                          <span className="capitalize">{ch.parameter.replace(/([A-Z])/g, ' $1').toLowerCase()}</span>: {String(ch.from)} → {String(ch.to)}
                        </li>
                      ))}
                    </ul>
                  )}
                  {typeof r.message === 'string' && <p className="text-xs text-gray-400">{r.message}</p>}
                </div>
              );
            }
            return <p className="text-xs text-gray-400">{typeof r.error === 'string' ? r.error : 'Done.'}</p>;
          })()}
          {savedCurricula.length > 0 && (
            <div className="mt-4 border-t border-white/5 pt-3">
              <p className="text-xs text-gray-400 uppercase tracking-wide mb-2">Saved curricula</p>
              <div className="space-y-1">
                {savedCurricula.map((c) => (
                  <div key={c.id} className="flex items-center gap-1">
                    {editingCurriculum?.id === c.id ? (
                      <form
                        className="flex-1 grid gap-1.5 px-1 py-1"
                        onSubmit={(e) => { e.preventDefault(); updateCurriculumMut.mutate(editingCurriculum); }}
                        aria-label={`Edit curriculum ${c.topic}`}
                      >
                        <label className="text-[11px] text-gray-400">
                          Curriculum topic
                          <input value={editingCurriculum.topic} onChange={(e) => setEditingCurriculum({ ...editingCurriculum, topic: e.target.value })}
                            className="mt-0.5 w-full rounded bg-lattice-deep border border-white/10 px-2 py-1 text-xs text-white" autoFocus />
                        </label>
                        {currEditError && <p role="alert" className="text-[11px] text-red-400">{currEditError}</p>}
                        <div className="flex gap-2">
                          <button type="submit" disabled={updateCurriculumMut.isPending} className="px-2 py-1 rounded text-[11px] bg-neon-purple/20 text-neon-purple-bright border border-neon-purple/40 disabled:opacity-40">
                            {updateCurriculumMut.isPending ? 'Saving…' : 'Save curriculum'}
                          </button>
                          <button type="button" onClick={() => { setEditingCurriculum(null); setCurrEditError(null); }} className="px-2 py-1 rounded text-[11px] text-gray-400 border border-white/10">Cancel</button>
                        </div>
                      </form>
                    ) : (
                      <>
                        <button
                          onClick={() => setResults(c)}
                          className="flex-1 text-left text-xs text-gray-300 hover:text-white px-2 py-1 rounded hover:bg-white/5 transition-colors"
                        >
                          {c.topic} <span className="text-gray-400">· {c.steps.length} steps{c.createdAt ? ` · ${new Date(c.createdAt).toLocaleDateString()}` : ''}</span>
                        </button>
                        <button
                          onClick={() => { setCurrEditError(null); setEditingCurriculum({ id: c.id, topic: c.topic }); }}
                          className="p-1 rounded text-gray-400 hover:text-white transition-colors"
                          title="Edit curriculum"
                          aria-label={`Edit curriculum ${c.topic}`}
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                      </>
                    )}
                    <StickyDeleteConfirm
                      onConfirm={() => deleteCurriculumMut.mutate(c.id)}
                      disabled={deleteCurriculumMut.isPending}
                      className="text-rose-400 px-1"
                      armLabel={<Trash2 className="w-3 h-3" />}
                      confirmLabel={`Delete “${c.topic}”?`}
                      armAriaLabel={`Delete curriculum ${c.topic}`}
                      confirmAriaLabel={`Confirm delete curriculum ${c.topic}`}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {realtimeData && (
          <RealtimeDataPanel
            domain="metalearning"
            data={realtimeData}
            isLive={isLive}
            lastUpdated={lastUpdated}
            insights={realtimeInsights}
            compact
          />
        )}
      </div>

      <div className="panel p-4">
        <h2 className="font-semibold mb-3 flex items-center gap-2">
          <History className="w-4 h-4 text-neon-purple" /> Adaptation Log
        </h2>
        {adaptationLog.length === 0 ? (
          <p className="text-center py-6 text-gray-400 text-sm">
            No adaptations yet. Adaptation is checked once a strategy has 5+ outcomes, and fires when recent performance leaves the healthy band — below 0.40 average, or above 0.70 with a success rate over 80%. Click Adapt on a strategy to run a pass now and see its receipt.
          </p>
        ) : (
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {adaptationLog.slice().reverse().map((a, i) => (
              <div key={`${a.strategyId}-${a.adaptedAt}-${i}`} className="bg-lattice-deep rounded-lg p-3 border border-white/5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-neon-cyan">{a.strategyName}</span>
                  <span className="text-gray-400">{new Date(a.adaptedAt).toLocaleString()}</span>
                </div>
                <p className="text-[11px] text-gray-400 mt-0.5">
                  Trigger performance: {(a.triggerPerformance * 100).toFixed(0)}%
                  {typeof a.triggerSuccessRate === 'number' ? ` · success rate ${(a.triggerSuccessRate * 100).toFixed(0)}%` : ''}
                  {typeof a.outcomesCounted === 'number' ? ` · over ${a.outcomesCounted} outcomes` : ''}
                </p>
                <ul className="mt-1.5 space-y-0.5">
                  {a.adaptations.map((change, j) => (
                    <li key={j} className="text-xs text-gray-300 flex items-start gap-1.5">
                      <span className="text-neon-purple">·</span> {change}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="panel p-4">
        <h2 className="font-semibold mb-4 flex items-center gap-2">
          <Brain className="w-4 h-4 text-neon-cyan" />
          Learning Strategy Dashboard
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
          <div className="bg-lattice-deep rounded-lg p-4 border border-white/5">
            <div className="flex items-center gap-2 mb-2">
              <Target className="w-4 h-4 text-neon-purple" />
              <h3 className="text-sm font-semibold">Active Strategy</h3>
            </div>
            <p className="text-lg font-bold text-neon-cyan">
              {bestStrategy?.name || 'None Selected'}
            </p>
            <p className="text-xs text-gray-400 mt-1">
              {bestStrategy ? `${bestStrategy.domain} domain` : 'No strategy active — Best needs a strategy with 3+ outcomes'}
            </p>
            {bestStrategy?.avgPerformance != null && (
              <div className="mt-2">
                <div className="h-1.5 bg-lattice-void rounded-full overflow-hidden">
                  <div className="h-full bg-neon-green rounded-full" style={{ width: `${(bestStrategy.avgPerformance as number) * 100}%` }} />
                </div>
                <p className="text-[10px] text-gray-400 mt-1">{((bestStrategy.avgPerformance as number) * 100).toFixed(0)}% success rate</p>
              </div>
            )}
          </div>

          <div className="bg-lattice-deep rounded-lg p-4 border border-white/5">
            <div className="flex items-center gap-2 mb-2">
              <TrendingUp className="w-4 h-4 text-neon-green" />
              <h3 className="text-sm font-semibold">Learning Velocity</h3>
            </div>
            <p className="text-lg font-bold text-neon-green">
              {statusInfo.adaptations || 0}
            </p>
            <p className="text-xs text-gray-400 mt-1">adaptations this cycle</p>
            <div className="mt-2 flex items-center gap-1 text-xs text-neon-cyan">
              <Brain className="w-3 h-3" />
              <span>{strategyList.length} strategies tracked</span>
            </div>
          </div>

          <div className="bg-lattice-deep rounded-lg p-4 border border-white/5">
            <div className="flex items-center gap-2 mb-2">
              <Lightbulb className="w-4 h-4 text-neon-cyan" />
              <h3 className="text-sm font-semibold">Insight Generation</h3>
            </div>
            <p className="text-lg font-bold text-neon-cyan">
              {statusInfo.curriculums || 0}
            </p>
            <p className="text-xs text-gray-400 mt-1">curricula generated</p>
            <div className="mt-2 flex items-center gap-1 text-xs text-neon-purple">
              <Puzzle className="w-3 h-3" />
              <span>{strategyList.length} strategies available</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
