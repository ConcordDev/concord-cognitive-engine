'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';
import { AppMakerProjectProvider } from './AppMakerProjectContext';

const AppBuilderStudio = dynamic(() => import('./AppBuilderStudio').then((m) => m.AppBuilderStudio), { ssr: false, loading: ToolLoading });
const ActionsPanel = dynamic(() => import('./ActionsPanel').then((m) => m.ActionsPanel), { ssr: false, loading: ToolLoading });
const NpmPackageSearch = dynamic(() => import('./NpmPackageSearch').then((m) => m.NpmPackageSearch), { ssr: false, loading: ToolLoading });

const TOOLS: BenchTool[] = [
  {
    id: 'builder', name: "Full builder", about: "Every builder panel in one place, including the quest map editor for story-driven apps.",
    render: () => <AppBuilderStudio />,
  },
  {
    id: 'checks', name: "Scaffold and layout checks", about: "Start from a scaffold, measure how complex a screen is, and check a wireframe.",
    render: () => <AppMakerProjectProvider><ActionsPanel /></AppMakerProjectProvider>,
  },
  {
    id: 'packages', name: "Find a package", about: "Search the public npm registry.",
    render: () => <NpmPackageSearch />,
  },
];

export function AppMakerTools() {
  return <ToolBench title="Toolbox" intro="Quest maps, layout checks and packages for the apps you are building." tools={TOOLS} />;
}
