'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';

const LiveMarinePanel = dynamic(() => import('./LiveMarinePanel').then((m) => m.LiveMarinePanel), { ssr: false, loading: ToolLoading });
const NoaaStationExplorer = dynamic(() => import('./NoaaStationExplorer').then((m) => m.NoaaStationExplorer), { ssr: false, loading: ToolLoading });
const WaveEcosystemPanel = dynamic(() => import('./WaveEcosystemPanel').then((m) => m.WaveEcosystemPanel), { ssr: false, loading: ToolLoading });
const TidalSalinityPanel = dynamic(() => import('./TidalSalinityPanel').then((m) => m.TidalSalinityPanel), { ssr: false, loading: ToolLoading });
const SpotLog = dynamic(() => import('./SpotLog').then((m) => m.SpotLog), { ssr: false, loading: ToolLoading });

const TOOLS: BenchTool[] = [
  {
    id: 'live', name: "Live sea conditions", about: "Water level, surface temperature, buoys, vessels and surf from public stations.",
    render: () => <LiveMarinePanel />,
  },
  {
    id: 'stations', name: "Station finder", about: "Find a US tide station and its latest reading.",
    render: () => <NoaaStationExplorer />,
  },
  {
    id: 'waves', name: "Waves and sea life", about: "Wave energy and how healthy an ecosystem looks.",
    render: () => <WaveEcosystemPanel />,
  },
  {
    id: 'salinity', name: "Tides and salinity", about: "Estimate tides and read a salinity profile.",
    render: () => <TidalSalinityPanel />,
  },
  {
    id: 'spots', name: "Edit spots", about: "Change saved spots and past sessions.",
    render: () => <SpotLog />,
  },
];

export function OceanTools() {
  return <ToolBench title="Science" intro="Sea temperature, salinity, wave energy and life in the water." tools={TOOLS} />;
}
