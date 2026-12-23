'use client';

import { useRef } from 'react';
import { LayoutGrid } from 'lucide-react';
import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { LiveIndicator } from '@/components/lens/LiveIndicator';
import { CrossDomainSearch } from '@/components/all/CrossDomainSearch';
import { SubstratePulsePanel } from '@/components/all/SubstratePulsePanel';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensNav } from '@/hooks/useLensNav';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import { useUIStore } from '@/store/ui';

/** Search over everything saved, whichever app it came from. The apps themselves are listed in the app drawer. */
export default function AllSavedPage() {
  useLensNav('all');
  const { isLive, lastUpdated } = useRealtimeLens('all');
  const search = useRef<HTMLDivElement>(null);
  const openDrawer = useUIStore((s) => s.setSidebarOpen);
  useLensCommand(
    [{ id: 'focus-search', keys: '/', description: 'Search everything saved', category: 'navigation',
      action: () => search.current?.querySelector('input')?.focus() }],
    { lensId: 'all' }
  );
  return (
    <LensShell lensId="all" asMain={false}>
      <NorthStarFrame lensId="all" crumb="All DTUs" subtitle="Search everything saved, whichever app it came from."
        actions={<LiveIndicator isLive={isLive} lastUpdated={lastUpdated} compact />}
        cta={{ label: 'Open an app', icon: LayoutGrid, onClick: () => openDrawer(true), title: 'Open the app drawer' }}>
        <div className="space-y-5">
          <div ref={search} className="rounded-2xl border border-white/10 bg-[#111] p-4 sm:p-5"><CrossDomainSearch /></div>
          <SubstratePulsePanel />
        </div>
      </NorthStarFrame>
    </LensShell>
  );
}
