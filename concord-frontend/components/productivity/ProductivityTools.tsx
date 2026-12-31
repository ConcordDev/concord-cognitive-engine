'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';

const ProductivityCollabPanel = dynamic(() => import('./ProductivityCollabPanel').then((m) => m.ProductivityCollabPanel), { ssr: false, loading: ToolLoading });
const ProductivityFocusPanel = dynamic(() => import('./ProductivityFocusPanel').then((m) => m.ProductivityFocusPanel), { ssr: false, loading: ToolLoading });
const ProductivityCalendarPanel = dynamic(() => import('./ProductivityCalendarPanel').then((m) => m.ProductivityCalendarPanel), { ssr: false, loading: ToolLoading });
const ProductivityFiltersPanel = dynamic(() => import('./ProductivityFiltersPanel').then((m) => m.ProductivityFiltersPanel), { ssr: false, loading: ToolLoading });
const ProductivityRemindersPanel = dynamic(() => import('./ProductivityRemindersPanel').then((m) => m.ProductivityRemindersPanel), { ssr: false, loading: ToolLoading });
const ProductivityTasksPanel = dynamic(() => import('./ProductivityTasksPanel').then((m) => m.ProductivityTasksPanel), { ssr: false, loading: ToolLoading });

export function ProductivityTools({ onChange }: { onChange: () => void }) {
  const tools: BenchTool[] = [
    {
      id: 'sharing', name: "Shared projects", about: "Share a project, assign tasks and comment.",
      render: () => <ProductivityCollabPanel onChange={onChange} />,
    },
    {
      id: 'priority', name: "Priority grid and focus", about: "Sort tasks by urgent and important, and log focus time.",
      render: () => <ProductivityFocusPanel onChange={onChange} />,
    },
    {
      id: 'calendar', name: "Calendar and files", about: "See tasks by date, and import or export a calendar file.",
      render: () => <ProductivityCalendarPanel onChange={onChange} />,
    },
    {
      id: 'filters', name: "Saved filters", about: "Save a search you use often.",
      render: () => <ProductivityFiltersPanel onChange={onChange} />,
    },
    {
      id: 'reminders', name: "Reminders", about: "Set and clear reminders on tasks.",
      render: () => <ProductivityRemindersPanel onChange={onChange} />,
    },
    {
      id: 'tasks', name: "Edit tasks", about: "Open any task to change its details, steps and comments.",
      render: () => <ProductivityTasksPanel onChange={onChange} />,
    },
  ];
  return <ToolBench title="Planner" intro="Share projects, sort by priority, save filters and swap calendars with other apps." tools={tools} />;
}
