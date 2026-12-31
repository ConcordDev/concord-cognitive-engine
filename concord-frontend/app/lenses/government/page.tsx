'use client';

/**
 * Government — The Town Clerk's Vault. A practice register: nothing is filed
 * with any agency. The Back Office room holds the individual desks (cases,
 * permits, 311, bills, budgets). The news feed sits under the vault.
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
