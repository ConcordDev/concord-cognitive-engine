'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';

const TemplatePicker = dynamic(() => import('./TemplatePicker').then((m) => m.TemplatePicker), { ssr: false, loading: ToolLoading });
const BacklinksPanel = dynamic(() => import('./BacklinksPanel').then((m) => m.BacklinksPanel), { ssr: false, loading: ToolLoading });
const AnalysisPanel = dynamic(() => import('./AnalysisPanel').then((m) => m.AnalysisPanel), { ssr: false, loading: ToolLoading });
const WorkspacePanel = dynamic(() => import('./WorkspacePanel').then((m) => m.WorkspacePanel), { ssr: false, loading: ToolLoading });
const GuidePanel = dynamic(() => import('./GuidePanel').then((m) => m.GuidePanel), { ssr: false, loading: ToolLoading });
const ApiHubPanel = dynamic(() => import('./ApiHubPanel').then((m) => m.ApiHubPanel), { ssr: false, loading: ToolLoading });
const DocsToolingGallery = dynamic(() => import('./DocsToolingGallery').then((m) => m.DocsToolingGallery), { ssr: false, loading: ToolLoading });

export function DocsTools({ pageId, onOpenPage }: { pageId: string; onOpenPage: (id: string) => void }) {
  const tools: BenchTool[] = [
    {
      id: 'templates', name: "Start from a template", about: "Pick a ready-made page and it opens in Pages.",
      render: (close) => <TemplatePicker onClose={close} onApplied={(id) => { close(); onOpenPage(id); }} />,
    },
    {
      id: 'links', name: "Linked pages", about: "See which pages mention the one you have open.",
      render: () => (pageId ? <BacklinksPanel pageId={pageId} onOpenPage={onOpenPage} /> : <p className="text-sm">Open a page in Pages first, then come back to see what links to it.</p>),
    },
    {
      id: 'checks', name: "Writing checks", about: "Measure how easy a page is to read, find cross-references and compare versions.",
      render: () => <AnalysisPanel />,
    },
    {
      id: 'stats', name: "Workspace at a glance", about: "Counts and recent changes across your pages.",
      render: () => <WorkspacePanel />,
    },
    {
      id: 'guide', name: "Concord guide", about: "How the parts of Concord work.",
      render: () => <GuidePanel />,
    },
    {
      id: 'api', name: "API reference", about: "Every public endpoint, searchable.",
      render: () => <ApiHubPanel />,
    },
    {
      id: 'repos', name: "Documentation projects", about: "Open-source documentation tools on GitHub.",
      render: () => <DocsToolingGallery />,
    },
  ];
  return <ToolBench title="Library" intro="Templates, linked pages, writing checks and the Concord guide." tools={tools} />;
}
