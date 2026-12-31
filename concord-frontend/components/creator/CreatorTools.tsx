'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import type React from 'react';
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';
import { useCreator } from './CreatorProvider';

const OverviewPanel = dynamic(() => import('./OverviewPanel').then((m) => m.OverviewPanel), { ssr: false, loading: ToolLoading });
const CrtPipelinePanel = dynamic(() => import('./CrtPipelinePanel').then((m) => m.CrtPipelinePanel), { ssr: false, loading: ToolLoading });
const CrtScheduledPanel = dynamic(() => import('./CrtScheduledPanel').then((m) => m.CrtScheduledPanel), { ssr: false, loading: ToolLoading });
const CrtCalendarPanel = dynamic(() => import('./CrtCalendarPanel').then((m) => m.CrtCalendarPanel), { ssr: false, loading: ToolLoading });
const CrtCommentsPanel = dynamic(() => import('./CrtCommentsPanel').then((m) => m.CrtCommentsPanel), { ssr: false, loading: ToolLoading });
const FollowersPanel = dynamic(() => import('./FollowersPanel').then((m) => m.FollowersPanel), { ssr: false, loading: ToolLoading });
const CrtAudiencePanel = dynamic(() => import('./CrtAudiencePanel').then((m) => m.CrtAudiencePanel), { ssr: false, loading: ToolLoading });
const CrtDemographicsPanel = dynamic(() => import('./CrtDemographicsPanel').then((m) => m.CrtDemographicsPanel), { ssr: false, loading: ToolLoading });
const CrtPerformancePanel = dynamic(() => import('./CrtPerformancePanel').then((m) => m.CrtPerformancePanel), { ssr: false, loading: ToolLoading });
const CrtRevenueChartPanel = dynamic(() => import('./CrtRevenueChartPanel').then((m) => m.CrtRevenueChartPanel), { ssr: false, loading: ToolLoading });
const CrtRevenuePanel = dynamic(() => import('./CrtRevenuePanel').then((m) => m.CrtRevenuePanel), { ssr: false, loading: ToolLoading });
const CrtMembershipPanel = dynamic(() => import('./CrtMembershipPanel').then((m) => m.CrtMembershipPanel), { ssr: false, loading: ToolLoading });
const CrtPayoutPanel = dynamic(() => import('./CrtPayoutPanel').then((m) => m.CrtPayoutPanel), { ssr: false, loading: ToolLoading });
const ProfilePanel = dynamic(() => import('./ProfilePanel').then((m) => m.ProfilePanel), { ssr: false, loading: ToolLoading });
const KnowledgeEntrepreneurBadge = dynamic(() => import('./KnowledgeEntrepreneurBadge'), { ssr: false, loading: ToolLoading });

/** These tools refresh the studio totals after a save. */
function Refreshing({ Panel }: { Panel: React.ComponentType<{ onChange: () => void }> }) {
  const { refreshStudio } = useCreator();
  return <Panel onChange={refreshStudio} />;
}

function StudioHome() {
  const { me } = useCreator();
  return (
    <>
      {me?.userId && <KnowledgeEntrepreneurBadge userId={me.userId} />}
      <OverviewPanel />
    </>
  );
}

const TOOLS: BenchTool[] = [
  {
    id: 'home', name: "Studio home", about: "Your stats, monthly goal, leaderboard, launch steps and what can be withdrawn.",
    render: () => <StudioHome />,
  },
  {
    id: 'pipeline', name: "Content pipeline", about: "Move ideas from first note to published, and keep one as a record.",
    render: () => <Refreshing Panel={CrtPipelinePanel} />,
  },
  {
    id: 'scheduled', name: "Scheduled posts", about: "See and change what is planned to go out.",
    render: () => <CrtScheduledPanel />,
  },
  {
    id: 'calendar', name: "Content calendar", about: "Your plan laid out by day.",
    render: () => <CrtCalendarPanel />,
  },
  {
    id: 'comments', name: "Comments", about: "Read, sort and answer comments you have logged.",
    render: () => <CrtCommentsPanel />,
  },
  {
    id: 'followers', name: "Followers", about: "Who follows you here and who you follow.",
    render: () => <FollowersPanel />,
  },
  {
    id: 'reach', name: "Reach", about: "Followers on each platform you track.",
    render: () => <Refreshing Panel={CrtAudiencePanel} />,
  },
  {
    id: 'demographics', name: "Demographics", about: "Age, place and other audience splits you enter.",
    render: () => <CrtDemographicsPanel />,
  },
  {
    id: 'performance', name: "Performance", about: "Compare how your posts did.",
    render: () => <CrtPerformancePanel />,
  },
  {
    id: 'trends', name: "Income over time", about: "Chart the income you have recorded.",
    render: () => <CrtRevenueChartPanel />,
  },
  {
    id: 'revenue', name: "Income log", about: "Record income by source.",
    render: () => <Refreshing Panel={CrtRevenuePanel} />,
  },
  {
    id: 'membership', name: "Membership", about: "Set up member levels and keep a list of members.",
    render: () => <Refreshing Panel={CrtMembershipPanel} />,
  },
  {
    id: 'payouts', name: "Payouts", about: "Keep track of payouts you have received elsewhere.",
    render: () => <CrtPayoutPanel />,
  },
  {
    id: 'profile', name: "Concord profile", about: "Edit the name, bio and links other people see here.",
    render: () => <ProfilePanel />,
  },
];

export function CreatorTools() {
  return <ToolBench title="Workroom" intro="Pipeline, calendar, followers, income and your Concord profile." tools={TOOLS} />;
}
