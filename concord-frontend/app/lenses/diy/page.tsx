'use client';

/**
 * DIY — one Instructables-style project workshop app.
 *
 * Single view union. Inline library CRUD extracted to DiyLibraryPanel;
 * workshop/showcase accordions folded into the active union. Page is a
 * thin shell.
 */

import { useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Hammer } from 'lucide-react';
import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { LiveIndicator } from '@/components/lens/LiveIndicator';
import { DTUExportButton } from '@/components/lens/DTUExportButton';
import { RealtimeDataPanel } from '@/components/lens/RealtimeDataPanel';
import { useLensNav } from '@/hooks/useLensNav';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { useLensCommand } from '@/hooks/useLensCommand';
import { DiyLibraryPanel } from '@/components/diy/DiyLibraryPanel';
import { ProjectWorkshop } from '@/components/diy/ProjectWorkshop';
import { DiyShowcase } from '@/components/diy/DiyShowcase';
import { omitCommunityRedditViews } from '@/lib/community/reddit-flag';
import { type DiyView, type ModeTab, diyTabsWithCounts } from '@/components/diy/diy-shared';
import { useLensData } from '@/lib/hooks/use-lens-data';
import { useQuery } from '@tanstack/react-query';
import { lensRun } from '@/lib/api/client';

const DESK_MODES = new Set<DiyView>([
  'projects', 'tools', 'materials', 'instructions', 'ideas', 'gallery', 'dashboard',
]);

export default function DIYLensPage() {
  useLensNav('diy');
  const { latestData, isLive, lastUpdated, insights } = useRealtimeLens('diy');
  const reduceMotion = useReducedMotion();
  const [active, setActive] = useState<DiyView>('projects');
  // Live per-view counts for the tab pills. useLensData shares the
  // ['lens','diy','list'] query family the library panel invalidates
  // on create/update/remove, so a new project moves its tab count.
  const projectsCount = useLensData('diy', 'Project', { seed: [] }).items.length;
  const toolsCount = useLensData('diy', 'Tool', { seed: [] }).items.length;
  const materialsCount = useLensData('diy', 'Material', { seed: [] }).items.length;
  const instructionsCount = useLensData('diy', 'Instruction', { seed: [] }).items.length;
  const ideasCount = useLensData('diy', 'Idea', { seed: [] }).items.length;
  const galleryCount = useLensData('diy', 'GalleryItem', { seed: [] }).items.length;
  const workshopCountQuery = useQuery({
    queryKey: ['diy', 'project-list-count'],
    queryFn: async () => {
      const r = await lensRun('diy', 'project-list', {});
      const macro = r.data?.result as { result?: { count?: number } } | undefined;
      return macro?.result?.count ?? 0;
    },
  });
  const navViews = omitCommunityRedditViews(
    diyTabsWithCounts({
      projects: projectsCount,
      tools: toolsCount,
      materials: materialsCount,
      instructions: instructionsCount,
      ideas: ideasCount,
      gallery: galleryCount,
      workshop: workshopCountQuery.data ?? 0,
    }),
    ['showcase'],
  );

  useLensCommand(
    navViews.map((v) => ({
      id: `view-${v.id}`,
      keys: v.keys,
      description: `${v.label} — ${v.hint}`,
      category: 'navigation' as const,
      action: () => setActive(v.id),
    })),
    { lensId: 'diy' },
  );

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

  let body: ReactNode = null;
  if (DESK_MODES.has(active)) {
    body = <DiyLibraryPanel mode={active as ModeTab | 'dashboard'} />;
  } else if (active === 'workshop') {
    body = <ProjectWorkshop />;
  } else {
    body = <DiyShowcase />;
  }

  return (
    <LensShell lensId="diy" asMain={false}>

      <DepthBadge lensId="diy" size="sm" className="ml-2" />
      <NorthStarFrame
        lensId="diy"
        crumb="DIY"
        subtitle="Projects, tools, materials, instructions, ideas and a gallery: the whole workshop."
        actions={(
          <>
            <LiveIndicator isLive={isLive} lastUpdated={lastUpdated} compact />
            <DTUExportButton domain="diy" data={{}} compact />
          </>
        )}
        tabs={navViews}
        activeTab={active}
        onTab={(id) => setActive(id as DiyView)}
        tabsLabel="DIY views"
        cta={{ label: 'Start a project', icon: Hammer, onClick: () => setActive('projects'), title: 'Open the project notebook (1)' }}
      >
        <div className="space-y-5">
          <AnimatePresence mode="wait">
            <motion.div key={active} {...motionProps}>
              {body}
            </motion.div>
          </AnimatePresence>
          <RealtimeDataPanel domain="diy" data={latestData} isLive={isLive} lastUpdated={lastUpdated} insights={insights} compact />
        </div>
      </NorthStarFrame>
    </LensShell>
  );
}
