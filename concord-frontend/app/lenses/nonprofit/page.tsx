'use client';

/**
 * Nonprofit — The Giving Tree (approved 2026-12-22).
 * Bright daylight cream/leaf-green/bark-brown, apricot sole
 * primary. Rooms: Campaigns · Donors · Giving page · Grants ·
 * Volunteers · Receipts. Payments are not open yet — a record of
 * giving, no money moves here. Old Overview/Workbench/Campaigns/
 * Analysis/Explorer panels are unmounted, records preserved.
 * The DepthBadge is this page's one tier statement; the nonprofit
 * feed stays a RealtimeDataPanel under the tree.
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
        subtitle="The Giving Tree — campaigns as branches, leaves only from confirmed donations, payments not open."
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
