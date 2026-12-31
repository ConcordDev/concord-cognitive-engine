'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';
import { PipingProvider } from '@/components/panel-polish';

const MeetingsWorkspace = dynamic(() => import('./MeetingsWorkspace').then((m) => m.MeetingsWorkspace), { ssr: false, loading: ToolLoading });
const DecisionArchive = dynamic(() => import('./DecisionArchive').then((m) => m.DecisionArchive), { ssr: false, loading: ToolLoading });
const BudgetForecast = dynamic(() => import('./BudgetForecast').then((m) => m.BudgetForecast), { ssr: false, loading: ToolLoading });
const CouncilActionPanel = dynamic(() => import('./CouncilActionPanel').then((m) => m.CouncilActionPanel), { ssr: false, loading: ToolLoading });
const CouncilVoices = dynamic(() => import('./CouncilVoices').then((m) => m.CouncilVoices), { ssr: false, loading: ToolLoading });

const TOOLS: BenchTool[] = [
  {
    id: 'meetings', name: "Meetings", about: "Schedule a meeting, build the agenda, check people in and carry actions forward.",
    render: () => <MeetingsWorkspace />,
  },
  {
    id: 'archive', name: "Decisions and ranked ballots", about: "Search past decisions and count ranked-choice ballots.",
    render: () => <DecisionArchive />,
  },
  {
    id: 'budget', name: "Budget forecast", about: "See the likely, low and high cost of a proposal you wrote.",
    render: () => <BudgetForecast />,
  },
  {
    id: 'bench', name: "Deliberate", about: "Weigh a question, count votes, draft minutes and look for conflicts.",
    render: () => <PipingProvider><CouncilActionPanel /></PipingProvider>,
  },
  {
    id: 'voices', name: "Other viewpoints", about: "Hear how different viewpoints judge a proposal.",
    render: () => <CouncilVoices />,
  },
];

export function CouncilTools() {
  return <ToolBench title="Meetings" intro="Run a meeting from agenda to minutes, count ranked ballots and test a budget." tools={TOOLS} />;
}
