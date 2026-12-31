'use client';

/**
 * Government — The Town Clerk's Vault (approved concept, 2026-12-22). Thin shell: practice register, nothing filed with any
 * agency. Old civic-ops panels unmounted, records preserved. Card payments for permit fees and fines run through the
 * existing PaymentsPanel inside the vault. The DepthBadge is this page's tier statement; the government news feed stays a
 * LiveFeed under the vault.
 */
import type React from 'react';
import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { DepthBadge } from '@/components/lens/DepthBadge';
import LiveFeed from '@/components/lens/LiveFeed';
import { useLensNav } from '@/hooks/useLensNav';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import { TownClerkVault } from '@/components/government/TownClerkVault';

export default function GovernmentPage() {
  useLensNav('government');
  const { latestData: realtimeData, isLive, lastUpdated } = useRealtimeLens('government');
  return (
    <LensShell lensId="government" asMain={false}>
      <NorthStarFrame
        lensId="government"
        crumb="Government"
        subtitle="The Town Clerk's Vault — practice register, nothing filed with any agency"
        actions={<DepthBadge lensId="government" size="sm" />}
      >
        <TownClerkVault />
        <div className="mt-4">
          <LiveFeed
            articles={(realtimeData as { articles?: Array<Record<string, unknown>> } | null)?.articles as React.ComponentProps<typeof LiveFeed>['articles']}
            domain="government"
            isLive={isLive}
            lastUpdated={lastUpdated}
            limit={8}
          />
        </div>
      </NorthStarFrame>
    </LensShell>
  );
}
