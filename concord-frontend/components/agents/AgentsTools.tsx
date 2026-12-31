'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';

const AgentRuntime = dynamic(() => import('./AgentRuntime').then((m) => m.AgentRuntime), { ssr: false, loading: ToolLoading });
const FleetPanel = dynamic(() => import('./FleetPanel').then((m) => m.FleetPanel), { ssr: false, loading: ToolLoading });
const AgentRoster = dynamic(() => import('./AgentRoster').then((m) => m.AgentRoster), { ssr: false, loading: ToolLoading });

export function AgentsTools({ agents }: { agents: { id: string; name: string }[] }) {
  const tools: BenchTool[] = [
    {
      id: 'runtime', name: "Run control", about: "Launch runs, build chains of agents, set triggers and token budgets, and read what happened.",
      render: () => <AgentRuntime agents={agents} />,
    },
    {
      id: 'fleet', name: "Fleet tests", about: "Start and stop agents, measure what each one is good at, and route a task to the best fit.",
      render: () => <FleetPanel />,
    },
    {
      id: 'roster', name: "Roster", about: "Every agent on one page with its last run.",
      render: () => <AgentRoster />,
    },
  ];
  return <ToolBench title="Workshop" intro="Test, compare and coordinate your agents, and set limits on what they can spend." tools={tools} />;
}
