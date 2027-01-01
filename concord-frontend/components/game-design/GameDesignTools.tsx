'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';

const GdLevelPanel = dynamic(() => import('./GdLevelPanel').then((m) => m.GdLevelPanel), { ssr: false, loading: ToolLoading });
const GdEntitiesPanel = dynamic(() => import('./GdEntitiesPanel').then((m) => m.GdEntitiesPanel), { ssr: false, loading: ToolLoading });
const GdMechanicsPanel = dynamic(() => import('./GdMechanicsPanel').then((m) => m.GdMechanicsPanel), { ssr: false, loading: ToolLoading });
const GdBehaviorPanel = dynamic(() => import('./GdBehaviorPanel').then((m) => m.GdBehaviorPanel), { ssr: false, loading: ToolLoading });
const GdAnimationPanel = dynamic(() => import('./GdAnimationPanel').then((m) => m.GdAnimationPanel), { ssr: false, loading: ToolLoading });
const GdAssetsPanel = dynamic(() => import('./GdAssetsPanel').then((m) => m.GdAssetsPanel), { ssr: false, loading: ToolLoading });
const GdNarrativePanel = dynamic(() => import('./GdNarrativePanel').then((m) => m.GdNarrativePanel), { ssr: false, loading: ToolLoading });
const GdLoopsPanel = dynamic(() => import('./GdLoopsPanel').then((m) => m.GdLoopsPanel), { ssr: false, loading: ToolLoading });
const GdGddPanel = dynamic(() => import('./GdGddPanel').then((m) => m.GdGddPanel), { ssr: false, loading: ToolLoading });
const GdRuntimePanel = dynamic(() => import('./GdRuntimePanel').then((m) => m.GdRuntimePanel), { ssr: false, loading: ToolLoading });
const GdAnalysisPanel = dynamic(() => import('./GdAnalysisPanel').then((m) => m.GdAnalysisPanel), { ssr: false, loading: ToolLoading });
const GdCollabPanel = dynamic(() => import('./GdCollabPanel').then((m) => m.GdCollabPanel), { ssr: false, loading: ToolLoading });
const AssetStudioPanel = dynamic(() => import('./AssetStudioPanel').then((m) => m.AssetStudioPanel), { ssr: false, loading: ToolLoading });
const CreatureStudioPanel = dynamic(() => import('./CreatureStudioPanel').then((m) => m.CreatureStudioPanel), { ssr: false, loading: ToolLoading });

export function GameDesignTools({ gameId, onChange }: { gameId: string; onChange: () => void }) {
  const tools: BenchTool[] = [
    {
      id: 'level', name: "Level painter", about: "Paint tiles in layers, place objects and set up automatic tiles.",
      render: () => <GdLevelPanel gameId={gameId} onChange={onChange} />,
    },
    {
      id: 'entities', name: "Characters and items", about: "Edit fields and lists for everything in the game, and check balance.",
      render: () => <GdEntitiesPanel gameId={gameId} onChange={onChange} />,
    },
    {
      id: 'mechanics', name: "Mechanics", about: "Change or remove the rules of play.",
      render: () => <GdMechanicsPanel gameId={gameId} onChange={onChange} />,
    },
    {
      id: 'behaviour', name: "Behaviour rules", about: "When this happens, do that.",
      render: () => <GdBehaviorPanel gameId={gameId} onChange={onChange} />,
    },
    {
      id: 'animation', name: "Animation", about: "Order frames and set their timing.",
      render: () => <GdAnimationPanel gameId={gameId} onChange={onChange} />,
    },
    {
      id: 'assets', name: "Art and sound files", about: "Bring in and organise files for the game.",
      render: () => <GdAssetsPanel gameId={gameId} onChange={onChange} />,
    },
    {
      id: 'story', name: "Story map", about: "Edit scenes and the choices that link them.",
      render: () => <GdNarrativePanel gameId={gameId} onChange={onChange} />,
    },
    {
      id: 'loops', name: "Core loops", about: "Lay out what players repeat and check it holds together.",
      render: () => <GdLoopsPanel gameId={gameId} onChange={onChange} />,
    },
    {
      id: 'gdd', name: "Design document", about: "Write and reorder the sections of the design document.",
      render: () => <GdGddPanel gameId={gameId} onChange={onChange} />,
    },
    {
      id: 'run', name: "Play and collisions", about: "Set solid tiles, run the game and record a playtest.",
      render: () => <GdRuntimePanel gameId={gameId} onChange={onChange} />,
    },
    {
      id: 'analysis', name: "Design checks", about: "Check mechanics, how players move through the game and branching story.",
      render: () => <GdAnalysisPanel gameId={gameId} onChange={onChange} />,
    },
    {
      id: 'together', name: "Edit together", about: "Open a room and edit a level with someone else.",
      render: () => <GdCollabPanel gameId={gameId} onChange={onChange} />,
    },
    {
      id: 'buildings', name: "Building maker", about: "Shape a building for Concordia.",
      render: () => <AssetStudioPanel gameId={gameId} onChange={onChange} />,
    },
    {
      id: 'creatures', name: "Creature maker", about: "Shape a creature for Concordia.",
      render: () => <CreatureStudioPanel gameId={gameId} onChange={onChange} />,
    },
  ];
  return <ToolBench title="Workbench" intro="Paint levels, animate, script behaviour, write the story and test the game you have open." tools={tools} />;
}
