'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';
import { PipingProvider } from '@/components/panel-polish';

const CollabBoardSection = dynamic(() => import('./CollabBoardSection').then((m) => m.CollabBoardSection), { ssr: false, loading: ToolLoading });
const WhiteboardMoodboardPanel = dynamic(() => import('./WhiteboardMoodboardPanel').then((m) => m.WhiteboardMoodboardPanel), { ssr: false, loading: ToolLoading });
const WhiteboardArrangementPanel = dynamic(() => import('./WhiteboardArrangementPanel').then((m) => m.WhiteboardArrangementPanel), { ssr: false, loading: ToolLoading });
const WhiteboardActionPanel = dynamic(() => import('./WhiteboardActionPanel').then((m) => m.WhiteboardActionPanel), { ssr: false, loading: ToolLoading });
const WhiteboardWorkbench = dynamic(() => import('./WhiteboardWorkbench').then((m) => m.WhiteboardWorkbench), { ssr: false, loading: ToolLoading });
const WhiteboardActionsStrip = dynamic(() => import('./WhiteboardActionsStrip').then((m) => m.WhiteboardActionsStrip), { ssr: false, loading: ToolLoading });

export function WhiteboardTools({ boardId }: { boardId?: string }) {
  const tools: BenchTool[] = [
    {
      id: 'live', name: "Live boards", about: "Draw with other people in real time, with cursors, frames, connectors, embeds and board summaries.",
      render: () => <CollabBoardSection />,
    },
    {
      id: 'mood', name: "Moodboard", about: "Collect images and colours on one board.",
      render: () => <WhiteboardMoodboardPanel />,
    },
    {
      id: 'arrange', name: "Arrange ideas", about: "Lay ideas out in order.",
      render: () => <WhiteboardArrangementPanel />,
    },
    {
      id: 'actions', name: "Votes, access and templates", about: "Manage votes, who can open a board, and saved templates.",
      render: () => <PipingProvider><WhiteboardActionPanel /></PipingProvider>,
    },
    {
      id: 'blueprint', name: "Turn a board into a blueprint", about: "Open a board and publish it as a Concordia blueprint.",
      render: (close) => <WhiteboardWorkbench open onClose={close} />,
    },
    {
      id: 'shapes', name: "Shape and layout checks", about: "Find shapes, tidy the layout and group what belongs together.",
      render: () => <WhiteboardActionsStrip boardId={boardId} />,
    },
  ];
  return <ToolBench title="Toolkit" intro="Draw together live, present, summarise a board and arrange ideas." tools={tools} />;
}
