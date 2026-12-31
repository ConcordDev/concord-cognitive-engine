'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';
import { PipingProvider } from '@/components/panel-polish';

const AdvancedAnalytics = dynamic(() => import('./AdvancedAnalytics').then((m) => m.AdvancedAnalytics), { ssr: false, loading: ToolLoading });
const EventAnalytics = dynamic(() => import('./EventAnalytics').then((m) => m.EventAnalytics), { ssr: false, loading: ToolLoading });
const FunnelsPanel = dynamic(() => import('./FunnelsPanel').then((m) => m.FunnelsPanel), { ssr: false, loading: ToolLoading });
const AnalyticsActionPanel = dynamic(() => import('./AnalyticsActionPanel').then((m) => m.AnalyticsActionPanel), { ssr: false, loading: ToolLoading });
const PlatformGrowth = dynamic(() => import('./PlatformGrowth').then((m) => m.PlatformGrowth), { ssr: false, loading: ToolLoading });

const TOOLS: BenchTool[] = [
  {
    id: 'advanced', name: "Dashboards and alerts", about: "Build dashboards, watch the event stream, follow paths and cohorts, and set alerts.",
    render: () => <AdvancedAnalytics />,
  },
  {
    id: 'events', name: "Event tracking", about: "Record events, then see funnels, segments and how many people come back.",
    render: () => <EventAnalytics />,
  },
  {
    id: 'funnels', name: "Saved funnels", about: "Save a funnel and check it again later.",
    render: () => <FunnelsPanel />,
  },
  {
    id: 'bench', name: "Quick statistics", about: "Paste numbers to check a funnel, a cohort, odd values or a trend.",
    render: () => <PipingProvider><AnalyticsActionPanel /></PipingProvider>,
  },
  {
    id: 'growth', name: "Growth", about: "How activity has changed over time.",
    render: () => <PlatformGrowth />,
  },
];

export function AnalyticsTools() {
  return <ToolBench title="Explore" intro="Live events, quick statistics on numbers you paste in, and how things are growing." tools={TOOLS} />;
}
