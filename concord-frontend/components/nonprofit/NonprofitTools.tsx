'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';
import { PipingProvider } from '@/components/panel-polish';

const NonprofitOverviewPanel = dynamic(() => import('./NonprofitOverviewPanel').then((m) => m.NonprofitOverviewPanel), { ssr: false, loading: ToolLoading });
const NonprofitWorkbench = dynamic(() => import('./NonprofitWorkbench').then((m) => m.NonprofitWorkbench), { ssr: false, loading: ToolLoading });
const CampaignManager = dynamic(() => import('./CampaignManager').then((m) => m.CampaignManager), { ssr: false, loading: ToolLoading });
const NonprofitActionPanel = dynamic(() => import('./NonprofitActionPanel').then((m) => m.NonprofitActionPanel), { ssr: false, loading: ToolLoading });
const PropublicaSearch = dynamic(() => import('./PropublicaSearch').then((m) => m.PropublicaSearch), { ssr: false, loading: ToolLoading });

const TOOLS: BenchTool[] = [
  {
    id: 'overview', name: "At a glance", about: "Campaigns, donors, money raised and volunteer hours in one row.",
    render: (_close, open) => <NonprofitOverviewPanel onOpen={(v) => open({ Workbench: 'donors', Campaigns: 'campaigns', Explorer: 'orgs' }[v])} />,
  },
  {
    id: 'donors', name: "Donor desk", about: "Donor files, monthly pledges, messages, receipts, giving pages, volunteers and event teams.",
    render: () => <NonprofitWorkbench />,
  },
  {
    id: 'campaigns', name: "Campaign manager", about: "Create a campaign, change it and log donations against it.",
    render: () => <CampaignManager />,
  },
  {
    id: 'calc', name: "Quick checks", about: "Work out donor retention, campaign pace, grant deadlines and impact.",
    render: () => <PipingProvider><NonprofitActionPanel /></PipingProvider>,
  },
  {
    id: 'orgs', name: "Look up a nonprofit", about: "Search public tax filings by name.",
    render: () => <PropublicaSearch />,
  },
];

export function NonprofitTools() {
  return <ToolBench title="Office" intro="The donor desk, campaign manager, quick checks and public filings." tools={TOOLS} />;
}
