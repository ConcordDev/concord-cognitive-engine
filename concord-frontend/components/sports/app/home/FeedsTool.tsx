'use client';

import { DTUExportButton } from '@/components/lens/DTUExportButton';
import { LensFeedButton } from '@/components/lens/LensFeedButton';
import { LiveIndicator } from '@/components/lens/LiveIndicator';
import { RealtimeDataPanel } from '@/components/lens/RealtimeDataPanel';
import { SessionRail } from '@/components/lens/SessionRail';
import { LensFeedPanel } from '@/components/feeds/LensFeedPanel';
import { LiveScoreboard } from '@/components/sports/LiveScoreboard';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';

export function FeedsTool() {
  const { latestData, isLive, lastUpdated, insights } = useRealtimeLens('sports');
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <LiveIndicator isLive={isLive} lastUpdated={lastUpdated} compact />
        <DTUExportButton domain="sports" data={latestData || {}} compact />
      </div>
      <LiveScoreboard />
      <LensFeedPanel lensId="sports" />
      <RealtimeDataPanel domain="sports" data={latestData} isLive={isLive} lastUpdated={lastUpdated} insights={insights} compact />
      <LensFeedButton domain="sports" label="Live fixtures feed" />
      <SessionRail lensId="sports" hideWhenEmpty />
    </div>
  );
}
