'use client';

/**
 * Goals — one OKR / personal-goal / agent-autonomy app.
 *
 * Single view union (goals | challenges | milestones | okr | analytics |
 * autonomy | feed). Hero/create/list logic lives in panels. Page is a thin
 * shell (paper/agents gold).
 */

import { useMemo, useState, type ComponentType } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  Target, Swords, TrendingUp, Flag, Zap, Users, Sparkles, Plus,
} from 'lucide-react';
import { LensShell } from '@/components/lens/LensShell';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { useLensNav } from '@/hooks/useLensNav';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensIdentity } from '@/hooks/useLensIdentity';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import { RealtimeDataPanel } from '@/components/lens/RealtimeDataPanel';
import { GoalsListPanel, GOALS_NEW_EVENT } from '@/components/goals/GoalsListPanel';
import { ChallengesPanel } from '@/components/goals/ChallengesPanel';
import { MilestonesPanel } from '@/components/goals/MilestonesPanel';
import { OKRWorkspace } from '@/components/goals/OKRWorkspace';
import { GoalsAnalyticsTools } from '@/components/goals/GoalsAnalyticsTools';
import { AgentAutonomyPanel } from '@/components/goals/AgentAutonomyPanel';
import { GoalSearch } from '@/components/goals/GoalSearch';
import { ProductivityFeed } from '@/components/goals/ProductivityFeed';
import { omitCommunityRedditViews } from '@/lib/community/reddit-flag';
import type { GoalTab } from '@/components/goals/goals-model';

const VIEWS: { id: GoalTab; label: string; keys: string; hint: string; icon: typeof Target }[] = [
  { id: 'goals', label: 'Goals', keys: 'g', hint: 'Personal goal tracker', icon: Target },
  { id: 'challenges', label: 'Challenges', keys: 'c', hint: 'Self-tracked streaks', icon: Swords },
  { id: 'milestones', label: 'Milestones', keys: 'm', hint: 'Completions + badges', icon: TrendingUp },
  { id: 'okr', label: 'OKRs', keys: 'o', hint: 'Alignment · check-ins · teams', icon: Flag },
  { id: 'analytics', label: 'Analytics', keys: 'a', hint: 'Scoring · decompose · forecast', icon: TrendingUp },
  { id: 'autonomy', label: 'Autonomy', keys: 'u', hint: 'Agent goal system', icon: Zap },
  { id: 'feed', label: 'Feed', keys: 'f', hint: 'Productivity community', icon: Users },
];

const PANELS: Record<GoalTab, ComponentType> = {
  goals: GoalsListPanel,
  challenges: ChallengesPanel,
  milestones: MilestonesPanel,
  okr: OKRWorkspace,
  analytics: GoalsAnalyticsTools,
  autonomy: AgentAutonomyPanel,
  feed: ProductivityFeed,
};

export default function GoalsLensPage() {
  useLensNav('goals');
  useLensIdentity('goals');
  const { latestData: realtimeData, insights: realtimeInsights, isLive, lastUpdated } = useRealtimeLens('goals');
  const reduceMotion = useReducedMotion();
  const [active, setActive] = useState<GoalTab>('goals');
  // FIX-goals-009 leg 1: the New goal action lives on this page, not in the
  // list panel. Each click bumps this nonce; the goals panel opens its
  // create form whenever the nonce changes (including on mount after a
  // view switch), so the action works from every view, not just the list.
  const [newGoalNonce, setNewGoalNonce] = useState(0);
  // FIX-goals-009 GoalSearch: the list filter a picked Goal suggestion
  // applies — the goals panel reads it, the other panels ignore it.
  const [listQuery, setListQuery] = useState('');
  const navViews = omitCommunityRedditViews(VIEWS, ['feed']);

  useLensCommand(
    navViews.map((v) => ({
      id: `view-${v.id}`,
      keys: v.keys,
      description: `${v.label} — ${v.hint}`,
      category: 'navigation' as const,
      action: () => setActive(v.id),
    })),
    { lensId: 'goals' },
  );

  const Panel = PANELS[active];
  const chip = 'inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-4 py-2 text-[14px] text-zinc-300 transition-colors hover:border-white/20 hover:text-zinc-100';
  const motionProps = useMemo(
    () => (reduceMotion
      ? { initial: false as const, animate: { opacity: 1 }, exit: { opacity: 1 }, transition: { duration: 0 } }
      : {
          initial: { opacity: 0, y: 8 },
          animate: { opacity: 1, y: 0 },
          exit: { opacity: 0, y: -6 },
          transition: { duration: 0.16 },
        }),
    [reduceMotion],
  );

  return (
    <LensShell lensId="goals" asMain={false}>
      <DepthBadge lensId="goals" size="sm" className="ml-2" />
      <div data-lens-theme="goals" className="px-8 pt-4 pb-20 md:pb-6">
        {/* FIX-goals-009 leg 1: the New goal action is position:fixed, so
            its DOM position is free — it mounts FIRST in the page content
            so a keyboard user reaches it first inside <main>, instead of
            tabbing through the header chips, GoalSearch and the six
            view-nav buttons first (31 Tabs live). It used to mount first
            in the list panel, which sits after all of that. */}
        {/* FIX-goals-004: this button kept the desktop fixed placement
            (bottom-8 right-8) at phone width, where the MobileNav
            (fixed bottom-0, z-50) covers its lower strip and the Help
            launcher crowds its right edge — the nav intercepted the
            pointer events. It now takes the NorthStarFrame CTA's
            mobile geometry: on the nav's own line (bottom 4rem +
            safe-area), left of the Help launcher (right 4.75rem),
            icon-collapsed below sm with the label kept as the
            accessible name; from md (nav hidden) the desktop
            placement returns. */}
        <button
          type="button"
          onClick={() => { setActive('goals'); setNewGoalNonce((n) => n + 1); }}
          className="fixed bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] right-[4.75rem] z-30 inline-flex min-h-[44px] items-center gap-2 rounded-full bg-teal-400 px-4 py-2.5 text-[15px] font-medium text-black shadow-[0_8px_32px_rgba(45,212,191,0.25)] transition-colors hover:bg-teal-300 sm:px-6 sm:py-3.5 md:bottom-8 lg:right-8"
          aria-label="New goal"
        >
          <Plus className="h-4 w-4" />
          <span className="hidden sm:inline">New goal</span>
        </button>
        {/* North star (docs/lens-northstar/07-goals): name header, two
            starter chips, quiet view links; the list follows. */}
        <h1 className="font-vault text-[2.75rem] leading-tight text-zinc-100">Goals</h1>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={() => setActive('okr')} className={chip}>
            <Sparkles className="h-4 w-4 text-violet-400" /> Open OKRs
          </button>
          <button
            type="button"
            onClick={() => { setActive('goals'); window.dispatchEvent(new CustomEvent(GOALS_NEW_EVENT, { detail: { weekly: true } })); }}
            className={chip}
          >
            <Target className="h-4 w-4 text-violet-400" /> Set a weekly focus
          </button>
        </div>
        <GoalSearch onNavigate={(v) => setActive(v)} onPickGoal={(title) => { setActive('goals'); setListQuery(title); }} />
        <nav className="mt-6 mb-2 flex flex-wrap gap-4 text-[13px]" aria-label="Goals views">
          {navViews.map((v) => {
            const on = active === v.id;
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => setActive(v.id)}
                className={on ? 'text-zinc-100' : 'text-zinc-500 hover:text-zinc-200'}
                aria-current={on ? 'page' : undefined}
                title={`${v.hint} (${v.keys})`}
              >
                {v.label}
              </button>
            );
          })}
        </nav>

        <AnimatePresence mode="wait">
          <motion.div key={active} {...motionProps} className="pt-4">
            {active === 'goals' ? (
              <GoalsListPanel openCreateNonce={newGoalNonce} listQuery={listQuery} onClearListQuery={() => setListQuery('')} />
            ) : (
              <Panel />
            )}
          </motion.div>
        </AnimatePresence>

        {realtimeData && (
          <RealtimeDataPanel
            domain="goals"
            data={realtimeData}
            isLive={isLive}
            lastUpdated={lastUpdated}
            insights={realtimeInsights}
            compact
          />
        )}

        {/* §9 fix: hideWhenEmpty makes the panel (and its refresh
            button) vanish once loading settles empty — the control
            existed only mid-load, disabled. Keeping the settled
            section mounted leaves an enabled refresh in place. */}
        <CrossLensRecentsPanel lensId="goals" sinceDays={7} limit={6} hideWhenEmpty={false} className="mt-3" />
      </div>
    </LensShell>
  );
}
