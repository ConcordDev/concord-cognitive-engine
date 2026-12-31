'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';

const HabitBuilder = dynamic(() => import('./HabitBuilder').then((m) => m.HabitBuilder), { ssr: false, loading: ToolLoading });
const DailyTodayPanel = dynamic(() => import('./DailyTodayPanel').then((m) => m.DailyTodayPanel), { ssr: false, loading: ToolLoading });
const DailyJournal = dynamic(() => import('./DailyJournal').then((m) => m.DailyJournal), { ssr: false, loading: ToolLoading });
const EntryHeatmap = dynamic(() => import('./EntryHeatmap').then((m) => m.EntryHeatmap), { ssr: false, loading: ToolLoading });
const DailyInspiration = dynamic(() => import('./DailyInspiration').then((m) => m.DailyInspiration), { ssr: false, loading: ToolLoading });

const TOOLS: BenchTool[] = [
  {
    id: 'habits', name: "Habits", about: "Add a habit and check it off each day.",
    render: () => <HabitBuilder />,
  },
  {
    id: 'today', name: "Focus and weekly review", about: "Run a focus timer, see your day in short and review the week.",
    render: () => <DailyTodayPanel />,
  },
  {
    id: 'mood', name: "Moods over time", about: "See how your moods have moved across your entries.",
    render: () => <DailyJournal />,
  },
  {
    id: 'map', name: "Writing map", about: "A year of entries at a glance.",
    render: () => <EntryHeatmap />,
  },
  {
    id: 'quote', name: "A line to start with", about: "Bring in a quote and keep the ones you like.",
    render: () => <DailyInspiration />,
  },
];

export function DailyTools() {
  return <ToolBench title="Habits & focus" intro="Build habits, time your focus and look back on the week." tools={TOOLS} />;
}
