'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';
import { PipingProvider } from '@/components/panel-polish';

const DefenseActionPanel = dynamic(() => import('./DefenseActionPanel').then((m) => m.DefenseActionPanel), { ssr: false, loading: ToolLoading });
const ResourceAllocationPanel = dynamic(() => import('./ResourceAllocationPanel').then((m) => m.ResourceAllocationPanel), { ssr: false, loading: ToolLoading });

const TOOLS: BenchTool[] = [
  {
    id: 'assess', name: "Assessments", about: "Score a threat, check readiness and walk through an incident response.",
    render: () => <PipingProvider><DefenseActionPanel /></PipingProvider>,
  },
  {
    id: 'allocate', name: "Share out resources", about: "Match limited people and equipment to the needs you list.",
    render: () => <ResourceAllocationPanel />,
  },
];

export function DefenseTools() {
  return <ToolBench title="Analysis" intro="Score readiness, think through an incident and share out what you have." tools={TOOLS} />;
}
