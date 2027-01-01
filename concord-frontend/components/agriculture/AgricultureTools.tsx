'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';
import { PipingProvider } from '@/components/panel-polish';

const AgricultureActionPanel = dynamic(() => import('./AgricultureActionPanel').then((m) => m.AgricultureActionPanel), { ssr: false, loading: ToolLoading });
const GbifPanel = dynamic(() => import('@/components/environment/GbifPanel').then((m) => m.GbifPanel), { ssr: false, loading: ToolLoading });
const AgricultureFeedPanel = dynamic(() => import('./AgricultureFeedPanel').then((m) => m.AgricultureFeedPanel), { ssr: false, loading: ToolLoading });

const TOOLS: BenchTool[] = [
  {
    id: 'bench', name: "Rotation, water and yield", about: "Plan a crop rotation, schedule watering and estimate a yield from your own numbers.",
    render: () => <PipingProvider><AgricultureActionPanel /></PipingProvider>,
  },
  {
    id: 'species', name: "Species near you", about: "Look up plants, insects and animals recorded by the global biodiversity database.",
    render: () => <GbifPanel domain="agriculture" />,
  },
  {
    id: 'news', name: "Farm news", about: "Bring in public farming updates and save the ones you need.",
    render: () => <AgricultureFeedPanel />,
  },
];

export function AgricultureTools() {
  return <ToolBench title="Planner" intro="Plan rotations and water, and look up what lives in your area." tools={TOOLS} />;
}
