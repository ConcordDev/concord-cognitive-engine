'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';
import { EstateProvider } from './EstateContext';

const BeneficiariesPanel = dynamic(() => import('./BeneficiariesPanel').then((m) => m.BeneficiariesPanel), { ssr: false, loading: ToolLoading });
const WillsPanel = dynamic(() => import('./WillsPanel').then((m) => m.WillsPanel), { ssr: false, loading: ToolLoading });
const AssetsPanel = dynamic(() => import('./AssetsPanel').then((m) => m.AssetsPanel), { ssr: false, loading: ToolLoading });
const ExecutorsPanel = dynamic(() => import('./ExecutorsPanel').then((m) => m.ExecutorsPanel), { ssr: false, loading: ToolLoading });
const ProbatePanel = dynamic(() => import('./ProbatePanel').then((m) => m.ProbatePanel), { ssr: false, loading: ToolLoading });

const TOOLS: BenchTool[] = [
  {
    id: 'people', name: "Beneficiaries", about: "Add people and set each one’s share.",
    render: () => <EstateProvider><BeneficiariesPanel /></EstateProvider>,
  },
  {
    id: 'wills', name: "Will drafts", about: "Write a draft, keep every version and restore an earlier one.",
    render: () => <EstateProvider><WillsPanel /></EstateProvider>,
  },
  {
    id: 'assets', name: "Assets", about: "List what you own and its value.",
    render: () => <EstateProvider><AssetsPanel /></EstateProvider>,
  },
  {
    id: 'executors', name: "Executors", about: "Choose who carries out your wishes and record their answer.",
    render: () => <EstateProvider><ExecutorsPanel /></EstateProvider>,
  },
  {
    id: 'probate', name: "Timeline", about: "The steps in order, with dates.",
    render: () => <EstateProvider><ProbatePanel /></EstateProvider>,
  },
];

export function InheritanceTools() {
  return <ToolBench title="Records" intro="Edit the full records behind your estate box. Nothing here is legal advice or a legal filing." tools={TOOLS} />;
}
