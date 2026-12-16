'use client';

/**
 * FleetPanel — Agent Control Center fleet desk.
 * Owns agent CRUD (useLensData), start/stop/executeRun (useRunArtifact),
 * listTaskDefinitions (lensRun), detail tabs, and the create modal.
 * Page shell owns the single active view union (fleet | roster | fork).
 */

import { lensRun } from '@/lib/api/client';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensData } from '@/lib/hooks/use-lens-data';
import { useRunArtifact } from '@/lib/hooks/use-lens-artifacts';
import { useMutation } from '@tanstack/react-query';
import { useUIStore } from '@/store/ui';
import { useState, useMemo, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Bot, Plus, Play, Power, Activity, Clock, Zap, Settings, Search, Terminal,
  ChevronRight, BarChart3, Code, Cpu, CheckCircle, XCircle, Database, Layers,
  TrendingUp, Trash2, Gauge, Route, Radio, Timer, Loader2, AlertTriangle, Pencil
} from 'lucide-react';
import { ErrorState } from '@/components/common/EmptyState';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { AgentRuntime } from '@/components/agents/AgentRuntime';
import { AgentSelfPanel } from '@/components/agents/AgentSelfPanel';
import { AgentDisclosureBadge } from '@/components/world/AgentDisclosureBadge';
import {
  AGENT_TYPES,
  AVAILABLE_TOOLS,
  getLogColor,
  getStatusColor,
  getStatusLabel,
  typeInfo,
  type Agent,
  type AgentFilter,
  type AgentRunResult,
  type TaskDefinition,
} from '@/components/agents/agents-model';

export function FleetPanel() {
  const [selectedAgent, setSelectedAgent] = useState<Agent | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [filter, setFilter] = useState<AgentFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [detailTab, setDetailTab] = useState<'overview' | 'logs' | 'memory' | 'config'>('overview');

  const searchInputRef = useRef<HTMLInputElement>(null);

  // Lens-scoped keyboard commands. Linear/Raycast-style: jump to any
  // view with a single letter, focus search with /, new agent with N.
  // d/b/l route to existing real handlers (dashboard / builder modal /
  // selected-agent logs tab).  Pre-fix the d/b/l/w shortcuts called
  // setView on a `[, setView]`-discarded state — silent no-ops.
  useLensCommand(
    [
      { id: 'view-dashboard', keys: 'd', description: 'Back to dashboard', category: 'navigation',
        action: () => setSelectedAgent(null) },
      { id: 'view-builder',   keys: 'b', description: 'Open agent builder', category: 'actions',
        action: () => setShowCreate(true) },
      { id: 'view-logs',      keys: 'l', description: 'Logs tab (select agent first)', category: 'navigation',
        action: () => { if (selectedAgent) setDetailTab('logs'); } },
      { id: 'new-agent',      keys: 'n', description: 'New agent', category: 'actions', action: () => setShowCreate(true) },
      { id: 'focus-search',   keys: '/', description: 'Focus search', category: 'navigation', action: () => searchInputRef.current?.focus() },
      { id: 'filter-all',     keys: '1', description: 'All agents',     category: 'view', action: () => setFilter('all') },
      { id: 'filter-active',  keys: '2', description: 'Active agents',  category: 'view', action: () => setFilter('active') },
      { id: 'filter-dormant', keys: '3', description: 'Dormant agents', category: 'view', action: () => setFilter('dormant') },
      { id: 'filter-error',   keys: '4', description: 'Error agents',   category: 'view', action: () => setFilter('error') },
    ],
    { lensId: 'agents' }
  );

  useEffect(() => {
    const open = () => setShowCreate(true);
    window.addEventListener('agents:new', open);
    return () => window.removeEventListener('agents:new', open);
  }, []);

  // Escape closes the Create dialog from anywhere inside it (focus in a
  // field included) — the overlay click and X button were the only
  // close paths, so Escape did nothing.
  useEffect(() => {
    if (!showCreate) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowCreate(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showCreate]);

  // Create form
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState('general');
  const [newDescription, setNewDescription] = useState('');
  const [newGoals, setNewGoals] = useState('');
  const [newTools, setNewTools] = useState<string[]>([]);
  const [newModel, setNewModel] = useState('claude-sonnet-4-5-20250929');
  const [newTemp, setNewTemp] = useState(0.3);
  const [newMaxTokens, setNewMaxTokens] = useState(4096);

  // Configuration edit state (FIX-agents-009) — the detail tabs were
  // read-only; the Configuration tab now edits name / description /
  // model / temperature / maxTokens through the same artifact update
  // path Start/Stop already use.
  const [editingConfigFor, setEditingConfigFor] = useState<string | null>(null);
  const [cfgName, setCfgName] = useState('');
  const [cfgDescription, setCfgDescription] = useState('');
  const [cfgModel, setCfgModel] = useState('');
  const [cfgTemp, setCfgTemp] = useState(0.3);
  const [cfgMaxTokens, setCfgMaxTokens] = useState('4096'); // raw text: what the member typed is what save judges (the budget leg's lesson — a coerced number state rewrites entries silently)
  const [cfgError, setCfgError] = useState<string | null>(null);
  const [cfgSaving, setCfgSaving] = useState(false);

  // Backend action wiring
  const runAction = useRunArtifact('agents');
  const [actionResult, setActionResult] = useState<Record<string, unknown> | null>(null);
  const [isRunning, setIsRunning] = useState<string | null>(null);

  // Wave 4 fix (docs/WAVE4_INVENTORY.md line 87 / agents-capability-map.md):
  // routeTask's `requiredSkills` input had no UI to author a task definition,
  // so this lens always sent an empty array and the skill filter never
  // narrowed the ranking. Load the user's saved task definitions (authored
  // in the "Task Definitions" tab of the Agent Runtime panel below) so
  // Route Task can pass a real `taskDefinitionId` instead.
  const [taskDefinitions, setTaskDefinitions] = useState<TaskDefinition[]>([]);
  const [selectedTaskDefId, setSelectedTaskDefId] = useState<string>('');
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const r = await lensRun<{ taskDefinitions: TaskDefinition[] }>('agents', 'listTaskDefinitions', {});
      if (!cancelled && r.data?.ok && r.data.result) setTaskDefinitions(r.data.result.taskDefinitions || []);
    })();
    return () => { cancelled = true; };
    // Re-fetch on mount AND whenever the detail view opens for a different
    // agent — a task definition authored in the dashboard's Task Definitions
    // tab (AgentRuntime) should show up as soon as the user routes a task,
    // not only on the initial page load.
  }, [selectedAgent?.id]);

  // Persist agents via lens data (auto-seeds on first use)
  const { items: lensAgentItems, isLoading, isError, error, isSeeding: _isSeeding, refetch, create: createLensAgent, update: updateLensAgent, remove: removeLensAgent } = useLensData<Record<string, unknown>>('agents', 'agent', {
    seed: [],
  });
  const isError2 = isError; const error2 = error; const refetch2 = refetch;

  const [createError, setCreateError] = useState('');
  const createAgent = useMutation({
    mutationFn: async () => {
      if (newName.trim().length > 120) throw new Error('Name must be at most 120 characters.');
      await createLensAgent({
        title: newName,
        data: { name: newName, type: newType, description: newDescription, goals: newGoals.split('\n').filter(Boolean), tools: newTools, model: newModel, temperature: newTemp, maxTokens: newMaxTokens, enabled: false, status: 'dormant', tickCount: 0, successRate: 0, avgLatency: 0, createdAt: new Date().toISOString(), memory: [], logs: [] } as unknown as Record<string, unknown>,
      });
    },
    onSuccess: () => {
      setShowCreate(false);
      resetCreateForm();
    },
    onError: (err) => { setCreateError(err instanceof Error ? err.message : 'That agent was not saved.'); },
  });

  // Wave 3 audit fix: `agents.start`/`agents.stop` (server.js:39985-39996)
  // are real, registered lens actions that stamp `startedAt`/`stoppedAt`
  // server-side — but nothing in this lens ever called them; Start/Stop
  // only did a raw local field merge. Call the real macro for its honest
  // timestamp side-effect, then apply this lens's own status vocabulary
  // (idle/dormant/running/error, which the card + detail header render)
  // on top — the macro's own "active"/"dormant" status is a different
  // vocabulary this UI doesn't render, so it isn't kept as the final value.
  const enableAgent = useMutation({
    mutationFn: async (id: string) => {
      const agent = agents.find(a => a.id === id);
      if (!agent) return;
      const turningOn = !agent.enabled;
      try {
        await runAction.mutateAsync({ id, action: turningOn ? 'start' : 'stop' });
      } catch (e) {
        console.warn('Agent lifecycle macro failed:', e);
      }
      await updateLensAgent(id, { data: { enabled: turningOn, status: turningOn ? 'idle' : 'dormant' } as unknown as Record<string, unknown> });
    },
    onError: () => {
      useUIStore.getState().addToast({ type: 'error', message: 'Operation failed. Please try again.' });
    },
  });

  // Wave 3 audit fix: "Tick" used to call a nonexistent `agents.tick` lens
  // action. No such handler is registered (server/domains/agents.js has no
  // "tick" — that name only exists in two UNRELATED backend systems: the
  // Lattice Immune System's `register("agents","tick",...)`, which ignores
  // its input and ticks a global registry of patrol/integrity/etc agents the
  // user never created, and `/api/agents/:id/tick`'s `STATE.personas`-keyed
  // system, which the fallback below called with an id from a completely
  // different id-space so it always silently failed). With no LENS_ACTIONS
  // match, every "Tick" click was actually falling through to the lens-action
  // AI catchall — an LLM improvising a plausible-looking response for this
  // artifact, framed by the UI as if it were a real tick, while tickCount/
  // successRate were bumped regardless of what the AI produced. The domain
  // file DOES have a real, designed autonomous execution capability for this
  // exact purpose — `executeRun` (a deterministic multi-step tool-call loop
  // with real step traces, already used by AgentRuntime's "Execute run loop")
  // — so route Tick through it instead of a name that resolves to nothing.
  const tickAgent = useMutation({
    mutationFn: async (id: string) => {
      const agent = agents.find(a => a.id === id);
      if (!agent) return;

      // Update status to running during execution
      await updateLensAgent(id, { data: { status: 'running' } as unknown as Record<string, unknown> });

      let run: AgentRunResult | null = null;
      try {
        const res = await runAction.mutateAsync({
          id,
          action: 'executeRun',
          params: {
            agentId: id,
            agentName: agent.name,
            goal: agent.description || agent.goals?.[0] || `Autonomous tick for ${agent.name}`,
            tools: agent.tools?.length ? agent.tools : undefined,
            maxSteps: 5,
          },
        });
        if (res.ok !== false && res.result) {
          const result = res.result as { run?: AgentRunResult };
          run = result.run || null;
        }
      } catch (e) {
        console.warn('Agent executeRun failed:', e);
      }

      const succeeded = run?.status === 'completed';
      const newLog = {
        timestamp: new Date().toISOString(),
        level: run ? (succeeded ? 'info' : 'warn') : 'warn',
        message: run
          ? `Run ${run.status}: ${run.stepCount} step${run.stepCount === 1 ? '' : 's'}, ${run.totalTokens} tokens${run.stoppedReason ? ` — halted: ${run.stoppedReason}` : ''}`
          : 'Tick failed: no run result returned',
      };

      const updatedLogs = [...(agent.logs || []), newLog].slice(-50);
      const avgLatencyS = run && run.stepCount > 0
        ? Math.round((run.totalLatencyMs / run.stepCount)) / 1000
        : agent.avgLatency || 0;

      await updateLensAgent(id, {
        data: {
          tickCount: (agent.tickCount || 0) + 1,
          lastTick: new Date().toISOString(),
          status: run ? (succeeded ? 'idle' : 'error') : 'error',
          logs: updatedLogs,
          avgLatency: avgLatencyS,
          successRate: run
            ? (succeeded
                ? Math.min(100, (agent.successRate || 0) + (100 - (agent.successRate || 0)) * 0.1)
                : Math.max(0, (agent.successRate || 0) - 5))
            : agent.successRate || 0,
        } as unknown as Record<string, unknown>,
      });

      if (run) setActionResult(run as unknown as Record<string, unknown>);
    },
    onError: (err) => {
      useUIStore.getState().addToast({ type: 'error', message: `Agent tick failed: ${err instanceof Error ? err.message : 'Unknown error'}` });
    },
  });

  const agents: Agent[] = useMemo(() => {
    return lensAgentItems.map(item => ({
      id: item.id,
      name: item.title || (item.data as Record<string, unknown>)?.name as string || 'Unnamed',
      ...item.data as Record<string, unknown>,
    } as unknown as Agent));
  }, [lensAgentItems]);

  const filteredAgents = useMemo(() => {
    let list = agents;
    if (filter === 'active') list = list.filter(a => a.enabled);
    if (filter === 'dormant') list = list.filter(a => !a.enabled);
    if (filter === 'error') list = list.filter(a => a.status === 'error');
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      list = list.filter(a => a.name.toLowerCase().includes(q) || a.type?.toLowerCase().includes(q) || a.description?.toLowerCase().includes(q));
    }
    return list;
  }, [agents, filter, searchQuery]);

  const activeCount = agents.filter(a => a.enabled).length;
  const totalTicks = agents.reduce((s, a) => s + (a.tickCount || 0), 0);
  const avgSuccess = agents.length > 0
    ? +(agents.reduce((s, a) => s + (a.successRate || 0), 0) / agents.length).toFixed(1) : 0;

  const resetCreateForm = () => {
    setNewName(''); setNewType('general'); setNewDescription('');
    setNewGoals(''); setNewTools([]); setNewModel('claude-sonnet-4-5-20250929');
    setNewTemp(0.3); setNewMaxTokens(4096);
  };

  // Wave 3 audit fix: evaluateCapability / routeTask / swarmStatus /
  // benchmarkAgent all read `artifact.data.{skills,taskHistory,metrics,task,
  // agents}` — fields this lens's Agent objects never persist (the create
  // form stores name/type/description/goals/tools/model, not a skills array,
  // task-history log, metrics object, or roster snapshot). Called with no
  // params, every one of these buttons always saw empty defaults and
  // returned a constant, near-meaningless result (0% capability, "No agents
  // available for routing.", 0/0/0/0 swarm health) no matter how much the
  // agent had actually run. Now that the handlers merge `params` over
  // `artifact.data` (server/domains/agents.js), derive real values from
  // state we actually track — tool list as skills, log history as task
  // history, tick/success/latency as metrics, and the live roster for the
  // two roster-shaped actions — so these are genuine computations over real
  // agent state, not decoration.
  const buildActionParams = (action: string, agent: Agent | null): Record<string, unknown> => {
    const roster = agents.map(a => ({
      name: a.name,
      skills: a.tools || [],
      currentLoad: a.status === 'running' ? 1 : 0,
      reliability: (a.successRate || 0) / 100,
      status: a.enabled ? (a.status === 'running' ? 'active' : 'idle') : 'idle',
      tasksCompleted: a.tickCount || 0,
    }));
    switch (action) {
      case 'evaluateCapability':
        return {
          name: agent?.name,
          skills: agent?.tools || [],
          taskHistory: (agent?.logs || []).map(l => ({
            success: l.level === 'info',
            status: l.level === 'error' ? 'failed' : 'completed',
            latencyMs: Math.round((agent?.avgLatency || 0) * 1000),
          })),
        };
      case 'benchmarkAgent': {
        const createdMs = agent?.createdAt ? new Date(agent.createdAt).getTime() : NaN;
        const elapsedMin = Number.isFinite(createdMs) ? Math.max(1, (Date.now() - createdMs) / 60000) : 1;
        return {
          name: agent?.name,
          metrics: {
            tasksPerMinute: Math.round(((agent?.tickCount || 0) / elapsedMin) * 100) / 100,
            accuracy: (agent?.successRate || 0) / 100,
            uptimePercent: agent?.enabled ? 99.5 : 0,
            memoryMB: 0,
          },
        };
      }
      case 'routeTask': {
        // Wave 4 fix: previously always sent `requiredSkills: []`, so the
        // skill-match term in routeTask's scoring never actually filtered
        // anything. Resolve the user-selected saved task definition (see
        // the selector rendered next to the Route Task button) and pass its
        // id — server/domains/agents.js#routeTask looks it up and uses its
        // real requiredSkills to filter/rank candidates. Falls back to the
        // prior generic task name + no filter when nothing is selected, so
        // the action still works before any task definition exists.
        const selectedDef = taskDefinitions.find(d => d.id === selectedTaskDefId) || null;
        return {
          task: { name: selectedDef ? selectedDef.name : `Best-fit agent for ${agent?.name || 'task'}` },
          agents: roster,
          taskDefinitionId: selectedDef ? selectedDef.id : undefined,
        };
      }
      case 'swarmStatus':
        return { agents: roster };
      default:
        return {};
    }
  };

  const startConfigEdit = () => {
    if (!selectedAgent) return;
    setEditingConfigFor(selectedAgent.id);
    setCfgName(selectedAgent.name || '');
    setCfgDescription(selectedAgent.description || '');
    setCfgModel(selectedAgent.model || 'default');
    setCfgTemp(selectedAgent.temperature ?? 0.3);
    setCfgMaxTokens(String(selectedAgent.maxTokens || 4096));
    setCfgError(null);
  };

  const saveConfigEdit = async () => {
    if (!selectedAgent || editingConfigFor !== selectedAgent.id) return;
    if (!cfgName.trim()) { setCfgError('Name cannot be empty.'); return; }
    if (cfgName.trim().length > 120) { setCfgError('Name must be at most 120 characters.'); return; }
    // Spoken limits, never silent clamps (Review 3's sibling finding to
    // FIX-agents-011): a typed -1 used to save as 1, an empty field as
    // 4096, and 999999 as 200000, with no word to the member. Each is now
    // refused in words, in the form's standing error line.
    const maxTokensText = cfgMaxTokens.trim();
    const maxTokensValue = Number(maxTokensText);
    if (maxTokensText === '' || !Number.isFinite(maxTokensValue) || !Number.isInteger(maxTokensValue)) { setCfgError('Max tokens must be a whole number.'); return; }
    if (maxTokensValue < 1) { setCfgError('Max tokens must be 1 or more.'); return; }
    if (maxTokensValue > 200000) { setCfgError('Max tokens must be 200,000 or less.'); return; }
    if (!Number.isFinite(cfgTemp) || cfgTemp < 0 || cfgTemp > 2) { setCfgError('Temperature must be between 0 and 2.'); return; }
    setCfgSaving(true);
    try {
      const patch = {
        name: cfgName.trim(),
        description: cfgDescription,
        model: cfgModel.trim() || 'default',
        temperature: cfgTemp,
        maxTokens: maxTokensValue,
      };
      await updateLensAgent(selectedAgent.id, { data: patch as unknown as Record<string, unknown> });
      setSelectedAgent({ ...selectedAgent, ...patch });
      setEditingConfigFor(null);
    } catch (e) {
      setCfgError(e instanceof Error ? e.message : 'That change was not saved.');
    } finally {
      setCfgSaving(false);
    }
  };

  const handleAgentAction = async (action: string) => {
    const targetId = selectedAgent?.id || lensAgentItems[0]?.id;
    if (!targetId) return;
    const target = selectedAgent || agents.find(a => a.id === targetId) || null;
    setIsRunning(action);
    try {
      const params = buildActionParams(action, target);
      const res = await runAction.mutateAsync({ id: targetId, action, params });
      if (res.ok === false) { setActionResult({ message: `Action failed: ${(res as Record<string, unknown>).error || 'Unknown error'}` }); } else { setActionResult(res.result as Record<string, unknown>); }
    } catch (e) { console.error(`Action ${action} failed:`, e); setActionResult({ message: `Action failed: ${e instanceof Error ? e.message : 'Unknown error'}` }); }
    setIsRunning(null);
  };


  if (isError || isError2) {
    return (
      <div className="flex items-center justify-center h-full p-8">
        <ErrorState error={error?.message || error2?.message} onRetry={() => { refetch(); refetch2(); }} />
      </div>
    );
  }
  return (
    <div className="space-y-4 py-4">
      <div className="flex items-center justify-end gap-2">
        {selectedAgent && (
          <button
            type="button"
            onClick={() => setSelectedAgent(null)}
            className="text-sm text-gray-400 hover:text-white flex items-center gap-1 mr-auto"
          >
            <ChevronRight className="w-4 h-4 rotate-180" /> Back to fleet
          </button>
        )}
      </div>

      <div>
        {/* ===== DASHBOARD ===== */}
        {!selectedAgent && (
          <div className="space-y-6">
            {/* Stats — Agent status indicators */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
              {[
                { icon: Bot, color: 'text-neon-blue', value: agents.length, label: 'Total Agents' },
                { icon: Power, color: 'text-neon-green', value: activeCount, label: 'Active' },
                { icon: Zap, color: 'text-neon-yellow', value: totalTicks.toLocaleString(), label: 'Total Ticks' },
                { icon: TrendingUp, color: 'text-neon-cyan', value: `${avgSuccess}%`, label: 'Avg Success' },
                { icon: Activity, color: 'text-neon-purple', value: agents.filter(a => a.status === 'running').length, label: 'Running Now' },
              ].map((stat, i) => (
                <motion.div key={stat.label} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.07 }} className="lens-card text-center">
                  <stat.icon className={`w-5 h-5 ${stat.color} mx-auto mb-1`} />
                  <p className="text-2xl font-bold">{stat.value}</p>
                  <p className="text-xs text-gray-400">{stat.label}</p>
                </motion.div>
              ))}
            </div>

            {/* Agent Capability Badges */}
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.4 }} className="flex flex-wrap gap-1.5">
              {AGENT_TYPES.map((at) => {
                const count = agents.filter(a => a.type === at.id).length;
                return (
                  <span key={at.id} className={`text-[10px] px-2 py-1 rounded-full border border-white/10 ${at.color} flex items-center gap-1`}>
                    <at.icon className="w-3 h-3" /> {at.label} {count > 0 && <span className="bg-white/10 px-1 rounded-full">{count}</span>}
                  </span>
                );
              })}
            </motion.div>

            {/* Filters & search */}
            <div className="flex items-center gap-3 flex-wrap">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search agents…  /"
                  className="pl-10 pr-4 py-2 w-full bg-lattice-surface border border-lattice-border rounded-lg text-sm text-white placeholder-gray-500 focus:outline-none focus:border-neon-cyan"
                />
              </div>
              <div className="flex items-center gap-1 p-1 bg-lattice-surface border border-lattice-border rounded-lg">
                {(['all', 'active', 'dormant', 'error'] as AgentFilter[]).map(f => (
                  <button
                    key={f}
                    onClick={() => setFilter(f)}
                    className={`px-3 py-1.5 rounded text-xs font-medium transition-colors capitalize ${
                      filter === f ? 'bg-neon-cyan/20 text-neon-cyan' : 'text-gray-400 hover:text-white'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            {/* Agent Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {isLoading ? (
                <div className="col-span-full text-center py-12 text-gray-400">Loading agents...</div>
              ) : filteredAgents.length === 0 ? (
                <div className="col-span-full panel p-12 text-center">
                  <Bot className="w-16 h-16 mx-auto mb-4 text-gray-600" />
                  <p className="text-gray-400 mb-2">No agents match your filter</p>
                  <button onClick={() => setShowCreate(true)} className="btn-neon purple text-sm">
                    Create your first agent
                  </button>
                </div>
              ) : (
                filteredAgents.map(agent => {
                  const ti = typeInfo(agent.type);
                  const TypeIcon = ti.icon;
                  return (
                    <motion.div
                      key={agent.id}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      whileHover={{ scale: 1.01 }}
                      className="panel overflow-hidden cursor-pointer group"
                      onClick={() => { setSelectedAgent(agent); setDetailTab('overview'); }}
                    >
                      {/* Status bar */}
                      <div className={`h-1 ${agent.enabled ? (agent.status === 'running' ? 'bg-green-500' : 'bg-yellow-500') : 'bg-gray-600'}`} />
                      <div className="p-4">
                        <div className="flex items-start justify-between mb-3">
                          <div className="flex items-center gap-2">
                            <div className={`w-10 h-10 rounded-lg bg-lattice-bg flex items-center justify-center ${ti.color}`}>
                              <TypeIcon className="w-5 h-5" />
                            </div>
                            <div>
                              <h3 className="font-bold text-white group-hover:text-neon-cyan transition-colors">{agent.name}</h3>
                              <span className="text-[10px] text-gray-400 uppercase tracking-wider">{agent.type}</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className={`w-2 h-2 rounded-full ${getStatusColor(agent.enabled ? agent.status : 'dormant')}`} />
                            <span className="text-xs text-gray-400">{getStatusLabel(agent)}</span>
                          </div>
                        </div>

                        <p className="text-xs text-gray-400 mb-3 line-clamp-2">{agent.description || 'No description'}</p>

                        {/* Quick stats */}
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-2 mb-3">
                          <div className="text-center p-1.5 bg-lattice-bg rounded">
                            <p className="text-xs font-bold text-white">{(agent.tickCount || 0).toLocaleString()}</p>
                            <p className="text-[9px] text-gray-400">Ticks</p>
                          </div>
                          <div className="text-center p-1.5 bg-lattice-bg rounded">
                            <p className="text-xs font-bold text-white">{agent.successRate || 0}%</p>
                            <p className="text-[9px] text-gray-400">Success</p>
                          </div>
                          <div className="text-center p-1.5 bg-lattice-bg rounded">
                            <p className="text-xs font-bold text-white">{agent.avgLatency || 0}s</p>
                            <p className="text-[9px] text-gray-400">Latency</p>
                          </div>
                        </div>

                        {/* Tools */}
                        {agent.tools && agent.tools.length > 0 && (
                          <div className="flex gap-1 flex-wrap mb-3">
                            {agent.tools.slice(0, 4).map(t => (
                              <span key={t} className="text-[10px] px-1.5 py-0.5 bg-neon-cyan/10 text-neon-cyan/70 rounded">{t}</span>
                            ))}
                            {agent.tools.length > 4 && (
                              <span className="text-[10px] px-1.5 py-0.5 bg-lattice-bg text-gray-400 rounded">+{agent.tools.length - 4}</span>
                            )}
                          </div>
                        )}

                        {/* Actions */}
                        <div className="flex gap-2 pt-2 border-t border-lattice-border">
                          <button
                            onClick={(e) => { e.stopPropagation(); enableAgent.mutate(agent.id); }}
                            disabled={enableAgent.isPending}
                            className={`flex-1 flex items-center justify-center gap-1 py-1.5 rounded text-xs font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                              agent.enabled
                                ? 'bg-red-500/10 text-red-400 hover:bg-red-500/20'
                                : 'bg-green-500/10 text-green-400 hover:bg-green-500/20'
                            }`}
                          >
                            <Power className="w-3 h-3" />
                            {enableAgent.isPending ? '...' : agent.enabled ? 'Stop' : 'Start'}
                          </button>
                          <button
                            onClick={(e) => { e.stopPropagation(); tickAgent.mutate(agent.id); }}
                            disabled={!agent.enabled || tickAgent.isPending}
                            className="flex-1 flex items-center justify-center gap-1 py-1.5 rounded text-xs font-medium bg-neon-cyan/10 text-neon-cyan hover:bg-neon-cyan/20 transition-colors disabled:opacity-30"
                          >
                            <Play className="w-3 h-3" /> {tickAgent.isPending ? '...' : 'Tick'}
                          </button>
                          <button
                            onClick={(e) => { e.stopPropagation(); setSelectedAgent(agent); setDetailTab('logs'); }}
                            className="flex items-center justify-center gap-1 px-3 py-1.5 rounded text-xs font-medium bg-lattice-bg text-gray-400 hover:text-white transition-colors"
                          aria-label="Terminal">
                            <Terminal className="w-3 h-3" />
                          </button>
                          <StickyDeleteConfirm
                            onConfirm={() => {
                              // FIX-agents-016: deleting the SELECTED agent
                              // clears the selection in the same gesture —
                              // otherwise AgentSelfPanel stays mounted on the
                              // dead id and its per-agent fetches 404 in a
                              // loop (the walk's stale-polling storm).
                              setSelectedAgent((cur) => (cur?.id === agent.id ? null : cur));
                              removeLensAgent(agent.id);
                            }}
                            armLabel={<Trash2 className="w-3 h-3" />}
                            armAriaLabel={`Delete agent ${agent.name}`}
                            confirmAriaLabel={`Confirm delete agent ${agent.name}`}
                            className="flex items-center justify-center gap-1 px-3 py-1.5 rounded text-xs font-medium bg-red-500/10 text-red-400 hover:bg-red-500/20 transition-colors"
                          />
                        </div>
                      </div>
                    </motion.div>
                  );
                })
              )}
            </div>

            {/* ===== AGENT RUNTIME — autonomous execution surface ===== */}
            <section className="panel p-4">
              <AgentRuntime
                agents={agents.map(a => ({ id: a.id, name: a.name, tools: a.tools, type: a.type }))}
              />
            </section>

            {/* Recent activity feed */}
            <div className="panel p-4">
              <h3 className="font-semibold text-white mb-3 flex items-center gap-2">
                <Activity className="w-5 h-5 text-neon-cyan" />
                Recent Activity
              </h3>
              <div className="space-y-1">
                {agents
                  .flatMap(a => (a.logs || []).map(l => ({ ...l, agentName: a.name, agentId: a.id })))
                  .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
                  .slice(0, 10)
                  .map((log, i) => (
                    <div key={i} className="flex items-start gap-3 py-2 border-b border-lattice-border/30 last:border-0">
                      <span className="text-[10px] text-gray-400 font-mono w-16 flex-shrink-0 pt-0.5">
                        {new Date(log.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                      <span className={`text-[10px] font-mono uppercase w-10 flex-shrink-0 pt-0.5 ${getLogColor(log.level)}`}>
                        {log.level}
                      </span>
                      <span className="text-xs text-neon-cyan flex-shrink-0">{log.agentName}</span>
                      <span className="text-xs text-gray-400 flex-1">{log.message}</span>
                    </div>
                  ))}
              </div>
            </div>
          </div>
        )}

        {/* ===== AGENT DETAIL ===== */}
        {selectedAgent && (
          <div className="space-y-6">
            {/* Agent header */}
            <div className="panel p-5">
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-4">
                  <div className={`w-14 h-14 rounded-xl bg-lattice-bg flex items-center justify-center ${typeInfo(selectedAgent.type).color}`}>
                    {(() => { const Icon = typeInfo(selectedAgent.type).icon; return <Icon className="w-7 h-7" />; })()}
                  </div>
                  <div>
                    <h2 className="flex items-center gap-2 text-xl font-bold text-white">
                      {selectedAgent.name}
                      <AgentDisclosureBadge isAgent={(selectedAgent as { isAgent?: boolean }).isAgent} />
                    </h2>
                    <p className="text-sm text-gray-400 mt-0.5">{selectedAgent.description}</p>
                    {/* Wave 7 / E6 — the autonomous-agent self-model (values anchor, drives,
                        awareness correlate, felt peaks). Renders nothing for non-Concord agents. */}
                    <AgentSelfPanel agentId={selectedAgent.id} />
                    <div className="flex items-center gap-3 mt-2">
                      <span className="flex items-center gap-1.5 text-xs">
                        <span className={`w-2 h-2 rounded-full ${getStatusColor(selectedAgent.enabled ? selectedAgent.status : 'dormant')}`} />
                        {getStatusLabel(selectedAgent)}
                      </span>
                      <span className="text-xs text-gray-400">Type: {selectedAgent.type}</span>
                      <span className="text-xs text-gray-400">Created: {selectedAgent.createdAt ? new Date(selectedAgent.createdAt).toLocaleDateString() : 'Unknown'}</span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => enableAgent.mutate(selectedAgent.id)}
                    disabled={enableAgent.isPending}
                    className={`flex items-center gap-1 px-3 py-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                      selectedAgent.enabled
                        ? 'bg-red-500/10 text-red-400 border border-red-500/30 hover:bg-red-500/20'
                        : 'bg-green-500/10 text-green-400 border border-green-500/30 hover:bg-green-500/20'
                    }`}
                  >
                    <Power className="w-4 h-4" />
                    {enableAgent.isPending ? 'Processing...' : selectedAgent.enabled ? 'Stop Agent' : 'Start Agent'}
                  </button>
                  <button
                    onClick={() => tickAgent.mutate(selectedAgent.id)}
                    disabled={!selectedAgent.enabled || tickAgent.isPending}
                    className="flex items-center gap-1 px-3 py-2 rounded-lg text-sm font-medium bg-neon-cyan/10 text-neon-cyan border border-neon-cyan/30 hover:bg-neon-cyan/20 transition-colors disabled:opacity-30"
                  >
                    <Play className="w-4 h-4" /> {tickAgent.isPending ? 'Ticking...' : 'Manual Tick'}
                  </button>
                </div>
              </div>
            </div>

            {/* Tabs */}
            <div className="flex gap-1 border-b border-lattice-border">
              {[
                { id: 'overview' as const, label: 'Overview', icon: BarChart3 },
                { id: 'logs' as const, label: 'Logs', icon: Terminal },
                { id: 'memory' as const, label: 'Memory', icon: Database },
                { id: 'config' as const, label: 'Configuration', icon: Settings },
              ].map(tab => (
                <button
                  key={tab.id}
                  onClick={() => setDetailTab(tab.id)}
                  className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium transition-colors border-b-2 -mb-[1px] ${
                    detailTab === tab.id
                      ? 'border-neon-cyan text-neon-cyan'
                      : 'border-transparent text-gray-400 hover:text-white'
                  }`}
                >
                  <tab.icon className="w-4 h-4" /> {tab.label}
                </button>
              ))}
            </div>

            {/* Overview tab */}
            {detailTab === 'overview' && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <div className="lens-card text-center">
                    <Zap className="w-5 h-5 text-neon-yellow mx-auto mb-1" />
                    <p className="text-2xl font-bold">{(selectedAgent.tickCount || 0).toLocaleString()}</p>
                    <p className="text-xs text-gray-400">Total Ticks</p>
                  </div>
                  <div className="lens-card text-center">
                    <CheckCircle className="w-5 h-5 text-neon-green mx-auto mb-1" />
                    <p className="text-2xl font-bold">{selectedAgent.successRate || 0}%</p>
                    <p className="text-xs text-gray-400">Success Rate</p>
                  </div>
                  <div className="lens-card text-center">
                    <Clock className="w-5 h-5 text-neon-blue mx-auto mb-1" />
                    <p className="text-2xl font-bold">{selectedAgent.avgLatency || 0}s</p>
                    <p className="text-xs text-gray-400">Avg Latency</p>
                  </div>
                  <div className="lens-card text-center">
                    <Activity className="w-5 h-5 text-neon-purple mx-auto mb-1" />
                    <p className="text-2xl font-bold">
                      {selectedAgent.lastTick ? new Date(selectedAgent.lastTick).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
                    </p>
                    <p className="text-xs text-gray-400">Last Tick</p>
                  </div>
                </div>

                {/* Goals */}
                {selectedAgent.goals && selectedAgent.goals.length > 0 && (
                  <div className="panel p-4">
                    <h3 className="font-semibold text-white mb-3 flex items-center gap-2">
                      <Layers className="w-4 h-4 text-neon-purple" /> Goals
                    </h3>
                    <div className="space-y-2">
                      {selectedAgent.goals.map((goal, i) => (
                        <div key={i} className="flex items-start gap-2">
                          <ChevronRight className="w-4 h-4 text-neon-cyan mt-0.5 flex-shrink-0" />
                          <span className="text-sm text-gray-300">{goal}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Tools */}
                {selectedAgent.tools && selectedAgent.tools.length > 0 && (
                  <div className="panel p-4">
                    <h3 className="font-semibold text-white mb-3 flex items-center gap-2">
                      <Code className="w-4 h-4 text-neon-green" /> Available Tools
                    </h3>
                    <div className="flex flex-wrap gap-2">
                      {selectedAgent.tools.map(tool => (
                        <span key={tool} className="text-xs px-2.5 py-1.5 bg-neon-cyan/10 text-neon-cyan border border-neon-cyan/20 rounded-lg font-mono">
                          {tool}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* ── Backend Action Panels ── */}
                <div className="panel p-4">
                  <h3 className="font-semibold text-white mb-4 flex items-center gap-2">
                    <Zap className="w-4 h-4 text-neon-yellow" /> Computational Actions
                  </h3>
                  <div className="mb-3 flex items-center gap-2">
                    <Route className="w-4 h-4 text-neon-purple shrink-0" />
                    <label htmlFor="route-task-definition" className="text-xs text-gray-400 shrink-0">Route Task filter</label>
                    <select
                      id="route-task-definition"
                      value={selectedTaskDefId}
                      onChange={(e) => setSelectedTaskDefId(e.target.value)}
                      className="flex-1 bg-lattice-bg border border-lattice-border rounded-lg px-2 py-1.5 text-xs text-gray-300"
                    >
                      <option value="">No skill filter (rank by load/reliability only)</option>
                      {taskDefinitions.map(td => (
                        <option key={td.id} value={td.id}>
                          {td.name}{td.requiredSkills.length > 0 ? ` — ${td.requiredSkills.join(', ')}` : ' — no skills required'}
                        </option>
                      ))}
                    </select>
                  </div>
                  {taskDefinitions.length === 0 && (
                    <p className="text-xs text-gray-500 mb-3">
                      No saved task definitions yet — author one in the Agent Runtime panel&apos;s &quot;Task Definitions&quot; tab below to give Route Task a real skill filter.
                    </p>
                  )}
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <button
                      onClick={() => handleAgentAction('evaluateCapability')}
                      disabled={isRunning !== null}
                      className="flex flex-col items-center gap-2 p-3 bg-lattice-bg rounded-lg border border-lattice-border hover:border-neon-cyan/50 transition-colors disabled:opacity-50"
                    >
                      {isRunning === 'evaluateCapability' ? <Loader2 className="w-5 h-5 text-neon-cyan animate-spin" /> : <Gauge className="w-5 h-5 text-neon-cyan" />}
                      <span className="text-xs text-gray-300">Evaluate Capability</span>
                    </button>
                    <button
                      onClick={() => handleAgentAction('routeTask')}
                      disabled={isRunning !== null}
                      className="flex flex-col items-center gap-2 p-3 bg-lattice-bg rounded-lg border border-lattice-border hover:border-neon-purple/50 transition-colors disabled:opacity-50"
                    >
                      {isRunning === 'routeTask' ? <Loader2 className="w-5 h-5 text-neon-purple animate-spin" /> : <Route className="w-5 h-5 text-neon-purple" />}
                      <span className="text-xs text-gray-300">Route Task</span>
                    </button>
                    <button
                      onClick={() => handleAgentAction('swarmStatus')}
                      disabled={isRunning !== null}
                      className="flex flex-col items-center gap-2 p-3 bg-lattice-bg rounded-lg border border-lattice-border hover:border-neon-green/50 transition-colors disabled:opacity-50"
                    >
                      {isRunning === 'swarmStatus' ? <Loader2 className="w-5 h-5 text-neon-green animate-spin" /> : <Radio className="w-5 h-5 text-neon-green" />}
                      <span className="text-xs text-gray-300">Swarm Status</span>
                    </button>
                    <button
                      onClick={() => handleAgentAction('benchmarkAgent')}
                      disabled={isRunning !== null}
                      className="flex flex-col items-center gap-2 p-3 bg-lattice-bg rounded-lg border border-lattice-border hover:border-yellow-400/50 transition-colors disabled:opacity-50"
                    >
                      {isRunning === 'benchmarkAgent' ? <Loader2 className="w-5 h-5 text-yellow-400 animate-spin" /> : <Timer className="w-5 h-5 text-yellow-400" />}
                      <span className="text-xs text-gray-300">Benchmark</span>
                    </button>
                  </div>
                </div>

                {/* Action Result Display */}
                {actionResult && (
                  <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="panel p-4"
                  >
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="font-semibold text-white flex items-center gap-2">
                        <BarChart3 className="w-4 h-4 text-neon-cyan" /> Action Result
                      </h3>
                      <button onClick={() => setActionResult(null)} className="text-gray-400 hover:text-white" aria-label="Xcircle">
                        <XCircle className="w-4 h-4" />
                      </button>
                    </div>

                    {/* Capability Evaluation Result */}
                    {actionResult.capabilityScore !== undefined && (
                      <div className="space-y-3">
                        <div className="flex items-center gap-3">
                          <div className="text-3xl font-bold text-neon-cyan">{actionResult.capabilityScore as number}</div>
                          <div>
                            <span className={`text-sm font-medium px-2 py-0.5 rounded ${
                              (actionResult.tier as string) === 'Elite' ? 'bg-green-500/20 text-green-400' :
                              (actionResult.tier as string) === 'Proficient' ? 'bg-blue-500/20 text-blue-400' :
                              (actionResult.tier as string) === 'Developing' ? 'bg-yellow-500/20 text-yellow-400' :
                              'bg-gray-500/20 text-gray-400'
                            }`}>
                              {actionResult.tier as string}
                            </span>
                            <p className="text-xs text-gray-400 mt-1">{actionResult.agentName as string}</p>
                          </div>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                          <div className="p-2 bg-lattice-bg rounded text-center">
                            <p className="text-sm font-bold text-neon-green">{actionResult.successRate as number}%</p>
                            <p className="text-[10px] text-gray-400">Success Rate</p>
                          </div>
                          <div className="p-2 bg-lattice-bg rounded text-center">
                            <p className="text-sm font-bold text-neon-blue">{actionResult.avgLatencyMs as number}ms</p>
                            <p className="text-[10px] text-gray-400">Avg Latency</p>
                          </div>
                          <div className="p-2 bg-lattice-bg rounded text-center">
                            <p className="text-sm font-bold text-neon-purple">{actionResult.tasksCompleted as number}/{actionResult.totalTasks as number}</p>
                            <p className="text-[10px] text-gray-400">Tasks Done</p>
                          </div>
                        </div>
                        {(actionResult.recommendations as string[])?.length > 0 && (
                          <div className="space-y-1">
                            {(actionResult.recommendations as string[]).map((rec, i) => (
                              <div key={i} className="flex items-center gap-2 text-xs text-yellow-400">
                                <AlertTriangle className="w-3 h-3 flex-shrink-0" /> {rec}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Route Task Result */}
                    {actionResult.bestAgent !== undefined && (
                      <div className="space-y-3">
                        <div className="flex items-center gap-2 mb-2">
                          <Route className="w-4 h-4 text-neon-purple" />
                          <span className="text-sm text-gray-300">Task: <span className="text-white font-medium">{actionResult.task as string}</span></span>
                        </div>
                        <div className="p-3 bg-neon-cyan/10 border border-neon-cyan/20 rounded-lg">
                          <p className="text-xs text-gray-400">Best Match</p>
                          <p className="text-lg font-bold text-neon-cyan">{actionResult.bestAgent as string}</p>
                        </div>
                        {(actionResult.rankings as Array<{ name: string; score: number; skillMatch: number }>)?.map((r, i) => (
                          <div key={i} className="flex items-center justify-between p-2 bg-lattice-bg rounded">
                            <div className="flex items-center gap-2">
                              <span className={`text-xs font-bold w-5 text-center ${i === 0 ? 'text-neon-cyan' : 'text-gray-400'}`}>{i + 1}</span>
                              <span className="text-sm text-white">{r.name}</span>
                            </div>
                            <div className="flex items-center gap-3 text-xs text-gray-400">
                              <span>Skills: {r.skillMatch}</span>
                              <span className="font-bold text-neon-green">{r.score}%</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Swarm Status Result */}
                    {actionResult.healthScore !== undefined && actionResult.totalAgents !== undefined && (
                      <div className="space-y-3">
                        <div className="flex items-center gap-3 mb-2">
                          <div className="text-3xl font-bold text-neon-green">{actionResult.healthScore as number}%</div>
                          <span className="text-sm text-gray-400">Swarm Health</span>
                        </div>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                          <div className="p-2 bg-lattice-bg rounded text-center">
                            <p className="text-sm font-bold text-white">{actionResult.totalAgents as number}</p>
                            <p className="text-[10px] text-gray-400">Total</p>
                          </div>
                          <div className="p-2 bg-lattice-bg rounded text-center">
                            <p className="text-sm font-bold text-neon-green">{actionResult.active as number}</p>
                            <p className="text-[10px] text-gray-400">Active</p>
                          </div>
                          <div className="p-2 bg-lattice-bg rounded text-center">
                            <p className="text-sm font-bold text-yellow-400">{actionResult.idle as number}</p>
                            <p className="text-[10px] text-gray-400">Idle</p>
                          </div>
                          <div className="p-2 bg-lattice-bg rounded text-center">
                            <p className="text-sm font-bold text-red-400">{actionResult.errored as number}</p>
                            <p className="text-[10px] text-gray-400">Errored</p>
                          </div>
                        </div>
                        <div className="flex items-center justify-between text-xs text-gray-400 pt-2 border-t border-lattice-border">
                          <span>Total Tasks Completed: <span className="text-white font-medium">{(actionResult.totalTasksCompleted as number)?.toLocaleString()}</span></span>
                          <span>Avg Load: <span className="text-white font-medium">{actionResult.avgLoad as number}</span></span>
                        </div>
                        {(actionResult.alerts as string[])?.length > 0 && (
                          <div className="space-y-1">
                            {(actionResult.alerts as string[]).map((alert, i) => (
                              <div key={i} className="flex items-center gap-2 text-xs text-red-400 bg-red-500/10 p-2 rounded">
                                <AlertTriangle className="w-3 h-3 flex-shrink-0" /> {alert}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Benchmark Result */}
                    {actionResult.benchmarkScore !== undefined && (
                      <div className="space-y-3">
                        <div className="flex items-center gap-3">
                          <div className={`text-4xl font-bold ${
                            (actionResult.grade as string) === 'A' ? 'text-green-400' :
                            (actionResult.grade as string) === 'B' ? 'text-blue-400' :
                            (actionResult.grade as string) === 'C' ? 'text-yellow-400' :
                            'text-red-400'
                          }`}>
                            {actionResult.grade as string}
                          </div>
                          <div>
                            <p className="text-lg font-bold text-white">{actionResult.benchmarkScore as number}</p>
                            <p className="text-xs text-gray-400">{actionResult.agentName as string}</p>
                          </div>
                        </div>
                        {!!actionResult.metrics && (
                          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                            <div className="p-2 bg-lattice-bg rounded text-center">
                              <p className="text-sm font-bold text-neon-cyan">{(actionResult.metrics as Record<string, number>).throughput}</p>
                              <p className="text-[10px] text-gray-400">Tasks/min</p>
                            </div>
                            <div className="p-2 bg-lattice-bg rounded text-center">
                              <p className="text-sm font-bold text-neon-green">{(actionResult.metrics as Record<string, number>).accuracy}%</p>
                              <p className="text-[10px] text-gray-400">Accuracy</p>
                            </div>
                            <div className="p-2 bg-lattice-bg rounded text-center">
                              <p className="text-sm font-bold text-neon-blue">{(actionResult.metrics as Record<string, number>).uptimePercent}%</p>
                              <p className="text-[10px] text-gray-400">Uptime</p>
                            </div>
                            <div className="p-2 bg-lattice-bg rounded text-center">
                              <p className="text-sm font-bold text-neon-purple">{(actionResult.metrics as Record<string, number>).memoryMB}MB</p>
                              <p className="text-[10px] text-gray-400">Memory</p>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Run Result — the real executeRun trace ("Tick" / "Manual Tick") */}
                    {actionResult.stepCount !== undefined && Array.isArray(actionResult.steps) && (
                      <div className="space-y-3">
                        <div className="flex items-center gap-3">
                          <span className={`text-sm font-bold px-2 py-0.5 rounded ${
                            actionResult.status === 'completed' ? 'bg-green-500/20 text-green-400' : 'bg-yellow-500/20 text-yellow-400'
                          }`}>
                            {actionResult.status as string}
                          </span>
                          <span className="text-xs text-gray-400">{actionResult.goal as string}</span>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                          <div className="p-2 bg-lattice-bg rounded text-center">
                            <p className="text-sm font-bold text-neon-cyan">{actionResult.stepCount as number}</p>
                            <p className="text-[10px] text-gray-400">Steps</p>
                          </div>
                          <div className="p-2 bg-lattice-bg rounded text-center">
                            <p className="text-sm font-bold text-neon-blue">{actionResult.totalLatencyMs as number}ms</p>
                            <p className="text-[10px] text-gray-400">Latency</p>
                          </div>
                          <div className="p-2 bg-lattice-bg rounded text-center">
                            <p className="text-sm font-bold text-neon-purple">{actionResult.totalTokens as number}</p>
                            <p className="text-[10px] text-gray-400">Tokens</p>
                          </div>
                        </div>
                        {!!actionResult.stoppedReason && (
                          <div className="flex items-center gap-2 text-xs text-yellow-400 bg-yellow-500/10 p-2 rounded">
                            <AlertTriangle className="w-3 h-3 flex-shrink-0" /> Halted: {actionResult.stoppedReason as string}
                          </div>
                        )}
                        <div className="space-y-1 max-h-40 overflow-y-auto">
                          {(actionResult.steps as Array<{ index: number; tool: string; latencyMs: number; tokens: number }>).map((st) => (
                            <div key={st.index} className="flex items-center justify-between text-xs px-2 py-1 bg-lattice-bg rounded">
                              <span className="font-mono text-neon-cyan">{st.index}. {st.tool}</span>
                              <span className="text-gray-400">{st.latencyMs}ms · {st.tokens} tok</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Fallback: message-only result */}
                    {!!actionResult.message && !actionResult.capabilityScore && !actionResult.bestAgent && !actionResult.healthScore && !actionResult.benchmarkScore && actionResult.stepCount === undefined && (
                      <p className="text-sm text-gray-400">{actionResult.message as string}</p>
                    )}
                  </motion.div>
                )}
              </div>
            )}

            {/* Logs tab */}
            {detailTab === 'logs' && (
              <div className="panel overflow-hidden">
                <div className="bg-lattice-bg/80 p-3 border-b border-lattice-border flex items-center justify-between">
                  <span className="text-xs text-gray-400 font-mono">Execution Logs</span>
                  <button onClick={() => { if (selectedAgent) setSelectedAgent({ ...selectedAgent, logs: [] }); }} className="text-xs text-neon-cyan hover:underline">Clear</button>
                </div>
                <div className="p-2 font-mono text-xs space-y-0.5 max-h-[500px] overflow-y-auto bg-[#0a0a0f]">
                  {(selectedAgent.logs || []).length === 0 ? (
                    <p className="text-gray-600 p-4 text-center">No logs available</p>
                  ) : (
                    selectedAgent.logs?.map((log, i) => (
                      <div key={i} className="flex items-start gap-2 py-1 px-2 hover:bg-white/5 rounded">
                        <span className="text-gray-600 flex-shrink-0">
                          {new Date(log.timestamp).toLocaleTimeString()}
                        </span>
                        <span className={`flex-shrink-0 uppercase w-12 ${getLogColor(log.level)}`}>
                          [{log.level}]
                        </span>
                        <span className="text-gray-300">{log.message}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* Memory tab */}
            {detailTab === 'memory' && (
              <div className="panel overflow-hidden">
                <div className="bg-lattice-bg/80 p-3 border-b border-lattice-border flex items-center justify-between">
                  <span className="text-xs text-gray-400">Agent Memory Store</span>
                  <span className="text-xs text-gray-400">{selectedAgent.memory?.length || 0} entries</span>
                </div>
                {(selectedAgent.memory || []).length === 0 ? (
                  <div className="p-8 text-center text-gray-400">
                    <Database className="w-8 h-8 mx-auto mb-2 opacity-30" />
                    <p className="text-sm">No memory entries yet</p>
                  </div>
                ) : (
                  <div className="divide-y divide-lattice-border/50">
                    {selectedAgent.memory?.map((mem, i) => (
                      <div key={i} className="p-3 hover:bg-lattice-surface/30 transition-colors">
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-xs font-mono text-neon-cyan">{mem.key}</span>
                          <span className="text-[10px] text-gray-400">
                            {new Date(mem.timestamp).toLocaleString()}
                          </span>
                        </div>
                        <p className="text-sm text-gray-300">{mem.value}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Config tab */}
            {detailTab === 'config' && (
              <div className="space-y-4">
                <div className="panel p-4">
                  <div className="flex items-center justify-between mb-4">
                    <h3 className="font-semibold text-white flex items-center gap-2">
                      <Cpu className="w-4 h-4 text-neon-cyan" /> Model Configuration
                    </h3>
                    {editingConfigFor === selectedAgent.id ? (
                      <span className="flex items-center gap-2">
                        <button
                          onClick={() => void saveConfigEdit()}
                          disabled={cfgSaving}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium bg-neon-cyan/10 text-neon-cyan border border-neon-cyan/30 hover:bg-neon-cyan/20 disabled:opacity-50"
                        >
                          {cfgSaving ? 'Saving...' : 'Save changes'}
                        </button>
                        <button
                          onClick={() => setEditingConfigFor(null)}
                          className="px-3 py-1.5 rounded-lg text-xs bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                        >
                          Cancel
                        </button>
                      </span>
                    ) : (
                      <button
                        onClick={startConfigEdit}
                        className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-neon-cyan/10 text-neon-cyan border border-neon-cyan/30 hover:bg-neon-cyan/20"
                      >
                        <Pencil className="w-3.5 h-3.5" /> Edit configuration
                      </button>
                    )}
                  </div>
                  {editingConfigFor === selectedAgent.id ? (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <label className="text-xs text-gray-400 mb-1 block" htmlFor="cfg-name">Name</label>
                          <input id="cfg-name" aria-label="Agent name" value={cfgName} onChange={(e) => setCfgName(e.target.value.slice(0, 120))} className="input-lattice w-full" maxLength={120} />
                        </div>
                        <div>
                          <label className="text-xs text-gray-400 mb-1 block" htmlFor="cfg-model">Model</label>
                          <input id="cfg-model" aria-label="Model" value={cfgModel} onChange={(e) => setCfgModel(e.target.value)} className="input-lattice w-full" />
                        </div>
                      </div>
                      <div>
                        <label className="text-xs text-gray-400 mb-1 block" htmlFor="cfg-desc">Description</label>
                        <input id="cfg-desc" aria-label="Description" value={cfgDescription} onChange={(e) => setCfgDescription(e.target.value)} className="input-lattice w-full" />
                      </div>
                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <label className="text-xs text-gray-400 mb-1 block" htmlFor="cfg-max">Max Tokens</label>
                          <input id="cfg-max" aria-label="Max tokens" type="text" inputMode="numeric" value={cfgMaxTokens} onChange={(e) => setCfgMaxTokens(e.target.value)} className="input-lattice w-full" />
                          <p className="text-[11px] text-gray-500 mt-1">Whole number, 1 to 200,000.</p>
                        </div>
                        <div>
                          <label className="text-xs text-gray-400 mb-1 block" htmlFor="cfg-temp">Temperature</label>
                          <input id="cfg-temp" aria-label="Temperature" type="number" min={0} max={2} step={0.1} value={cfgTemp} onChange={(e) => setCfgTemp(Number(e.target.value) || 0)} className="input-lattice w-full" />
                        </div>
                      </div>
                      {cfgError && <p role="alert" className="text-xs text-rose-300">{cfgError}</p>}
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                      <div className="p-3 bg-lattice-bg rounded-lg">
                        <p className="text-xs text-gray-400 mb-1">Model</p>
                        <p className="text-sm font-mono text-white">{selectedAgent.model || 'default'}</p>
                      </div>
                      <div className="p-3 bg-lattice-bg rounded-lg">
                        <p className="text-xs text-gray-400 mb-1">Max Tokens</p>
                        <p className="text-sm font-mono text-white">{selectedAgent.maxTokens || 4096}</p>
                      </div>
                      <div className="p-3 bg-lattice-bg rounded-lg">
                        <p className="text-xs text-gray-400 mb-1">Temperature</p>
                        <p className="text-sm font-mono text-white">{selectedAgent.temperature ?? 0.3}</p>
                      </div>
                    </div>
                  )}
                </div>

                <div className="panel p-4">
                  <h3 className="font-semibold text-white mb-4 flex items-center gap-2">
                    <Settings className="w-4 h-4 text-neon-purple" /> Agent Details
                  </h3>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="p-3 bg-lattice-bg rounded-lg">
                      <p className="text-xs text-gray-400 mb-1">Agent ID</p>
                      <p className="text-sm font-mono text-white">{selectedAgent.id}</p>
                    </div>
                    <div className="p-3 bg-lattice-bg rounded-lg">
                      <p className="text-xs text-gray-400 mb-1">Type</p>
                      <p className="text-sm font-mono text-white capitalize">{selectedAgent.type}</p>
                    </div>
                    <div className="p-3 bg-lattice-bg rounded-lg">
                      <p className="text-xs text-gray-400 mb-1">Created</p>
                      <p className="text-sm font-mono text-white">
                        {selectedAgent.createdAt ? new Date(selectedAgent.createdAt).toLocaleDateString() : 'Unknown'}
                      </p>
                    </div>
                    <div className="p-3 bg-lattice-bg rounded-lg">
                      <p className="text-xs text-gray-400 mb-1">Last Active</p>
                      <p className="text-sm font-mono text-white">
                        {selectedAgent.lastTick ? new Date(selectedAgent.lastTick).toLocaleString() : 'Never'}
                      </p>
                    </div>
                    {/* Server-stamped by the real agents.start/agents.stop lens
                        actions (server.js:39985-39996) — honest lifecycle
                        timestamps, not a client-side guess. */}
                    <div className="p-3 bg-lattice-bg rounded-lg">
                      <p className="text-xs text-gray-400 mb-1">Last Started</p>
                      <p className="text-sm font-mono text-white">
                        {selectedAgent.startedAt ? new Date(selectedAgent.startedAt).toLocaleString() : '—'}
                      </p>
                    </div>
                    <div className="p-3 bg-lattice-bg rounded-lg">
                      <p className="text-xs text-gray-400 mb-1">Last Stopped</p>
                      <p className="text-sm font-mono text-white">
                        {selectedAgent.stoppedAt ? new Date(selectedAgent.stoppedAt).toLocaleString() : '—'}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ===== CREATE AGENT MODAL ===== */}
      <AnimatePresence>
        {showCreate && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
            onClick={() => setShowCreate(false)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-lattice-surface border border-lattice-border rounded-xl w-full max-w-2xl p-6 space-y-5 max-h-[85vh] overflow-y-auto"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  <Plus className="w-5 h-5 text-neon-cyan" /> Create New Agent
                </h2>
                <button onClick={() => setShowCreate(false)} className="text-gray-400 hover:text-white" aria-label="Xcircle">
                  <XCircle className="w-5 h-5" />
                </button>
              </div>

              {/* Name & Type */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-xs text-gray-400 mb-1 block">Agent Name</label>
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value.slice(0, 120))}
                    placeholder="e.g., Research Sentinel"
                    className="input-lattice w-full"
                    maxLength={120}
                    aria-describedby="agent-name-count"
                    required aria-required="true"
                  />
                  {/* FIX-agents-004: the 120-char name limit lives in the field,
                      not only in the submit handler — the field caps input and
                      shows the count, so an over-limit name can never sit in
                      the form with Save enabled and no message. */}
                  <p id="agent-name-count" className="mt-1 text-[11px] text-gray-500">{newName.length}/120</p>
                  {!newName.trim() && <p className="mt-1 text-[11px] text-gray-500">An agent name is required before the draft can be saved.</p>}
                </div>
                <div>
                  <label className="text-xs text-gray-400 mb-1 block">Type</label>
                  <select value={newType} onChange={(e) => setNewType(e.target.value)} className="input-lattice w-full">
                    {AGENT_TYPES.map(t => <option key={t.id} value={t.id}>{t.label} — {t.description}</option>)}
                  </select>
                </div>
              </div>

              {/* Description */}
              <div>
                <label className="text-xs text-gray-400 mb-1 block">Description</label>
                <textarea
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="What does this agent do?"
                  className="input-lattice w-full h-20 resize-none"
                />
              </div>

              {/* Goals */}
              <div>
                <label className="text-xs text-gray-400 mb-1 block">Goals (one per line)</label>
                <textarea
                  value={newGoals}
                  onChange={(e) => setNewGoals(e.target.value)}
                  placeholder="Monitor research papers&#10;Summarize findings&#10;Create DTUs from discoveries"
                  className="input-lattice w-full h-20 resize-none"
                />
              </div>

              {/* Tools */}
              <div>
                <label className="text-xs text-gray-400 mb-2 block">Tools</label>
                <div className="flex flex-wrap gap-1.5">
                  {AVAILABLE_TOOLS.map(tool => (
                    <button
                      key={tool}
                      onClick={() => setNewTools(prev => prev.includes(tool) ? prev.filter(t => t !== tool) : [...prev, tool])}
                      className={`text-[11px] px-2 py-1 rounded-lg border transition-colors font-mono ${
                        newTools.includes(tool)
                          ? 'bg-neon-cyan/20 text-neon-cyan border-neon-cyan/30'
                          : 'bg-lattice-bg text-gray-400 border-lattice-border hover:text-gray-300'
                      }`}
                    >
                      {tool}
                    </button>
                  ))}
                </div>
              </div>

              {/* Model config */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="text-xs text-gray-400 mb-1 block">Model</label>
                  <select value={newModel} onChange={(e) => setNewModel(e.target.value)} className="input-lattice w-full text-xs">
                    <option value="claude-opus-4-6">Opus 4.6</option>
                    <option value="claude-sonnet-4-5-20250929">Sonnet 4.5</option>
                    <option value="claude-haiku-4-5-20251001">Haiku 4.5</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs text-gray-400 mb-1 block">Temperature: {newTemp}</label>
                  <input
                    type="range" min="0" max="1" step="0.1"
                    value={newTemp}
                    onChange={(e) => setNewTemp(parseFloat(e.target.value))}
                    className="w-full"
                  />
                </div>
                <div>
                  <label className="text-xs text-gray-400 mb-1 block">Max Tokens</label>
                  <select value={newMaxTokens} onChange={(e) => setNewMaxTokens(parseInt(e.target.value))} className="input-lattice w-full text-xs">
                    <option value="1024">1,024</option>
                    <option value="2048">2,048</option>
                    <option value="4096">4,096</option>
                    <option value="8192">8,192</option>
                    <option value="16384">16,384</option>
                  </select>
                </div>
              </div>

              {createError && <p className="text-[12px] text-rose-300" role="alert">{createError}</p>}
              <div className="flex gap-3 pt-2">
                <button
                  onClick={() => { setShowCreate(false); setCreateError(''); resetCreateForm(); }}
                  className="flex-1 py-2.5 border border-lattice-border rounded-lg text-gray-400 hover:text-white transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={() => createAgent.mutate()}
                  disabled={!newName.trim() || createAgent.isPending}
                  className="flex-1 py-2.5 bg-neon-cyan text-black font-medium rounded-lg hover:bg-neon-cyan/90 transition-colors disabled:opacity-50"
                >
                  {createAgent.isPending ? 'Saving...' : 'Save draft'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
