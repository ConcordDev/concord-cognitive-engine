'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';

const SchemaDesigner = dynamic(() => import('./SchemaDesigner').then((m) => m.SchemaDesigner), { ssr: false, loading: ToolLoading });
const AnalysisPanel = dynamic(() => import('./AnalysisPanel').then((m) => m.AnalysisPanel), { ssr: false, loading: ToolLoading });

const TOOLS: BenchTool[] = [
  {
    id: 'schema', name: "Schema designer", about: "Draw tables and relations, rename them and export the SQL.",
    render: () => <SchemaDesigner />,
  },
  {
    id: 'analysis', name: "Schema and query advice", about: "Check a schema, plan a migration and see which indexes would help.",
    render: () => <AnalysisPanel />,
  },
];

export function DatabaseTools() {
  return <ToolBench title="Designer" intro="Draw a schema, rename things safely and get advice on indexes." tools={TOOLS} />;
}
