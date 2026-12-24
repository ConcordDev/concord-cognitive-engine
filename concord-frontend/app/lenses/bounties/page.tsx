'use client';

import { LensShell } from '@/components/lens/LensShell';
import CommissionBoard from '@/components/bounties/CommissionBoard';
import { useLensNav } from '@/hooks/useLensNav';

/**
 * Bounties — The Commission Board (approved look 2026-12-22 18:24 ET, Tier 2).
 * Money is off and rewards are not open: commissions, claims, milestones,
 * submissions, reviews and disputes are records only. No amounts, payout,
 * stake or escrow. Legacy reward/leaderboard/autofix-staking panels remain
 * in the tree unmounted — do not rewire while money is off.
 */
export default function BountiesLensPage() {
  useLensNav('bounties');
  return (
    <LensShell lensId="bounties" asMain={false} disableAgentFab={true}>
      <CommissionBoard />
    </LensShell>
  );
}
