'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';

const SOCConsole = dynamic(() => import('./SOCConsole').then((m) => m.SOCConsole), { ssr: false, loading: ToolLoading });
const ThreatVulnPanel = dynamic(() => import('./ThreatVulnPanel').then((m) => m.ThreatVulnPanel), { ssr: false, loading: ToolLoading });
const VulnManager = dynamic(() => import('./VulnManager').then((m) => m.VulnManager), { ssr: false, loading: ToolLoading });
const SecurityAdvisories = dynamic(() => import('./SecurityAdvisories').then((m) => m.SecurityAdvisories), { ssr: false, loading: ToolLoading });

const TOOLS: BenchTool[] = [
  {
    id: 'soc', name: "Events and rules", about: "Bring in events, write alert rules, run playbooks and review badge use.",
    render: () => <SOCConsole />,
  },
  {
    id: 'assess', name: "Self-assessment", about: "Score threats and check a list of software for known weak spots.",
    render: () => <ThreatVulnPanel />,
  },
  {
    id: 'vulns', name: "Weak spots to fix", about: "Track each weak spot until it is fixed.",
    render: () => <VulnManager />,
  },
  {
    id: 'advisories', name: "New advisories", about: "Recent public advisories from GitHub.",
    render: () => <SecurityAdvisories />,
  },
];

export function SecurityTools() {
  return <ToolBench title="Console" intro="Correlate events, check weak spots and follow new public advisories." tools={TOOLS} />;
}
