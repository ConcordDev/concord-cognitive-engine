'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';

const AdvancedToolsPanel = dynamic(() => import('./AdvancedToolsPanel').then((m) => m.AdvancedToolsPanel), { ssr: false, loading: ToolLoading });
const FuelRepairPanel = dynamic(() => import('./FuelRepairPanel').then((m) => m.FuelRepairPanel), { ssr: false, loading: ToolLoading });
const VehicleHistory = dynamic(() => import('./VehicleHistory').then((m) => m.VehicleHistory), { ssr: false, loading: ToolLoading });

const TOOLS: BenchTool[] = [
  {
    id: 'advanced', name: "Garage tools", about: "Predict maintenance, add up cost of ownership, compare cars, import trouble codes, and keep shops and appointments.",
    render: () => <AdvancedToolsPanel />,
  },
  {
    id: 'fuel', name: "Fuel and repair estimates", about: "Work out fuel economy and what a repair may cost.",
    render: () => <FuelRepairPanel />,
  },
  {
    id: 'history', name: "Vehicle reports", about: "Save a report for a VIN with its recalls and service plan.",
    render: () => <VehicleHistory />,
  },
];

export function AutomotiveTools() {
  return <ToolBench title="Toolbox" intro="Look ahead at repairs, compare cars, read trouble codes and book a shop." tools={TOOLS} />;
}
