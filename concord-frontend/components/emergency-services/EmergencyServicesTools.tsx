'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';
import { PipingProvider } from '@/components/panel-polish';

const EmergencyServicesActionPanel = dynamic(() => import('./EmergencyServicesActionPanel').then((m) => m.EmergencyServicesActionPanel), { ssr: false, loading: ToolLoading });

const TOOLS: BenchTool[] = [
  {
    id: 'assess', name: "Dispatch and readiness", about: "Compare unit choices, summarise an incident log and score readiness.",
    render: () => <PipingProvider><EmergencyServicesActionPanel /></PipingProvider>,
  },
];

export function EmergencyServicesTools() {
  return <ToolBench title="Analysis" intro="Practice dispatch choices and check readiness. For planning and training, never a replacement for calling emergency services." tools={TOOLS} />;
}
