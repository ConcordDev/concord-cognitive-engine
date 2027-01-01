'use client';

/**
 * Nonprofit — The Giving Tree.
 * Rooms: Campaigns, Donors, Giving page, Grants, Volunteers, Receipts and
 * the Office, which holds the donor desk, campaign manager and lookups.
 * Payments are not open: a record of giving, no money moves here.
 */

import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { RealtimeDataPanel } from '@/components/lens/RealtimeDataPanel';
import GivingTree from '@/components/nonprofit/GivingTree';
import { useLensNav } from '@/hooks/useLensNav';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';

export default function NonprofitLensPage() {
  useLensNav('nonprofit');
  const { latestData: realtimeData, isLive, lastUpdated, insights: realtimeInsights } = useRealtimeLens('nonprofit');
  return (
    <LensShell lensId="nonprofit" asMain={false}>
      <NorthStarFrame
        lensId="nonprofit"
        crumb="Nonprofit"
        subtitle="The Giving Tree: campaigns are branches, recorded gifts grow leaves, payments not open"
        actions={
          <DepthBadge lensId="nonprofit" size="sm" />
        }
      >
        <GivingTree />
        {realtimeData && (
          <div className="mt-4">
            <RealtimeDataPanel domain="nonprofit" data={realtimeData} isLive={isLive} lastUpdated={lastUpdated} insights={realtimeInsights} compact />
          </div>
        )}
      </NorthStarFrame>
    </LensShell>
  );
}
