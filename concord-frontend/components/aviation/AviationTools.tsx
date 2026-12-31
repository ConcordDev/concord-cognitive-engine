'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';

const EFBSuite = dynamic(() => import('./EFBSuite'), { ssr: false, loading: ToolLoading });
const RouteAdvisor = dynamic(() => import('./RouteAdvisor').then((m) => m.RouteAdvisor), { ssr: false, loading: ToolLoading });
const BriefingPanel = dynamic(() => import('./BriefingPanel').then((m) => m.BriefingPanel), { ssr: false, loading: ToolLoading });
const FlightsPanel = dynamic(() => import('./FlightsPanel'), { ssr: false, loading: ToolLoading });
const PilotsPanel = dynamic(() => import('./PilotsPanel'), { ssr: false, loading: ToolLoading });
const MaintenancePanel = dynamic(() => import('./MaintenancePanel'), { ssr: false, loading: ToolLoading });
const FleetOpsPanel = dynamic(() => import('./FleetOpsPanel'), { ssr: false, loading: ToolLoading });
const CharterPanel = dynamic(() => import('./CharterPanel'), { ssr: false, loading: ToolLoading });
const WeightBalancePanel = dynamic(() => import('./WeightBalancePanel'), { ssr: false, loading: ToolLoading });
const WeatherOpsPanel = dynamic(() => import('./WeatherOpsPanel'), { ssr: false, loading: ToolLoading });

const TOOLS: BenchTool[] = [
  {
    id: 'efb', name: "Charts, plates and filing", about: "Moving map, approach plates, synthetic view, endorsements and flight plan drafts.",
    render: () => <EFBSuite />,
  },
  {
    id: 'route', name: "Route advisor", about: "Compare altitudes and winds for a route.",
    render: () => <RouteAdvisor />,
  },
  {
    id: 'briefing', name: "Graphical briefing", about: "Weather and notices along a route on one page.",
    render: () => <BriefingPanel />,
  },
  {
    id: 'flights', name: "Flights", about: "Schedule flights and review a flight’s summary.",
    render: () => <FlightsPanel />,
  },
  {
    id: 'pilots', name: "Pilots", about: "Track duty time and currency for each pilot.",
    render: () => <PilotsPanel />,
  },
  {
    id: 'maintenance', name: "Maintenance", about: "Log work and see what is due.",
    render: () => <MaintenancePanel />,
  },
  {
    id: 'fleet', name: "Fleet", about: "Aircraft records and status.",
    render: () => <FleetOpsPanel />,
  },
  {
    id: 'charter', name: "Charter", about: "Trip requests and their status.",
    render: () => <CharterPanel />,
  },
  {
    id: 'balance', name: "Weight and balance", about: "Work out loading and centre of gravity.",
    render: () => <WeightBalancePanel />,
  },
  {
    id: 'weather', name: "Weather log", about: "Record conditions and their flight category.",
    render: () => <WeatherOpsPanel />,
  },
];

export function AviationTools() {
  return <ToolBench title="Flight bag" intro="Charts, plates, filing, records and planning aids. Always confirm against official sources before you fly." tools={TOOLS} />;
}
