'use client';

// FIX-agents-015 leg 1 — one agent store for the lens. The Roster used to read
// /api/agents (list) + /api/agents/status (status): the operations.js handlers
// behind those read the emergent personas store, while Fleet + Runtime read the
// lens-data bag (useLensData 'agents'/'agent'). Deployed agents therefore
// showed in Fleet (1 Total / 1 Active) while this Roster read TOTAL 0, ACTIVE 0
// and 'No agents yet' — and the status shape never even carried `total`
// (operations.js returns agentCount). The Roster now reads the same lens-data
// store Fleet reads, derives Total/Active/Idle from it, spawns into it, and
// ticks through the same executeRun path Fleet uses — so the two surfaces
// agree by construction instead of by coincidence.

import { useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Bot, Loader2, Play, Search, Plus, Activity } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { useLensData } from '@/lib/hooks/use-lens-data';
import { SaveAsDtuButton } from '@/components/dtu/SaveAsDtuButton';

interface Agent {
  id: string; name?: string; type?: string; status?: string; enabled?: boolean;
  description?: string; goals?: string[]; tools?: string[];
  tickCount?: number; successRate?: number; avgLatency?: number;
  lastTick?: string; logs?: Array<{ timestamp: string; level: string; message: string }>;
  createdAt?: string; config?: Record<string, unknown>;
}

export function AgentRoster() {
  const [researchTopic, setResearchTopic] = useState('');
  const [tickingId, setTickingId] = useState<string | null>(null);
  const [spawnError, setSpawnError] = useState('');

  // Same store FleetPanel reads (useLensData 'agents'/'agent') — the Roster
  // and Fleet list the same agents because they read the same rows.
  const { items: lensAgentItems, isLoading, isError, create: createLensAgent, update: updateLensAgent } = useLensData<Record<string, unknown>>('agents', 'agent', {
    seed: [],
  });

  const agents: Agent[] = useMemo(() => {
    return lensAgentItems.map(item => ({
      id: item.id,
      name: item.title || (item.data as Record<string, unknown>)?.name as string || 'Unnamed',
      ...item.data as Record<string, unknown>,
    } as unknown as Agent));
  }, [lensAgentItems]);
  const total = agents.length;
  const active = agents.filter(a => a.enabled).length;
  const idle = total - active;

  const spawn = useMutation({
    mutationFn: async (topic: string) => {
      setSpawnError('');
      // A research agent is a lens-data agent record, exactly the shape
      // Fleet's create form writes — dormant until ticked, visible in both
      // surfaces the moment it lands.
      await createLensAgent({
        title: `Research (${topic.slice(0, 60)})`,
        data: {
          name: `Research (${topic.slice(0, 60)})`, type: 'research',
          description: `Research: ${topic.slice(0, 200)}`, goals: [topic], tools: [],
          model: 'claude-sonnet-4-5-20250929', temperature: 0.3, maxTokens: 4096,
          enabled: false, status: 'dormant', tickCount: 0, successRate: 0, avgLatency: 0,
          createdAt: new Date().toISOString(), memory: [], logs: [],
        } as unknown as Record<string, unknown>,
      });
    },
    onSuccess: () => { setResearchTopic(''); },
    onError: (err) => { setSpawnError(err instanceof Error ? err.message : 'That agent was not saved.'); },
  });

  // Wave 3 audit fix (FleetPanel): tick runs the domain's real executeRun
  // loop, never a name that resolves to nothing. The Roster's old tick called
  // POST /api/agents/:id/tick, which keys off the emergent personas store —
  // for a lens-data agent id it silently answered { ok:true, skipped:true }.
  const tickOne = useMutation({
    mutationFn: async (id: string) => {
      setTickingId(id);
      try {
        const agent = agents.find(a => a.id === id);
        if (!agent) return;
        await updateLensAgent(id, { data: { status: 'running' } as unknown as Record<string, unknown> });
        let run: { status: string; stepCount: number; totalTokens: number; totalLatencyMs: number; stoppedReason: string | null } | null = null;
        try {
          const res = await lensRun<{ run: { status: string; stepCount: number; totalTokens: number; totalLatencyMs: number; stoppedReason: string | null } }>('agents', 'executeRun', {
            agentId: id,
            agentName: agent.name,
            goal: agent.description || agent.goals?.[0] || `Autonomous tick for ${agent.name}`,
            tools: agent.tools?.length ? agent.tools : undefined,
            maxSteps: 5,
          });
          if (res.data?.ok && res.data.result) run = res.data.result.run || null;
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
      } finally {
        setTickingId(null);
      }
    },
  });

  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between gap-3 border-b border-cyan-500/15 pb-3">
        <div className="flex items-center gap-2">
          <Bot className="h-5 w-5 text-cyan-400" />
          <h2 className="text-sm font-semibold text-white">Agent roster</h2>
          <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-zinc-400">lens store</span>
        </div>
        {agents.length > 0 && (
          <SaveAsDtuButton
            compact
            apiSource="concord-agents"
            title={`Agent roster — ${agents.length} agents`}
            content={`Total: ${total} · active: ${active} · idle: ${idle}\n\n${agents.slice(0, 30).map((a) => `  ${a.id?.slice(0, 8)} · ${a.name || a.type || '?'} · ${a.status || '?'}${a.lastTick ? ` · ticked ${a.lastTick}` : ''}`).join('\n')}`}
            extraTags={['agents', 'roster']}
            rawData={{ status: { total, active, idle }, agents }}
          />
        )}
      </header>

      <form onSubmit={(e) => { e.preventDefault(); if (researchTopic.trim()) spawn.mutate(researchTopic.trim()); }} className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
          <input type="text" value={researchTopic} onChange={(e) => setResearchTopic(e.target.value)} placeholder="Spawn research agent for topic…" className="w-full rounded-md border border-zinc-800 bg-zinc-950 py-1.5 pl-8 pr-3 text-sm text-white" />
        </div>
        <button type="submit" disabled={!researchTopic.trim() || spawn.isPending} className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-3 py-1.5 text-xs text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-50">
          {spawn.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
          Spawn research
        </button>
      </form>
      {spawnError && <p className="text-[11px] text-rose-400">{spawnError}</p>}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
        <Cell label="Total" value={String(total)} />
        <Cell label="Active" value={String(active)} />
        <Cell label="Idle" value={String(idle)} />
      </div>

      {isError && <div className="rounded border border-red-500/20 bg-red-500/5 px-3 py-2 text-xs text-red-300">Agent runtime unreachable.</div>}

      <div className="space-y-1 max-h-96 overflow-y-auto">
        {agents.map((a) => (
          <div key={a.id} className="flex items-center justify-between gap-2 rounded border border-zinc-800 bg-zinc-950 p-2 text-[11px]">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <Activity className={`h-3 w-3 ${a.status === 'active' || a.status === 'running' ? 'text-emerald-300' : 'text-zinc-400'}`} />
                <span className="line-clamp-1 text-sm text-white">{a.name || a.type || a.id.slice(0, 8)}</span>
                {a.type && <span className="rounded bg-zinc-800 px-1 font-mono text-[9px] text-zinc-400">{a.type}</span>}
                {a.status && <span className={`rounded px-1 font-mono text-[9px] ${a.status === 'active' || a.status === 'running' ? 'bg-emerald-500/10 text-emerald-300' : 'bg-zinc-800 text-zinc-400'}`}>{a.status}</span>}
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-zinc-400">id {a.id?.slice(0, 12)}{a.tickCount != null ? ` · ${a.tickCount} ticks` : ''}{a.lastTick ? ` · last ${new Date(a.lastTick).toLocaleTimeString()}` : ''}</div>
            </div>
            <button type="button" onClick={() => tickOne.mutate(a.id)} disabled={tickingId === a.id} className="inline-flex items-center gap-1 rounded border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 text-[10px] text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-50">
              {tickingId === a.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />} tick
            </button>
          </div>
        ))}
        {agents.length === 0 && !isLoading && !isError && (
          <div className="rounded border border-dashed border-zinc-800 p-6 text-center text-[11px] text-zinc-400">No agents yet. Spawn a research agent above.</div>
        )}
      </div>
    </div>
  );
}

function Cell({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5">
      <div className="text-[10px] uppercase tracking-wider text-zinc-400">{label}</div>
      <div className="mt-0.5 font-mono text-sm text-cyan-300">{value}</div>
    </div>
  );
}
