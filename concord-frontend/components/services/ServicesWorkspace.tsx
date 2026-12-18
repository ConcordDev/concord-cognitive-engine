'use client';

/**
 * Services — one Square/Booksy service-business app.
 *
 * Single view union (desk | suite | feed | retention). Accordion
 * toggles for feed/retention and the bolted-on BookingSuite are folded
 * into the union. Page is a thin shell; ServicesDeskPanel owns ModeTab CRUD
 * + report macros.
 */

import { useMemo, useState, type ComponentType } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Scissors, CalendarRange, MessageSquare, TrendingUp } from 'lucide-react';
import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { useLensNav } from '@/hooks/useLensNav';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensIdentity } from '@/hooks/useLensIdentity';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import { DTUExportButton } from '@/components/lens/DTUExportButton';
import { ServicesDeskPanel } from '@/components/services/ServicesDeskPanel';
import { BookingSuite } from '@/components/services/BookingSuite';
import { ServicesFeed } from '@/components/services/ServicesFeed';
import { isCommunityRedditEnabled, omitCommunityRedditViews } from '@/lib/community/reddit-flag';
import { RevenueRetentionPanel } from '@/components/services/RevenueRetentionPanel';
import type { ServicesView } from '@/components/services/services-model';

const VIEWS: { id: ServicesView; label: string; keys: string; hint: string; icon: typeof Scissors }[] = [
  { id: 'desk', label: 'Desk', keys: '1', hint: 'Appointments · clients · POS', icon: Scissors },
  { id: 'suite', label: 'Booking suite', keys: '2', hint: 'Grid · self-book · shifts', icon: CalendarRange },
  { id: 'feed', label: 'Discussion', keys: '3', hint: 'Small-business feed', icon: MessageSquare },
  { id: 'retention', label: 'Revenue', keys: '4', hint: 'Revenue · retention', icon: TrendingUp },
];

function SuitePanel() {
  return (
    <section className="rounded-2xl border border-white/10 bg-[#111] p-4">
      <BookingSuite />
    </section>
  );
}

function FeedPanel() {
  if (!isCommunityRedditEnabled()) return null;
  return (
    <section className="rounded-2xl border border-white/10 bg-[#111] p-4">
      <ServicesFeed />
    </section>
  );
}

function RetentionPanel() {
  return (
    <section className="rounded-2xl border border-white/10 bg-[#111] p-4">
      <RevenueRetentionPanel />
    </section>
  );
}

const PANELS: Record<ServicesView, ComponentType> = {
  desk: ServicesDeskPanel,
  suite: SuitePanel,
  feed: FeedPanel,
  retention: RetentionPanel,
};

export function ServicesWorkspace({ embedded = false }: { embedded?: boolean } = {}) {
  useLensNav('services');
  useLensIdentity('services');
  const { latestData: realtimeData } = useRealtimeLens('services');
  const reduceMotion = useReducedMotion();
  const [active, setActive] = useState<ServicesView>('desk');
  const navViews = omitCommunityRedditViews(VIEWS, ['feed']);

  useLensCommand(
    embedded ? [] : navViews.map((v) => ({
      id: `view-${v.id}`,
      keys: v.keys,
      description: `${v.label} — ${v.hint}`,
      category: 'navigation' as const,
      action: () => setActive(v.id),
    })),
    { lensId: 'services' },
  );

  const Panel = PANELS[active];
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

  if (embedded) {
    return (
      <div className="space-y-4" data-testid="services-embedded">
        <div role="tablist" aria-label="Booking views" className="flex flex-wrap gap-2">
          {navViews.map((v) => (
            <button
              key={v.id}
              type="button"
              role="tab"
              aria-selected={active === v.id}
              onClick={() => setActive(v.id)}
              className={`rounded-lg border px-3 py-1.5 text-sm ${active === v.id ? 'border-white/30 bg-white/10 text-white' : 'border-white/10 text-zinc-400 hover:text-white'}`}
            >
              {v.label}
            </button>
          ))}
        </div>
        <Panel />
      </div>
    );
  }

  return (
    <LensShell lensId="services" asMain={false}>

      <DepthBadge lensId="services" size="sm" className="ml-2" />
      <NorthStarFrame
        lensId="services"
        crumb="Services"
        subtitle="Bookings, POS, staff and retention for a service business."
        tabs={navViews}
        activeTab={active}
        onTab={(id) => setActive(id as ServicesView)}
        actions={
          <>
            <DTUExportButton domain="services" data={realtimeData || {}} compact />
          </>
        }
        tabsLabel="Services views"
        cta={{ label: 'Open the desk', icon: Scissors, onClick: () => setActive('desk'), title: 'Open the appointments desk (1)' }}
      >
        <AnimatePresence mode="wait">
          <motion.div key={active} {...motionProps}>
            <Panel />
          </motion.div>
        </AnimatePresence>
      </NorthStarFrame>
    </LensShell>
  );
}
