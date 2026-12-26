'use client';
/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * AgentRuntime — the agent-platform runtime surface (AutoGPT / CrewAI parity).
 *
 * Wires every macro in server/domains/agents.js that the registry/config UI
 * does not: the autonomous multi-step run loop + tool-call inspector,
 * agent-to-agent orchestration graphs, scheduled / triggered runs,
 * per-agent conversation threads, cost/token budgets with enforcement,
 * and template-marketplace import. Every value rendered comes from a real
 * macro round-trip — no mock data.
 */

import { useState, useEffect, useCallback, useMemo } from 'react';
import { lensRun, api } from '@/lib/api/client';
import { RunCard } from '@/components/cockpit/RunCard';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { TreeDiagram, TreeNode, TimelineView, TimelineEvent, ChartKit } from '@/components/viz';
import {
  Play, Loader2, ListTree, GitBranch, CalendarClock, MessageSquare, Wallet,
  Package, Plus, Trash2, Power, Send, RefreshCw, Zap, AlertTriangle, Download,
  ListChecks,
} from 'lucide-react';

const DOMAIN = 'agents';

// ── Shared shapes ────────────────────────────────────────────────────────
interface RunStep {
  index: number; tool: string; toolKind: string; input: string;
  output?: Record<string, any>; error?: string; latencyMs: number; tokens: number; status: string; ts: string;
}

const STEP_TONE: Record<string, string> = {
  ok: 'text-emerald-300',
  error: 'text-rose-300',
  not_connected: 'text-zinc-500',
};
interface AgentRun {
  id: string; agentId: string; agentName: string; goal: string; status: string;
  stoppedReason: string | null; steps: RunStep[]; stepCount: number;
  totalLatencyMs: number; totalTokens: number; startedAt: string; finishedAt: string;
  trigger?: string;
  cockpitRunId?: string;
}
interface GraphNode { id: string; agentId: string | null; label: string; role: string }
interface GraphEdge { from: string; to: string; label: string }
interface OrchGraph { id: string; name: string; nodes: GraphNode[]; edges: GraphEdge[]; createdAt: string; updatedAt: string }
interface Schedule {
  id: string; agentId: string; agentName: string; kind: string; spec: string;
  goal: string; enabled: boolean; createdAt: string; lastFiredAt: string | null; fireCount: number; auto?: boolean;
}
interface ThreadMsg { id: string; role: string; text: string; ts: string }
interface Thread { agentId: string; agentName: string; messages: ThreadMsg[]; createdAt: string | null }
interface Budget {
  agentId: string; tokenLimit: number; costPer1k: number; enforce: boolean;
  tokensUsed: number; updatedAt: string;
}
interface BudgetView {
  budget: Budget | null; remaining: number; pctUsed: number;
  estCostUsed: number; estCostLimit: number; exceeded: boolean;
}
interface Template {
  id: string; name: string; type: string; description: string; goals: string[];
  tools: string[]; model: string; temperature: number; maxTokens: number;
  author: string; installs: number;
}
interface RuntimeOverview {
  totalRuns: number; completed: number; halted: number; totalTokensSpent: number;
  activeSchedules: number; totalSchedules: number; graphCount: number;
  budgetedAgents: number; threadCount: number;
  recentRuns: { id: string; agentName: string; status: string; stepCount: number; totalTokens: number; finishedAt: string }[];
}

interface AgentLite { id: string; name: string; tools?: string[]; type?: string }
interface TaskDefinition {
  id: string; name: string; requiredSkills: string[]; priority: string;
  description: string; createdAt: string;
}

type RuntimeTab = 'runs' | 'orchestration' | 'schedules' | 'threads' | 'budgets' | 'templates' | 'taskDefs';

const TABS: { id: RuntimeTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'runs', label: 'Run Loop', icon: Play },
  { id: 'orchestration', label: 'Orchestration', icon: GitBranch },
  { id: 'schedules', label: 'Triggers', icon: CalendarClock },
  { id: 'threads', label: 'Threads', icon: MessageSquare },
  { id: 'budgets', label: 'Budgets', icon: Wallet },
  { id: 'templates', label: 'Templates', icon: Package },
  { id: 'taskDefs', label: 'Task Definitions', icon: ListChecks },
];

export function AgentRuntime({ agents }: { agents: AgentLite[] }) {
  const [tab, setTab] = useState<RuntimeTab>('runs');
  const [overview, setOverview] = useState<RuntimeOverview | null>(null);

  const loadOverview = useCallback(async () => {
    const r = await lensRun<RuntimeOverview>(DOMAIN, 'runtimeOverview', {});
    if (r.data?.ok && r.data.result) setOverview(r.data.result);
  }, []);

  useEffect(() => { loadOverview(); }, [loadOverview]);

  return (
    <div className="space-y-4">
      <header className="flex items-center gap-2 border-b border-cyan-500/15 pb-3">
        <Zap className="h-5 w-5 text-cyan-400" />
        <h2 className="text-sm font-semibold text-white">Agent Runtime</h2>
        <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-zinc-400">
          autonomous execution
        </span>
        <button
          onClick={loadOverview}
          className="ml-auto inline-flex items-center gap-1 rounded border border-zinc-700 px-2 py-1 text-[10px] text-zinc-400 hover:text-white"
        >
          <RefreshCw className="h-3 w-3" /> Refresh
        </button>
      </header>

      {/* Runtime overview stats — real aggregate macro */}
      {overview && (
        <div className="grid grid-cols-3 gap-2 md:grid-cols-6">
          <Stat label="Runs" value={overview.totalRuns} />
          <Stat label="Completed" value={overview.completed} tone="good" />
          <Stat label="Halted" value={overview.halted} tone={overview.halted > 0 ? 'warn' : 'default'} />
          <Stat label="Tokens" value={overview.totalTokensSpent.toLocaleString()} />
          <Stat label="Schedules" value={`${overview.activeSchedules}/${overview.totalSchedules}`} />
          <Stat label="Graphs" value={overview.graphCount} />
        </div>
      )}

      {/* Tab bar */}
      <div className="flex flex-wrap gap-1 border-b border-zinc-800">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition-colors ${
              tab === t.id ? 'border-cyan-400 text-cyan-300' : 'border-transparent text-zinc-400 hover:text-zinc-300'
            }`}
          >
            <t.icon className="h-3.5 w-3.5" /> {t.label}
          </button>
        ))}
      </div>

      {tab === 'runs' && <RunsPanel agents={agents} onChange={loadOverview} />}
      {tab === 'orchestration' && <OrchestrationPanel agents={agents} onChange={loadOverview} />}
      {tab === 'schedules' && <SchedulesPanel agents={agents} onChange={loadOverview} />}
      {tab === 'threads' && <ThreadsPanel agents={agents} />}
      {tab === 'budgets' && <BudgetsPanel agents={agents} onChange={loadOverview} />}
      {tab === 'templates' && <TemplatesPanel />}
      {tab === 'taskDefs' && <TaskDefinitionsPanel onChange={loadOverview} />}
    </div>
  );
}

// ── Feature 1 + 2: autonomous run loop + tool-call inspector ─────────────
function RunsPanel({ agents, onChange }: { agents: AgentLite[]; onChange: () => void }) {
  const [agentId, setAgentId] = useState(agents[0]?.id || '');
  const [goal, setGoal] = useState('');
  const [maxSteps, setMaxSteps] = useState(6);
  const [busy, setBusy] = useState(false);
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [selectedRun, setSelectedRun] = useState<AgentRun | null>(null);
  const [runTree, setRunTree] = useState<TreeNode | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => { if (!agentId && agents[0]) setAgentId(agents[0].id); }, [agents, agentId]);

  const loadRuns = useCallback(async () => {
    const r = await lensRun<{ runs: AgentRun[] }>(DOMAIN, 'listRuns', { limit: 50 });
    if (r.data?.ok && r.data.result) setRuns(r.data.result.runs || []);
  }, []);
  useEffect(() => { loadRuns(); }, [loadRuns]);

  const selectedAgent = agents.find((a) => a.id === agentId);

  const execute = async () => {
    if (!agentId) { setErr('Select an agent first'); return; }
    setBusy(true); setErr(null);
    const r = await lensRun<{ run: AgentRun; budgetRemaining: number | null }>(DOMAIN, 'executeRun', {
      agentId,
      agentName: selectedAgent?.name,
      goal: goal.trim() || undefined,
      tools: selectedAgent?.tools,
      maxSteps,
    });
    setBusy(false);
    if (r.data?.ok && r.data.result) {
      setSelectedRun(r.data.result.run);
      await loadRuns(); onChange();
      void inspect(r.data.result.run.id);
    } else {
      setErr(r.data?.error || 'Run failed');
    }
  };

  const inspect = async (runId: string) => {
    const r = await lensRun<{ run: AgentRun; tree: TreeNode }>(DOMAIN, 'getRunTrace', { runId });
    if (r.data?.ok && r.data.result) {
      setSelectedRun(r.data.result.run);
      // map backend tree (label/meta) -> viz TreeNode (label/detail/tone)
      const t = r.data.result.tree;
      setRunTree({
        id: t.id,
        label: (t as any).label,
        detail: `${(t as any).meta?.status} · ${(t as any).meta?.tokens} tok`,
        tone: (t as any).meta?.status === 'completed' ? 'good' : 'warn',
        children: ((t as any).children || []).map((c: any) => ({
          id: c.id,
          label: c.label,
          detail: `${c.meta?.kind} · ${c.meta?.latencyMs}ms · ${c.meta?.tokens} tok`,
          tone: 'info' as const,
        })),
      });
    }
  };

  // Delete one run from run history (agents-014) — any finished run may
  // be deleted; only a run still in flight is refused by the server.
  // Same StickyDeleteConfirm pattern as the agent / task / trigger deletes.
  const removeRun = async (runId: string) => {
    const r = await lensRun<{ deleted: boolean }>(DOMAIN, 'deleteRun', { runId });
    if (r.data?.ok && r.data.result?.deleted) {
      setRuns((rs) => rs.filter((x) => x.id !== runId));
      if (selectedRun?.id === runId) { setSelectedRun(null); setRunTree(null); }
      onChange();
    } else {
      setErr(r.data?.error || 'Could not delete that run.');
    }
  };

  return (
    <div className="grid gap-4 md:grid-cols-2">
      {/* Launch a run */}
      <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
        <h3 className="text-xs font-semibold text-white">Launch autonomous run</h3>
        <select value={agentId} onChange={(e) => setAgentId(e.target.value)} className="w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-white">
          <option value="">Select agent…</option>
          {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <textarea
          value={goal} onChange={(e) => setGoal(e.target.value)}
          placeholder="Goal for this run (e.g. Summarize new research on X)"
          className="h-16 w-full resize-none rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-white"
        />
        <div className="flex items-center gap-2 text-[11px] text-zinc-400">
          <span>Max steps</span>
          <input
            type="range" min={1} max={20} value={maxSteps}
            onChange={(e) => setMaxSteps(parseInt(e.target.value))} className="flex-1"
          />
          <span className="w-6 text-right font-mono text-cyan-300">{maxSteps}</span>
        </div>
        {selectedAgent?.tools && selectedAgent.tools.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {selectedAgent.tools.slice(0, 8).map((t) => (
              <span key={t} className="rounded bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[9px] text-cyan-300">{t}</span>
            ))}
          </div>
        )}
        <button
          onClick={execute} disabled={busy || !agentId}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs font-medium text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-40"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
          Execute run loop
        </button>
        {err && <p className="text-[11px] text-rose-400">{err}</p>}

        {/* Run history */}
        <div className="space-y-1 pt-1">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">Recent runs</p>
          <div className="max-h-48 space-y-1 overflow-y-auto">
            {runs.length === 0 && <p className="text-[11px] text-zinc-400">No runs yet.</p>}
            {runs.map((r) => {
              // Any finished run may be deleted (completed / halted /
              // failed / partial); only a run still in flight has no
              // delete control. The server refuses a running run too.
              const terminal = r.status !== 'running';
              return (
                <div
                  key={r.id}
                  className={`flex w-full items-center justify-between gap-2 rounded border px-2 py-1 text-left text-[11px] ${
                    selectedRun?.id === r.id ? 'border-cyan-500/40 bg-cyan-500/5' : 'border-zinc-800 bg-zinc-900 hover:border-zinc-700'
                  }`}
                >
                  <button
                    type="button" onClick={() => inspect(r.id)}
                    className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                  >
                    <span className="min-w-0 flex-1 truncate text-white">{r.agentName}: {r.goal}</span>
                    <span className={`shrink-0 font-mono ${r.status === 'completed' ? 'text-emerald-300' : 'text-amber-300'}`}>
                      {r.status} · {r.stepCount}s
                    </span>
                  </button>
                  {terminal && (
                    <StickyDeleteConfirm
                      onConfirm={() => { void removeRun(r.id); }}
                      armLabel={<Trash2 className="h-3 w-3" />}
                      armAriaLabel={`Delete run ${r.agentName}: ${r.goal}`}
                      confirmAriaLabel={`Confirm delete run ${r.agentName}: ${r.goal}`}
                      className="inline-flex shrink-0 items-center gap-1 rounded border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-[10px] text-rose-300 hover:bg-rose-500/20"
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Tool-call inspector */}
      <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold text-white">
          <ListTree className="h-3.5 w-3.5 text-cyan-400" /> Tool-call inspector
        </h3>
        {!selectedRun ? (
          <p className="py-8 text-center text-[11px] text-zinc-400">Run an agent or pick a run to inspect each step.</p>
        ) : (
          <>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              <Stat label="Steps" value={selectedRun.stepCount} />
              <Stat label="Latency" value={`${selectedRun.totalLatencyMs}ms`} />
              <Stat label="Tokens" value={selectedRun.totalTokens} />
            </div>
            {selectedRun.stoppedReason && (
              <p className="flex items-center gap-1 rounded bg-amber-500/10 px-2 py-1 text-[11px] text-amber-300">
                <AlertTriangle className="h-3 w-3" /> Halted: {selectedRun.stoppedReason}
              </p>
            )}
            {runTree && <TreeDiagram root={runTree} />}
            {/* per-step input/output detail */}
            {selectedRun.cockpitRunId ? (
              <RunCard runId={selectedRun.cockpitRunId} />
            ) : (
            <div className="max-h-56 space-y-1.5 overflow-y-auto">
              {selectedRun.steps.map((st) => (
                <div key={st.index} className="rounded border border-zinc-800 bg-zinc-900 p-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-mono text-cyan-300">
                      {st.index}. {st.tool}
                      {(st.output?.model || st.output?.brain) && (
                        <span className="ml-1.5 text-zinc-400" data-testid="step-model">· {st.output?.model || `${st.output?.brain} brain`}</span>
                      )}
                    </span>
                    <span className="text-zinc-400">
                      <span className={STEP_TONE[st.status] || 'text-zinc-400'}>{st.status === 'not_connected' ? 'not connected' : st.status}</span>
                      {' · '}{st.latencyMs}ms · ~{st.tokens} tok
                    </span>
                  </div>
                  <p className="mt-1 text-[10px] text-zinc-400">in: {st.input}</p>
                  {st.status === 'ok' ? (
                    <pre className="mt-0.5 overflow-x-auto rounded bg-zinc-950 p-1.5 font-mono text-[10px] text-zinc-300">
                      {st.output?.text ? st.output.text : JSON.stringify(st.output, null, 1)}
                    </pre>
                  ) : (
                    <p className="mt-0.5 rounded bg-zinc-950 p-1.5 text-[10px] text-rose-200/80">{st.error || 'Step failed'}</p>
                  )}
                </div>
              ))}
            </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ── Feature 3: agent-to-agent orchestration graph ────────────────────────
function OrchestrationPanel({ agents, onChange }: { agents: AgentLite[]; onChange: () => void }) {
  const [graphs, setGraphs] = useState<OrchGraph[]>([]);
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<OrchGraph | null>(null);
  const [goal, setGoal] = useState('');
  const [orchResult, setOrchResult] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadGraphs = useCallback(async () => {
    const r = await lensRun<{ graphs: OrchGraph[] }>(DOMAIN, 'listGraphs', {});
    if (r.data?.ok && r.data.result) setGraphs(r.data.result.graphs || []);
  }, []);
  useEffect(() => { loadGraphs(); }, [loadGraphs]);

  const togglePick = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const save = async () => {
    setErr(null);
    if (!name.trim()) { setErr('Graph name required'); return; }
    if (picked.length < 2) { setErr('Pick an orchestrator + at least one worker'); return; }
    setBusy(true);
    // first picked = orchestrator, rest = workers; orchestrator -> each worker edge
    const nodes: GraphNode[] = picked.map((id, i) => {
      const a = agents.find((x) => x.id === id)!;
      return { id, agentId: id, label: a.name, role: i === 0 ? 'orchestrator' : 'worker' };
    });
    const edges: GraphEdge[] = picked.slice(1).map((id) => ({
      from: picked[0], to: id, label: 'delegates',
    }));
    const r = await lensRun<{ graph: OrchGraph }>(DOMAIN, 'saveGraph', { name: name.trim(), nodes, edges });
    setBusy(false);
    if (r.data?.ok) { setName(''); setPicked([]); await loadGraphs(); onChange(); }
    else setErr(r.data?.error || 'Save failed');
  };

  const remove = async (id: string) => {
    await lensRun(DOMAIN, 'deleteGraph', { id });
    if (selected?.id === id) { setSelected(null); setOrchResult(null); }
    await loadGraphs(); onChange();
  };

  const run = async (g: OrchGraph) => {
    setBusy(true); setErr(null); setSelected(g); setOrchResult(null);
    const r = await lensRun<{ orchestration: any }>(DOMAIN, 'runGraph', { graphId: g.id, goal: goal.trim() || undefined });
    setBusy(false);
    if (r.data?.ok && r.data.result) { setOrchResult(r.data.result.orchestration); onChange(); }
    else setErr(r.data?.error || 'Run failed');
  };

  const graphTree = (g: OrchGraph): TreeNode => {
    const orch = g.nodes.find((n) => n.role === 'orchestrator') || g.nodes[0];
    const targets = new Set(g.edges.filter((e) => e.from === orch.id).map((e) => e.to));
    return {
      id: orch.id, label: orch.label, detail: 'orchestrator', tone: 'info',
      children: g.nodes.filter((n) => targets.has(n.id)).map((w) => ({
        id: w.id, label: w.label, detail: 'worker', tone: 'good',
      })),
    };
  };

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
        <h3 className="text-xs font-semibold text-white">Build orchestration graph</h3>
        <input
          value={name} onChange={(e) => setName(e.target.value)}
          placeholder="Graph name"
          className="w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-white"
        />
        <p className="text-[10px] text-zinc-400">First picked = orchestrator, rest = workers it delegates to.</p>
        <div className="flex flex-wrap gap-1">
          {agents.map((a) => {
            const idx = picked.indexOf(a.id);
            return (
              <button
                key={a.id} onClick={() => togglePick(a.id)}
                className={`rounded border px-2 py-1 text-[10px] ${
                  idx === 0 ? 'border-yellow-500/40 bg-yellow-500/10 text-yellow-300'
                    : idx > 0 ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                }`}
              >
                {idx === 0 ? '★ ' : idx > 0 ? `${idx} ` : ''}{a.name}
              </button>
            );
          })}
          {agents.length === 0 && <p className="text-[11px] text-zinc-400">Create agents first.</p>}
        </div>
        <button
          onClick={save} disabled={busy}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs font-medium text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-40"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />} Save graph
        </button>
        {err && <p className="text-[11px] text-rose-400">{err}</p>}

        <div className="space-y-1 pt-1">
          {graphs.map((g) => (
            <div key={g.id} className={`rounded border p-2 ${selected?.id === g.id ? 'border-cyan-500/40 bg-cyan-500/5' : 'border-zinc-800 bg-zinc-900'}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs text-white">{g.name}</span>
                <span className="font-mono text-[10px] text-zinc-400">{g.nodes.length}n / {g.edges.length}e</span>
              </div>
              <div className="mt-1 flex gap-1">
                <button onClick={() => run(g)} className="inline-flex items-center gap-1 rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] text-cyan-200 hover:bg-cyan-500/20">
                  <Play className="h-3 w-3" /> run
                </button>
                <StickyDeleteConfirm
                  onConfirm={() => { void remove(g.id); }}
                  armLabel={<><Trash2 className="h-3 w-3" /> delete</>}
                  armAriaLabel={`Delete graph ${g.name}`}
                  confirmAriaLabel={`Confirm delete graph ${g.name}`}
                  className="inline-flex items-center gap-1 rounded border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-[10px] text-rose-300 hover:bg-rose-500/20"
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold text-white">
          <GitBranch className="h-3.5 w-3.5 text-cyan-400" /> Delegation graph
        </h3>
        <input
          value={goal} onChange={(e) => setGoal(e.target.value)}
          placeholder="Goal to delegate (used when running a graph)"
          className="w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-white"
        />
        {!selected ? (
          <p className="py-8 text-center text-[11px] text-zinc-400">Run a graph to see the delegation tree.</p>
        ) : (
          <>
            <TreeDiagram root={graphTree(selected)} />
            {orchResult && (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <Stat label="Workers dispatched" value={orchResult.workerCount} />
                  <Stat label="Total tokens" value={orchResult.totalTokens} />
                </div>
                {orchResult.dispatched.map((d: any) => (
                  <div key={d.node} className="rounded border border-zinc-800 bg-zinc-900 p-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-emerald-300">{d.agentLabel}</span>
                      <span className="font-mono text-zinc-400">{d.status ? `${d.status} · ` : ''}{d.steps.length} steps · ~{d.tokens} tok</span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {d.steps.map((s: any) => (
                        <span key={s.index} title={s.error || undefined} className={`rounded bg-zinc-950 px-1.5 py-0.5 font-mono text-[9px] ${STEP_TONE[s.status] || 'text-zinc-400'}`}>
                          {s.tool} {s.status === 'ok' ? `${s.latencyMs}ms` : s.status === 'not_connected' ? 'not connected' : 'failed'}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ── Feature 4: scheduled / triggered runs ────────────────────────────────
const MIN_INTERVAL_MS = 15 * 60_000;
/** "90 minutes" / "2 hours" / "1.5 hours" for a stored interval in ms. */
export function everyLabel(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return 'unknown interval';
  const mins = ms / 60_000;
  if (mins < 60 || mins % 60 !== 0 && mins < 120) return `${Math.round(mins)} minute${Math.round(mins) === 1 ? '' : 's'}`;
  const hours = Math.round((mins / 60) * 10) / 10;
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}

function SchedulesPanel({ agents, onChange }: { agents: AgentLite[]; onChange: () => void }) {
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [runner, setRunner] = useState<{ on: boolean; minIntervalMinutes: number; maxRunsPerDay: number } | null>(null);
  const [agentId, setAgentId] = useState(agents[0]?.id || '');
  // Only an interval can be saved for now: cron, webhook and event triggers
  // have no listener on the server, so they aren't offered.
  const kind = 'interval';
  const [spec, setSpec] = useState('');
  const [unit, setUnit] = useState<'minutes' | 'hours'>('hours');
  const [goal, setGoal] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [fireResult, setFireResult] = useState<AgentRun | null>(null);

  useEffect(() => { if (!agentId && agents[0]) setAgentId(agents[0].id); }, [agents, agentId]);

  const load = useCallback(async () => {
    const r = await lensRun<{ schedules: Schedule[]; runner?: { on: boolean; minIntervalMinutes: number; maxRunsPerDay: number } }>(DOMAIN, 'listSchedules', {});
    if (r.data?.ok && r.data.result) { setSchedules(r.data.result.schedules || []); setRunner(r.data.result.runner || null); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const create = async () => {
    setErr(null);
    if (!agentId) { setErr('Select an agent'); return; }
    const n = Number(spec);
    if (!spec.trim() || !Number.isFinite(n) || n <= 0) { setErr('Enter how often, as a number.'); return; }
    const ms = Math.round(n * (unit === 'hours' ? 3_600_000 : 60_000));
    if (ms < MIN_INTERVAL_MS) { setErr('The shortest interval is 15 minutes.'); return; }
    setBusy(true);
    const a = agents.find((x) => x.id === agentId);
    const r = await lensRun(DOMAIN, 'createSchedule', {
      agentId, agentName: a?.name, kind, spec: String(ms), goal: goal.trim() || undefined,
    });
    setBusy(false);
    if (r.data?.ok) { setSpec(''); setGoal(''); await load(); onChange(); }
    else setErr(r.data?.error || 'Create failed');
  };

  const setAuto = async (id: string, auto: boolean) => {
    setErr(null);
    const r = await lensRun(DOMAIN, 'setScheduleAuto', { id, auto });
    if (!r.data?.ok) setErr(r.data?.error || 'Could not change it');
    await load(); onChange();
  };
  const toggle = async (id: string) => { await lensRun(DOMAIN, 'toggleSchedule', { id }); await load(); onChange(); };
  const remove = async (id: string) => { await lensRun(DOMAIN, 'deleteSchedule', { id }); await load(); onChange(); };
  const fire = async (id: string) => {
    setErr(null);
    const r = await lensRun<{ run: AgentRun }>(DOMAIN, 'fireSchedule', { id });
    if (r.data?.ok && r.data.result) { setFireResult(r.data.result.run); await load(); onChange(); }
    else setErr(r.data?.error || 'Run failed');
  };

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
        <h3 className="text-xs font-semibold text-white">New trigger</h3>
        <select value={agentId} onChange={(e) => setAgentId(e.target.value)} className="w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-white">
          <option value="">Select agent…</option>
          {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-zinc-400">Every</span>
          <input
            value={spec} onChange={(e) => setSpec(e.target.value)} inputMode="decimal" placeholder="2"
            aria-label="How often" className="w-20 rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-white"
          />
          <select value={unit} onChange={(e) => setUnit(e.target.value as 'minutes' | 'hours')} aria-label="Unit" className="rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-white">
            <option value="minutes">minutes</option>
            <option value="hours">hours</option>
          </select>
        </div>
        <p className={`text-[11px] leading-relaxed ${runner?.on ? 'text-zinc-400' : 'text-amber-300/90'}`} data-testid="agents-trigger-note">
          {runner?.on
            ? `Switch on "Run on its own" for a trigger and Concord runs it on that interval, even with this page closed: at most once every ${runner.minIntervalMinutes} minutes and ${runner.maxRunsPerDay} runs a day, and never past the agent's budget.`
            : 'Concord isn\u2019t starting these runs on its own on this server yet. A trigger saves the agent, goal and interval; press Run now to start a run.'}
        </p>
        <input
          value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="Goal (optional)"
          className="w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-white"
        />
        <button
          onClick={create} disabled={busy}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs font-medium text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-40"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CalendarClock className="h-3.5 w-3.5" />} Create trigger
        </button>
        {err && <p className="text-[11px] text-rose-400">{err}</p>}
      </div>

      <div className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
        <h3 className="text-xs font-semibold text-white">Saved triggers</h3>
        {schedules.length === 0 && <p className="text-[11px] text-zinc-400">No triggers configured.</p>}
        <div className="max-h-72 space-y-1 overflow-y-auto">
          {schedules.map((sc) => (
            <div key={sc.id} className="rounded border border-zinc-800 bg-zinc-900 p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs text-white">{sc.agentName}</span>
                <span className={`rounded px-1 font-mono text-[9px] ${sc.enabled ? 'bg-emerald-500/10 text-emerald-300' : 'bg-zinc-800 text-zinc-400'}`}>
                  {sc.kind}
                </span>
              </div>
              <p className="mt-0.5 font-mono text-[10px] text-zinc-400">{sc.kind === 'interval' ? `every ${everyLabel(Number(sc.spec))}` : sc.spec} · run {sc.fireCount}×{sc.auto && runner?.on ? ' · runs on its own' : ''}</p>
              {sc.goal && <p className="mt-0.5 truncate text-[11px] text-zinc-300">Goal: {sc.goal}</p>}
              <div className="mt-1 flex gap-1">
                <button onClick={() => fire(sc.id)} disabled={!sc.enabled} className="inline-flex items-center gap-1 rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-40">
                  <Play className="h-3 w-3" /> Run now
                </button>
                {runner?.on && sc.kind === 'interval' && (
                  <label className="inline-flex items-center gap-1 rounded border border-zinc-700 px-1.5 py-0.5 text-[10px] text-zinc-300">
                    <input type="checkbox" checked={!!sc.auto} disabled={!sc.enabled} onChange={(e) => { void setAuto(sc.id, e.target.checked); }}
                      aria-label={`Run ${sc.agentName} on its own`} />
                    Run on its own
                  </label>
                )}
                <button onClick={() => toggle(sc.id)} className="inline-flex items-center gap-1 rounded border border-zinc-700 px-1.5 py-0.5 text-[10px] text-zinc-400 hover:text-white">
                  <Power className="h-3 w-3" /> {sc.enabled ? 'pause' : 'enable'}
                </button>
                <StickyDeleteConfirm
                  onConfirm={() => { void remove(sc.id); }}
                  armLabel={<><Trash2 className="h-3 w-3" /> delete</>}
                  armAriaLabel={`Delete trigger ${sc.agentName}`}
                  confirmAriaLabel={`Confirm delete trigger ${sc.agentName}`}
                  className="inline-flex items-center gap-1 rounded border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-[10px] text-rose-300 hover:bg-rose-500/20"
                />
              </div>
            </div>
          ))}
        </div>
        {fireResult && (
          <div className="rounded border border-cyan-500/30 bg-cyan-500/5 p-2">
            <p className="text-[11px] text-cyan-200">Ran: {fireResult.stepCount} steps · ~{fireResult.totalTokens} est. tokens · {fireResult.status}</p>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Feature 5: conversation thread per agent ─────────────────────────────
function ThreadsPanel({ agents }: { agents: AgentLite[] }) {
  const [agentId, setAgentId] = useState(agents[0]?.id || '');
  const [thread, setThread] = useState<Thread | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [threadNote, setThreadNote] = useState<string | null>(null);

  useEffect(() => { if (!agentId && agents[0]) setAgentId(agents[0].id); }, [agents, agentId]);

  const load = useCallback(async (id: string) => {
    if (!id) { setThread(null); return; }
    const r = await lensRun<{ thread: Thread }>(DOMAIN, 'getThread', { agentId: id });
    if (r.data?.ok && r.data.result) setThread(r.data.result.thread);
  }, []);
  useEffect(() => { load(agentId); }, [agentId, load]);

  const send = async () => {
    if (!agentId || !text.trim()) return;
    setBusy(true);
    const a = agents.find((x) => x.id === agentId);
    const r = await lensRun<{ thread: Thread; replied?: boolean; note?: string }>(DOMAIN, 'postMessage', {
      agentId, agentName: a?.name, text: text.trim(), tools: a?.tools,
    });
    setBusy(false);
    if (r.data?.ok && r.data.result) {
      setThread(r.data.result.thread);
      setText('');
      setThreadNote(r.data.result.replied === false ? (r.data.result.note || 'No reply: the agent model is unavailable.') : null);
    }
  };

  const clear = async () => {
    if (!agentId) return;
    await lensRun(DOMAIN, 'clearThread', { agentId });
    await load(agentId);
  };

  return (
    <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
      <div className="flex items-center gap-2">
        <select value={agentId} onChange={(e) => setAgentId(e.target.value)} className="flex-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-white">
          <option value="">Select agent…</option>
          {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <button onClick={clear} disabled={!thread?.messages.length} className="inline-flex items-center gap-1 rounded border border-zinc-700 px-2 py-1.5 text-[10px] text-zinc-400 hover:text-white disabled:opacity-40">
          <Trash2 className="h-3 w-3" /> clear
        </button>
      </div>
      <div className="h-72 space-y-2 overflow-y-auto rounded border border-zinc-800 bg-zinc-900 p-2">
        {!thread?.messages.length && <p className="py-12 text-center text-[11px] text-zinc-400">No messages. Guidance you send here is fed into this agent&apos;s next runs.</p>}
        {thread?.messages.map((m) => (
          <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[80%] rounded-lg px-2.5 py-1.5 text-xs ${
              m.role === 'user' ? 'bg-cyan-500/15 text-cyan-100' : 'bg-zinc-800 text-zinc-200'
            }`}>
              <p>{m.text}</p>
              <p className="mt-0.5 text-[9px] text-zinc-400">{new Date(m.ts).toLocaleTimeString()}</p>
            </div>
          </div>
        ))}
      </div>
      {threadNote && <p role="status" className="text-[10px] text-amber-200/80">{threadNote}</p>}
      <div className="flex items-center gap-2">
        <input
          value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !busy) send(); }}
          placeholder="Message the agent…" disabled={!agentId}
          className="flex-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-white"
        />
        <button
          onClick={send} disabled={busy || !agentId || !text.trim()}
          className="inline-flex items-center gap-1 rounded border border-cyan-500/30 bg-cyan-500/10 px-3 py-1.5 text-xs text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-40"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
        </button>
      </div>
    </div>
  );
}

// ── Feature 6: cost / token budget per agent with enforcement ────────────
function BudgetsPanel({ agents, onChange }: { agents: AgentLite[]; onChange: () => void }) {
  const [agentId, setAgentId] = useState(agents[0]?.id || '');
  const [view, setView] = useState<BudgetView | null>(null);
  const [tokenLimitText, setTokenLimitText] = useState('50000');
  const [costText, setCostText] = useState('3');
  const [enforce, setEnforce] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => { if (!agentId && agents[0]) setAgentId(agents[0].id); }, [agents, agentId]);

  const load = useCallback(async (id: string) => {
    if (!id) { setView(null); return; }
    const r = await lensRun<BudgetView>(DOMAIN, 'getBudget', { agentId: id });
    if (r.data?.ok) setView(r.data.result);
  }, []);
  useEffect(() => { load(agentId); }, [agentId, load]);

  const save = async () => {
    setErr(null);
    if (!agentId) { setErr('Select an agent'); return; }
    const tokenLimit = Number(tokenLimitText);
    if (!Number.isFinite(tokenLimit) || !(tokenLimit > 0)) { setErr('Token limit must be a number greater than 0.'); return; }
    const costPer1k = Number(costText);
    if (!Number.isFinite(costPer1k) || !(costPer1k >= 0)) { setErr('Cost per 1k tokens must be a number that is 0 or greater.'); return; }
    setBusy(true);
    const r = await lensRun(DOMAIN, 'setBudget', { agentId, tokenLimit, costPer1k, enforce });
    setBusy(false);
    if (r.data?.ok) { await load(agentId); onChange(); }
    else setErr(r.data?.message || r.data?.error || 'Save failed');
  };

  const reset = async () => {
    if (!agentId) return;
    await lensRun(DOMAIN, 'resetBudget', { agentId });
    await load(agentId); onChange();
  };

  const clearBudget = async () => {
    if (!agentId) return;
    const r = await lensRun(DOMAIN, 'clearBudget', { agentId });
    if (!r.data?.ok) setErr(r.data?.message || r.data?.error || 'That budget was not removed.');
    await load(agentId); onChange();
  };

  const chartData = useMemo(() => {
    if (!view?.budget) return null;
    return [
      { bucket: 'Used', tokens: view.budget.tokensUsed },
      { bucket: 'Remaining', tokens: view.remaining },
    ];
  }, [view]);

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
        <h3 className="text-xs font-semibold text-white">Set token budget</h3>
        <select value={agentId} onChange={(e) => setAgentId(e.target.value)} className="w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-white">
          <option value="">Select agent…</option>
          {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <label className="block text-[11px] text-zinc-400">
          Token limit
          <input
            type="number" min={1000} step={1000} value={tokenLimitText}
            onChange={(e) => setTokenLimitText(e.target.value)}
            className="mt-0.5 w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-white"
          />
          <span className="mt-1 block text-[11px] text-zinc-500">A number greater than 0. An entry that is not — including a negative — is refused with a message, never rewritten.</span>
        </label>
        <label className="block text-[11px] text-zinc-400">
          Cost per 1k tokens ($)
          <input
            type="number" min={0} step={0.5} value={costText}
            onChange={(e) => setCostText(e.target.value)}
            className="mt-0.5 w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-white"
          />
        </label>
        <label className="flex items-center gap-2 text-[11px] text-zinc-400">
          <input type="checkbox" checked={enforce} onChange={(e) => setEnforce(e.target.checked)} />
          Hard-enforce (halt runs that would exceed budget)
        </label>
        <div className="flex gap-2">
          <button
            onClick={save} disabled={busy}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs font-medium text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-40"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wallet className="h-3.5 w-3.5" />} Save budget
          </button>
          <button onClick={reset} className="inline-flex items-center gap-1 rounded border border-zinc-700 px-2 py-2 text-xs text-zinc-400 hover:text-white">
            <RefreshCw className="h-3.5 w-3.5" /> Reset usage
          </button>
          <button onClick={clearBudget} className="inline-flex items-center gap-1 rounded border border-zinc-700 px-2 py-2 text-xs text-zinc-400 hover:text-white">
            Remove budget
          </button>
        </div>
        {err && <p className="text-[11px] text-rose-400">{err}</p>}
      </div>

      <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
        <h3 className="text-xs font-semibold text-white">Budget status</h3>
        {!view?.budget ? (
          <p className="py-8 text-center text-[11px] text-zinc-400">No budget set for this agent.</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2">
              <Stat label="Used" value={view.budget.tokensUsed.toLocaleString()} />
              <Stat label="Remaining" value={view.remaining.toLocaleString()} tone={view.exceeded ? 'bad' : 'good'} />
              <Stat label="Cost used" value={`$${view.estCostUsed}`} />
              <Stat label="Cost cap" value={`$${view.estCostLimit}`} />
            </div>
            <div className="h-2 overflow-hidden rounded bg-zinc-800">
              <div
                className={`h-full ${view.pctUsed >= 100 ? 'bg-rose-500' : view.pctUsed >= 80 ? 'bg-amber-500' : 'bg-emerald-500'}`}
                style={{ width: `${Math.min(100, view.pctUsed)}%` }}
              />
            </div>
            <p className="text-[11px] text-zinc-400">{view.pctUsed}% of budget consumed{view.exceeded && ' · enforced halt active'}</p>
            {chartData && (
              <ChartKit
                kind="bar"
                data={chartData}
                xKey="bucket"
                series={[{ key: 'tokens', label: 'Tokens' }]}
                height={120}
                showLegend={false}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ── Feature 7: agent templates / marketplace import ──────────────────────
function TemplatesPanel() {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [importing, setImporting] = useState<string | null>(null);
  const [imported, setImported] = useState<{ id: string | null; name: string; type: string; templateId: string } | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [events, setEvents] = useState<TimelineEvent[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const r = await lensRun<{ templates: Template[] }>(DOMAIN, 'listTemplates', {});
      if (!cancelled && r.data?.ok && r.data.result) setTemplates(r.data.result.templates || []);
    })();
    return () => { cancelled = true; };
  }, []);

  // FIX-agents-013: importing a template used to record the install and
  // throw the returned agent definition away — no agent was ever created,
  // and the success note pointed at a roster step that does not exist.
  // The import now persists the definition through the same artifact
  // store the Fleet view creates agents in (POST /api/lens/agents with
  // type 'agent'), under the name typed on the card, and the banner's
  // Undo removes the created agent and reverses the install count.
  const importTpl = async (tpl: Template) => {
    setImporting(tpl.id);
    setImportError(null);
    const chosenName = (names[tpl.id] || '').trim();
    const r = await lensRun<{ agentDefinition: any; template: Template }>(DOMAIN, 'importTemplate', {
      templateId: tpl.id,
      ...(chosenName ? { name: chosenName } : {}),
    });
    if (!r.data?.ok || !r.data.result) {
      setImporting(null);
      setImportError(`"${tpl.name}" could not be imported. Nothing was recorded.`);
      return;
    }
    const def = r.data.result.agentDefinition;
    const installs = r.data.result.template.installs;
    try {
      const created = await api.post('/api/lens/agents', { type: 'agent', title: def.name, data: def });
      const artifactId = (created.data as { artifact?: { id?: string } } | undefined)?.artifact?.id ?? null;
      setImported({ id: artifactId, name: def.name, type: def.type, templateId: tpl.id });
      setEvents((e) => [
        { id: `${tpl.id}-${Date.now()}`, label: `Imported ${def.name}`, detail: `${def.type} agent · ${def.tools.length} tools`, time: new Date().toISOString(), tone: 'good' },
        ...e,
      ]);
      setTemplates((ts) => ts.map((t) => (t.id === tpl.id ? { ...t, installs } : t)));
    } catch {
      setImportError(`"${tpl.name}" was recorded as installed, but the agent itself could not be saved. Undo the import from this panel or try again.`);
      setImported({ id: null, name: def.name, type: def.type, templateId: tpl.id });
      setTemplates((ts) => ts.map((t) => (t.id === tpl.id ? { ...t, installs } : t)));
    }
    setImporting(null);
  };

  const undoImport = async () => {
    if (!imported) return;
    const target = imported;
    if (target.id) {
      try { await api.delete(`/api/lens/agents/${target.id}`); } catch { /* count reversal below still applies */ }
    }
    const r = await lensRun<{ template: Template }>(DOMAIN, 'uninstallTemplate', { templateId: target.templateId });
    if (r.data?.ok && r.data.result) {
      setTemplates((ts) => ts.map((t) => (t.id === target.templateId ? { ...t, installs: r.data.result!.template.installs } : t)));
    }
    setEvents((e) => [
      { id: `${target.templateId}-undo-${Date.now()}`, label: `Undid import of ${target.name}`, detail: 'Agent removed and install count reversed', time: new Date().toISOString(), tone: 'warn' },
      ...e,
    ]);
    setImported(null);
    setImportError(null);
  };

  return (
    <div className="space-y-3">
      <div className="grid gap-2 md:grid-cols-2 lg:grid-cols-3">
        {templates.map((t) => (
          <div key={t.id} className="flex flex-col rounded-lg border border-zinc-800 bg-zinc-950 p-3">
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-xs font-semibold text-white">{t.name}</h3>
              <span className="rounded bg-zinc-800 px-1 font-mono text-[9px] uppercase text-zinc-400">{t.type}</span>
            </div>
            <p className="mt-1 flex-1 text-[11px] text-zinc-400">{t.description}</p>
            <div className="mt-2 flex flex-wrap gap-1">
              {t.tools.map((tool) => (
                <span key={tool} className="rounded bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[9px] text-cyan-300">{tool}</span>
              ))}
            </div>
            <div className="mt-2 flex items-center justify-between text-[10px] text-zinc-400">
              <span>by {t.author} · {t.installs} installs</span>
              <span className="font-mono">{t.model.split('-').slice(0, 2).join('-')}</span>
            </div>
            <input
              type="text"
              value={names[t.id] || ''}
              onChange={(e) => setNames((n) => ({ ...n, [t.id]: e.target.value }))}
              placeholder={t.name}
              maxLength={120}
              aria-label={`Name for the imported ${t.name} agent`}
              className="mt-2 w-full rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-zinc-200 placeholder:text-zinc-500"
            />
            <button
              onClick={() => importTpl(t)} disabled={importing === t.id}
              className="mt-2 inline-flex items-center justify-center gap-1.5 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-40"
            >
              {importing === t.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />} Import
            </button>
          </div>
        ))}
        {templates.length === 0 && <p className="text-[11px] text-zinc-400">Loading templates…</p>}
      </div>
      {importError && (
        <p role="alert" className="rounded border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-[11px] text-rose-300">
          {importError}
        </p>
      )}
      {imported && (
        <div className="flex items-center justify-between gap-2 rounded border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-[11px] text-emerald-300">
          <p>
            Imported &quot;{imported.name}&quot; ({imported.type}) — the agent is now in your Fleet roster, where it can be edited and run.
          </p>
          <button
            onClick={undoImport}
            className="shrink-0 rounded border border-emerald-500/40 px-2 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/10"
          >
            Undo import
          </button>
        </div>
      )}
      {events.length > 0 && (
        <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-3">
          <h3 className="mb-2 text-xs font-semibold text-white">Import history</h3>
          <TimelineView events={events} />
        </div>
      )}
    </div>
  );
}

// ── Feature 8: task definitions (skill-based routing input) ──────────────
// Wave 4 fix (docs/WAVE4_INVENTORY.md line 87 / agents-capability-map.md):
// routeTask's `requiredSkills` filter had no UI to author a task definition,
// so every real call sent an empty array and ranking never actually
// reflected a skill filter. This tab lets a user author + persist a
// reusable task definition; the agent detail page's "Route Task" action
// (app/lenses/agents/page.tsx) reads the saved list to pass a real
// `taskDefinitionId` into routeTask instead of a hardcoded empty array.
function TaskDefinitionsPanel({ onChange }: { onChange: () => void }) {
  const [taskDefs, setTaskDefs] = useState<TaskDefinition[]>([]);
  const [name, setName] = useState('');
  const [priority, setPriority] = useState('normal');
  const [description, setDescription] = useState('');
  const [skills, setSkills] = useState<string[]>([]);
  const [skillDraft, setSkillDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await lensRun<{ taskDefinitions: TaskDefinition[] }>(DOMAIN, 'listTaskDefinitions', {});
    if (r.data?.ok && r.data.result) setTaskDefs(r.data.result.taskDefinitions || []);
  }, []);
  useEffect(() => { load(); }, [load]);

  const addSkill = () => {
    const s = skillDraft.trim();
    if (!s || skills.includes(s)) return;
    setSkills((x) => [...x, s]);
    setSkillDraft('');
  };

  const create = async () => {
    setErr(null);
    if (!name.trim()) { setErr('Task name required'); return; }
    setBusy(true);
    const r = await lensRun(DOMAIN, 'createTaskDefinition', {
      name: name.trim(), requiredSkills: skills, priority, description: description.trim() || undefined,
    });
    setBusy(false);
    if (r.data?.ok) {
      setName(''); setSkills([]); setSkillDraft(''); setDescription(''); setPriority('normal');
      await load(); onChange();
    } else {
      setErr(r.data?.error || 'Create failed');
    }
  };

  const remove = async (id: string) => {
    await lensRun(DOMAIN, 'deleteTaskDefinition', { id });
    await load(); onChange();
  };

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
        <h3 className="text-xs font-semibold text-white">New task definition</h3>
        <input
          value={name} onChange={(e) => setName(e.target.value)}
          placeholder="Task name (e.g. Parse nightly logs)"
          className="w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-white"
        />
        <select
          value={priority} onChange={(e) => setPriority(e.target.value)}
          className="w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-white"
        >
          {(['low', 'normal', 'high', 'urgent'] as const).map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        <textarea
          value={description} onChange={(e) => setDescription(e.target.value)}
          placeholder="Description (optional)"
          className="h-14 w-full resize-none rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-white"
        />
        <div>
          <p className="mb-1 text-[10px] uppercase tracking-wider text-zinc-400">Required skills</p>
          {skills.length > 0 && (
            <div className="mb-1.5 flex flex-wrap gap-1">
              {skills.map((s) => (
                <span key={s} className="inline-flex items-center gap-1 rounded bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
                  {s}
                  <button onClick={() => setSkills((x) => x.filter((y) => y !== s))} className="text-cyan-400 hover:text-white" aria-label={`Remove ${s}`}>
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
          <div className="flex items-center gap-1.5">
            <input
              value={skillDraft} onChange={(e) => setSkillDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addSkill(); } }}
              placeholder="Add a skill, press Enter"
              className="flex-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-white"
            />
            <button onClick={addSkill} className="inline-flex items-center gap-1 rounded border border-zinc-700 px-2 py-1.5 text-[10px] text-zinc-400 hover:text-white" aria-label="Add skill">
              <Plus className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
          <p className="mt-1 text-[10px] text-zinc-400">An empty skill list is valid — routeTask then ranks agents by load/reliability alone.</p>
        </div>
        <button
          onClick={create} disabled={busy}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs font-medium text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-40"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ListChecks className="h-3.5 w-3.5" />} Save task definition
        </button>
        {err && <p className="text-[11px] text-rose-400">{err}</p>}
      </div>

      <div className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
        <h3 className="text-xs font-semibold text-white">Saved task definitions</h3>
        <p className="text-[10px] text-zinc-400">Pick one from the Route Task action on the agent detail page to make skill-based routing real instead of an empty filter.</p>
        {taskDefs.length === 0 && <p className="text-[11px] text-zinc-400">No task definitions yet.</p>}
        <div className="max-h-72 space-y-1 overflow-y-auto">
          {taskDefs.map((td) => (
            <div key={td.id} className="rounded border border-zinc-800 bg-zinc-900 p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs text-white">{td.name}</span>
                <span className="shrink-0 rounded bg-zinc-800 px-1 font-mono text-[9px] uppercase text-zinc-400">{td.priority}</span>
              </div>
              {td.description && <p className="mt-0.5 text-[10px] text-zinc-400">{td.description}</p>}
              <div className="mt-1 flex flex-wrap gap-1">
                {td.requiredSkills.length === 0 && <span className="text-[10px] text-zinc-500">no skill requirement</span>}
                {td.requiredSkills.map((s) => (
                  <span key={s} className="rounded bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[9px] text-cyan-300">{s}</span>
                ))}
              </div>
              <div className="mt-1.5 flex gap-1">
                <StickyDeleteConfirm
                  onConfirm={() => { void remove(td.id); }}
                  armLabel={<><Trash2 className="h-3 w-3" /> delete</>}
                  armAriaLabel={`Delete task ${td.name}`}
                  confirmAriaLabel={`Confirm delete task ${td.name}`}
                  className="inline-flex items-center gap-1 rounded border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-[10px] text-rose-300 hover:bg-rose-500/20"
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── small helpers ────────────────────────────────────────────────────────
function Stat({ label, value, tone = 'default' }: { label: string; value: string | number; tone?: 'default' | 'good' | 'warn' | 'bad' }) {
  const c = tone === 'good' ? 'text-emerald-300' : tone === 'warn' ? 'text-amber-300' : tone === 'bad' ? 'text-rose-300' : 'text-cyan-300';
  return (
    <div className="rounded border border-zinc-800 bg-zinc-900 px-2.5 py-1.5">
      <div className="text-[9px] uppercase tracking-wider text-zinc-400">{label}</div>
      <div className={`mt-0.5 font-mono text-sm ${c}`}>{value}</div>
    </div>
  );
}
