'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';
import { PipingProvider } from '@/components/panel-polish';

const MinePlanWorkbench = dynamic(() => import('./MinePlanWorkbench').then((m) => m.MinePlanWorkbench), { ssr: false, loading: ToolLoading });
const GeologyWorkbench = dynamic(() => import('./GeologyWorkbench').then((m) => m.GeologyWorkbench), { ssr: false, loading: ToolLoading });
const MiningActionPanel = dynamic(() => import('./MiningActionPanel').then((m) => m.MiningActionPanel), { ssr: false, loading: ToolLoading });
const GisPitMap = dynamic(() => import('./GisPitMap').then((m) => m.GisPitMap), { ssr: false, loading: ToolLoading });
const FleetManager = dynamic(() => import('./FleetManager').then((m) => m.FleetManager), { ssr: false, loading: ToolLoading });
const EnvironmentalCompliance = dynamic(() => import('./EnvironmentalCompliance').then((m) => m.EnvironmentalCompliance), { ssr: false, loading: ToolLoading });

const TOOLS: BenchTool[] = [
  {
    id: 'pit', name: "Pit design and reserves", about: "Design a pit, optimise it and report reserves.",
    render: () => <MinePlanWorkbench />,
  },
  {
    id: 'geology', name: "Block model and grade", about: "Edit drill holes, build a block model and draw a grade and tonnage curve.",
    render: () => <GeologyWorkbench />,
  },
  {
    id: 'calc', name: "Grade, blast and safety maths", about: "Work out ore grade, a practice blast pattern, safety rates and a resource estimate. A real blast needs a qualified blaster.",
    render: () => <PipingProvider><MiningActionPanel /></PipingProvider>,
  },
  {
    id: 'map', name: "Site map", about: "Place your sites on a map.",
    render: () => <GisPitMap />,
  },
  {
    id: 'fleet', name: "Fleet and schedule", about: "Equipment, uptime and planned production.",
    render: () => <FleetManager />,
  },
  {
    id: 'compliance', name: "Compliance and land repair", about: "Log inspections and follow reclamation.",
    render: () => <EnvironmentalCompliance />,
  },
];

export function MiningTools() {
  return <ToolBench title="Engineering" intro="Pit design, grade models, maps and fleet records. Estimates for planning, not a signed engineering report." tools={TOOLS} />;
}
