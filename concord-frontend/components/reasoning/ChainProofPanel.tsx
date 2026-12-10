'use client';

/**
 * Linear proof construction — premise → justified step → conclusion.
 * Wires the family-#3 chain engine via /api/reasoning/chains* (apiHelpers.reasoning).
 * Domain actions (validate_logic / check_fallacies / assess_strength) run against
 * the selected chain's live trace — one call site each.
 *
 * The actions are stateless over the caller's params, so they run
 * through /api/lens/run directly (FIX-reasoning-001): they used to run
 * against a synced 'chain' DTU artifact that only this panel's seed
 * effect ever created — when it had not landed yet (or had failed),
 * every action handler silently returned and Assess Strength showed
 * no result at all. The seed effect is gone with the dependency; no
 * other surface consumes 'chain' artifacts.
 */

import { useCallback, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Workflow, ArrowRight, CheckCircle2, AlertTriangle, Zap, Loader2, Search, Trash2,
} from 'lucide-react';
import { apiHelpers, lensRun } from '@/lib/api/client';
import { ds } from '@/lib/design-system';
import { cn } from '@/lib/utils';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';

type ChainType = 'deductive' | 'inductive' | 'abductive' | 'analogical' | 'causal' | 'modal';

interface Chain {
  id: string;
  ownerId?: string | null;
  question: string;
  type?: string;
  steps?: string[];
  conclusion?: { statement?: string; confidence?: number } | null;
  status?: string;
  createdAt?: string;
}

const CHAIN_TYPES: { value: ChainType; label: string; description: string }[] = [
  { value: 'deductive', label: 'Deductive', description: 'Conclusion necessarily follows from premises' },
  { value: 'inductive', label: 'Inductive', description: 'Conclusion is probable given the evidence' },
  { value: 'abductive', label: 'Abductive', description: 'Best explanation for observed facts' },
  { value: 'analogical', label: 'Analogical', description: 'Reasoning by similarity to known cases' },
  { value: 'causal', label: 'Causal', description: 'Establishing cause-and-effect relationships' },
  { value: 'modal', label: 'Modal', description: 'Reasoning about possibility and necessity' },
];

export function ChainProofPanel() {
  const queryClient = useQueryClient();
  const [newPremise, setNewPremise] = useState('');
  const [chainType, setChainType] = useState<ChainType>('deductive');
  const [selectedChain, setSelectedChain] = useState<string | null>(null);
  const [newStep, setNewStep] = useState('');
  const [newStepJustification, setNewStepJustification] = useState('');
  const [newConclusionStatement, setNewConclusionStatement] = useState('');
  const [domainActionResult, setDomainActionResult] = useState<Record<string, unknown> | null>(null);
  const [actionRunning, setActionRunning] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingChain, setDeletingChain] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // FIX-reasoning-005 (chain-delete leg): the Chains surface creates and
  // lists chains but offered no delete control. The control renders only
  // on the caller's own chains; the server enforces the same scope.
  const { data: whoamiData } = useQuery({
    queryKey: ['auth-whoami'],
    queryFn: () => lensRun('auth', 'whoami', {}).then((r) => r.data),
  });
  const myUserId = (whoamiData?.result as { actor?: { userId?: string } } | undefined)?.actor?.userId || null;

  const handleDeleteChain = useCallback(async (chainId: string) => {
    setDeletingChain(true); setDeleteError(null);
    try {
      const r = await apiHelpers.reasoning.remove(chainId);
      const out = r.data as { ok?: boolean; error?: string };
      if (out?.ok) {
        if (selectedChain === chainId) setSelectedChain(null);
        setConfirmDeleteId(null);
        queryClient.invalidateQueries({ queryKey: ['reasoning-chains'] });
      } else {
        setDeleteError(`Delete failed: ${out?.error || 'Unknown error'}`);
      }
    } catch (e) {
      setDeleteError(`Delete failed: ${e instanceof Error ? e.message : 'Unknown error'}`);
    } finally {
      setDeletingChain(false);
    }
  }, [selectedChain, queryClient]);

  const { data: chainsData, isError: isError2, error: error2, refetch: refetch2, isLoading: chainsLoading } = useQuery({
    queryKey: ['reasoning-chains'],
    queryFn: () => apiHelpers.reasoning.list().then((r) => r.data),
    refetchInterval: 10000,
  });

  const { data: traceData, isError: isError4, error: error4, refetch: refetch4 } = useQuery({
    queryKey: ['reasoning-trace', selectedChain],
    queryFn: () => selectedChain ? apiHelpers.reasoning.trace(selectedChain).then((r) => r.data) : null,
    enabled: !!selectedChain,
  });

  const chains: Chain[] = chainsData?.chains || chainsData || [];
  const trace: Record<string, unknown> = useMemo(
    () => traceData?.trace || traceData || {},
    [traceData],
  );

  const chainPremises = useMemo(() => {
    const stepsArr = (trace?.steps as Record<string, unknown>[] | undefined) || [];
    return stepsArr.map((s) => String(s.conclusion || '')).filter(Boolean);
  }, [trace]);
  const chainConclusionText = useMemo(() => {
    const c = (trace?.conclusion as { statement?: string } | null) || null;
    if (c?.statement) return c.statement;
    return chainPremises.length ? chainPremises[chainPremises.length - 1] : '';
  }, [trace, chainPremises]);

  const createChain = useMutation({
    mutationFn: () => apiHelpers.reasoning.create({ question: newPremise, type: chainType }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['reasoning-chains'] });
      setNewPremise('');
      const id = res.data?.chain?.id || res.data?.id;
      if (id) setSelectedChain(id);
    },
    onError: (err) => console.error('createChain failed:', err instanceof Error ? err.message : err),
  });

  const addStep = useMutation({
    mutationFn: () => {
      if (!selectedChain) return Promise.reject('No chain selected');
      const priorSteps = (trace?.steps as Record<string, unknown>[] | undefined) || [];
      const lastConclusion = priorSteps.length ? (priorSteps[priorSteps.length - 1].conclusion as string) : '';
      return apiHelpers.reasoning.addStep(selectedChain, {
        conclusion: newStep,
        justification: newStepJustification,
        premises: lastConclusion ? [lastConclusion] : [],
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['reasoning-chains'] });
      queryClient.invalidateQueries({ queryKey: ['reasoning-trace', selectedChain] });
      setNewStep('');
      setNewStepJustification('');
    },
    onError: (err) => console.error('addStep failed:', err instanceof Error ? err.message : err),
  });

  const concludeChain = useMutation({
    mutationFn: () => {
      if (!selectedChain) return Promise.reject('No chain selected');
      return apiHelpers.reasoning.conclude(selectedChain, { statement: newConclusionStatement });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['reasoning-chains'] });
      queryClient.invalidateQueries({ queryKey: ['reasoning-trace', selectedChain] });
      setNewConclusionStatement('');
    },
    onError: (err) => console.error('concludeChain failed:', err instanceof Error ? err.message : err),
  });

  const runDomainAction = useCallback(async (action: string, params: Record<string, unknown>) => {
    setActionRunning(true);
    try {
      const res = await lensRun('reasoning', action, params);
      if (!res.data.ok) {
        setDomainActionResult({ message: `Action failed: ${res.data.error || 'Unknown error'}` });
        return;
      }
      setDomainActionResult((res.data.result as Record<string, unknown>) || null);
      queryClient.invalidateQueries({ queryKey: ['reasoning-chains'] });
    } catch (e) {
      console.error('Action failed:', e);
      setDomainActionResult({ message: `Action failed: ${e instanceof Error ? e.message : 'Unknown error'}` });
    } finally {
      setActionRunning(false);
    }
  }, [queryClient]);

  const handleValidateLogic = useCallback(() => {
    if (!selectedChain || chainPremises.length === 0) return;
    void runDomainAction('validate_logic', { premises: chainPremises, conclusion: chainConclusionText });
  }, [selectedChain, chainPremises, chainConclusionText, runDomainAction]);

  const handleCheckFallacies = useCallback(() => {
    if (!selectedChain) return;
    const argumentText = [...chainPremises, chainConclusionText].filter(Boolean).join('. ');
    void runDomainAction('check_fallacies', { argument: argumentText });
  }, [selectedChain, chainPremises, chainConclusionText, runDomainAction]);

  const handleAssessStrength = useCallback(() => {
    if (!selectedChain || chainPremises.length === 0) return;
    void runDomainAction('assess_strength', { premises: chainPremises, conclusion: chainConclusionText });
  }, [selectedChain, chainPremises, chainConclusionText, runDomainAction]);

  if (isError2 || isError4) {
    const msg = [error2, error4]
      .map((e) => (e instanceof Error ? e.message : ''))
      .find(Boolean) || 'chain_load_failed';
    return (
      <ErrorState
        message={msg}
        onRetry={() => { refetch2(); refetch4(); }}
      />
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,20rem)_1fr] gap-3">
      <aside className="space-y-3">
        <div className="rounded border border-zinc-800 bg-zinc-950/60 p-3">
          <h2 className={cn(ds.heading3, 'flex items-center gap-2 text-sm mb-3')}>
            <Workflow className="w-4 h-4 text-neon-cyan" /> Chain builder
          </h2>
          <div className="space-y-2">
            <input
              type="text"
              value={newPremise}
              onChange={(e) => setNewPremise(e.target.value)}
              placeholder="Starting question…"
              className={cn(ds.input, 'text-xs font-mono')}
            />
            <select
              value={chainType}
              onChange={(e) => setChainType(e.target.value as ChainType)}
              className={cn(ds.select, 'text-xs')}
            >
              {CHAIN_TYPES.map((ct) => (
                <option key={ct.value} value={ct.value}>{ct.label} — {ct.description}</option>
              ))}
            </select>
            <button
              onClick={() => createChain.mutate()}
              disabled={!newPremise || createChain.isPending}
              className={cn(ds.btnPrimary, 'w-full text-sm')}
            >
              {createChain.isPending ? 'Creating…' : 'Create chain'}
            </button>
          </div>
        </div>
        <div className="rounded border border-zinc-800 bg-zinc-950/40 max-h-[22rem] overflow-y-auto">
          {chainsLoading && <div className="p-3 space-y-2"><Skeleton variant="line" /><Skeleton variant="line" /></div>}
          {deleteError && <p role="status" className="px-3 py-2 text-[11px] text-red-300">{deleteError}</p>}
          {chains.map((chain) => (
            <div
              key={chain.id}
              className={cn(
                'flex items-start gap-2 px-3 py-2 border-b border-zinc-800/80 hover:bg-violet-500/10',
                selectedChain === chain.id && 'bg-violet-500/15 ring-1 ring-inset ring-violet-400/40',
              )}
            >
              <button
                type="button"
                onClick={() => setSelectedChain(chain.id)}
                className="min-w-0 flex-1 text-left"
              >
                <p className="text-xs font-medium truncate text-white">{chain.question}</p>
                <div className="flex items-center gap-2 mt-0.5">
                  <span className="font-mono text-[10px] text-lattice-muted">{chain.type || 'deductive'}</span>
                  <span className={cn(
                    'text-[10px] px-1.5 py-0.5 rounded',
                    (chain.status ? chain.status === 'concluded' : !!chain.conclusion) ? 'bg-green-400/20 text-green-400' : 'bg-neon-blue/20 text-neon-blue',
                  )}>
                    {(chain.status ? chain.status === 'concluded' : !!chain.conclusion) ? 'concluded' : 'open'}
                  </span>
                </div>
              </button>
              {myUserId && chain.ownerId === myUserId ? (
                confirmDeleteId === chain.id ? (
                  <span className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleDeleteChain(chain.id)}
                      disabled={deletingChain}
                      className="text-[10px] px-2 py-0.5 rounded bg-red-400/20 text-red-300 hover:bg-red-400/30 disabled:opacity-50"
                    >
                      {deletingChain ? 'Deleting…' : 'Confirm delete'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="text-[10px] px-2 py-0.5 rounded bg-zinc-500/20 text-zinc-300 hover:bg-zinc-500/30"
                    >
                      Keep
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(chain.id)}
                    aria-label={`Delete chain: ${chain.question}`}
                    title="Delete this chain"
                    className="shrink-0 text-zinc-400 hover:text-red-300"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )
              ) : null}
            </div>
          ))}
          {!chainsLoading && chains.length === 0 && (
            <EmptyState compact title="No chains yet" description="Create a chain from a starting question. Each step needs a justification — the engine rejects bare conclusions." />
          )}
        </div>
      </aside>

      <section className="rounded border border-zinc-800 bg-zinc-950/40 p-3 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleValidateLogic}
            disabled={!selectedChain || chainPremises.length === 0 || actionRunning}
            className={cn(ds.btnSmall, 'bg-green-400/10 text-green-400 border border-green-400/30 hover:bg-green-400/20')}
          >
            <CheckCircle2 className="w-3.5 h-3.5" /> Validate Logic
          </button>
          <button
            onClick={handleCheckFallacies}
            disabled={!selectedChain || actionRunning}
            className={cn(ds.btnSmall, 'bg-red-400/10 text-red-400 border border-red-400/30 hover:bg-red-400/20')}
          >
            <AlertTriangle className="w-3.5 h-3.5" /> Check Fallacies
          </button>
          <button
            onClick={handleAssessStrength}
            disabled={!selectedChain || chainPremises.length === 0 || actionRunning}
            className={cn(ds.btnSmall, 'bg-neon-purple/10 text-neon-purple-bright border border-neon-purple/30 hover:bg-neon-purple/20')}
          >
            <Zap className="w-3.5 h-3.5" /> Assess Strength
          </button>
          {actionRunning && (
            <span className={cn(ds.textMuted, 'flex items-center gap-1')}>
              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Running…
            </span>
          )}
        </div>
        {domainActionResult && (
          <pre className="whitespace-pre-wrap text-[10px] text-gray-300 font-mono max-h-32 overflow-y-auto rounded border border-zinc-800 p-2">
            {'message' in domainActionResult
              ? String(domainActionResult.message)
              : JSON.stringify(domainActionResult, null, 2)}
          </pre>
        )}

        {!selectedChain ? (
          <EmptyState
            compact
            icon={<Search className="h-5 w-5 text-lattice-muted" />}
            title="No chain selected"
            description="Pick a chain on the left. Steps are a proof: conclusion + required justification."
          />
        ) : (
          <>
            <h2 className={cn(ds.heading3, 'flex items-center gap-2 text-sm')}>
              <Search className="w-4 h-4 text-neon-green" /> Chain trace
            </h2>
            <div className="space-y-2">
              {(trace?.steps as Record<string, unknown>[] | undefined)?.map?.((step: Record<string, unknown>, i: number) => (
                <div key={i} className="flex items-start gap-3">
                  <div
                    className={cn(
                      'w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0',
                      Number(step.confidence ?? 0) >= 0.75 ? 'bg-green-400/20 text-green-400' : 'bg-lattice-surface text-gray-400 border border-lattice-border',
                    )}
                    title={`confidence ${Math.round(Number(step.confidence ?? 0) * 100)}%`}
                  >
                    {i + 1}
                  </div>
                  <div className="flex-1 min-w-0 rounded border border-zinc-800 px-2 py-1.5">
                    <p className="text-xs text-white">{step.conclusion as string}</p>
                    {Boolean(step.justification) && (
                      <p className="text-[10px] text-gray-400 mt-0.5">because {step.justification as string}</p>
                    )}
                    {Boolean(step.type) && <span className="font-mono text-[10px] text-lattice-muted">{step.type as string}</span>}
                  </div>
                </div>
              ))}
            </div>

            {Boolean((trace?.conclusion as { statement?: string } | null)?.statement) && (
              <div className="p-3 rounded-lg bg-green-400/10 border border-green-400/30">
                <p className="text-sm font-semibold text-green-400 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4" /> Conclusion
                </p>
                <p className="text-sm mt-1 text-white">{(trace.conclusion as { statement?: string }).statement}</p>
                {typeof (trace.conclusion as { confidence?: number })?.confidence === 'number' && (
                  <p className="text-xs text-green-300/70 mt-1">
                    confidence {Math.round(((trace.conclusion as { confidence?: number }).confidence || 0) * 100)}%
                  </p>
                )}
              </div>
            )}

            {!(trace?.conclusion as { statement?: string } | null)?.statement && (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newStep}
                    onChange={(e) => setNewStep(e.target.value)}
                    placeholder="This step concludes…"
                    className={cn(ds.input, 'flex-1 text-xs')}
                  />
                  <button
                    onClick={() => addStep.mutate()}
                    disabled={!newStep.trim() || !newStepJustification.trim() || addStep.isPending}
                    className={ds.btnPrimary}
                    aria-label="Add reasoning step"
                  >
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
                <input
                  type="text"
                  value={newStepJustification}
                  onChange={(e) => setNewStepJustification(e.target.value)}
                  placeholder="…because (justification, required)"
                  className={cn(ds.input, 'w-full text-xs')}
                />
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newConclusionStatement}
                    onChange={(e) => setNewConclusionStatement(e.target.value)}
                    placeholder="Final conclusion statement…"
                    className={cn(ds.input, 'flex-1 text-xs')}
                  />
                  <button
                    onClick={() => concludeChain.mutate()}
                    disabled={!newConclusionStatement.trim() || concludeChain.isPending}
                    className={ds.btnSecondary}
                  >
                    <CheckCircle2 className="w-4 h-4" /> Conclude
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
