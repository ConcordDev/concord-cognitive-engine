'use client';

import { LensShell } from '@/components/lens/LensShell';
import AgentWindow from '@/components/realestate/AgentWindow';
import { useLensNav } from '@/hooks/useLensNav';

/**
 * Real Estate — The Estate Agent Window (approved look 2026-12-22, Tier 2).
 * Money is off: transactions are not open, no prices are shown, offers are
 * recorded drafts only, and a viewing books only on Calendar confirmation.
 * The old search/comps/desk/world panels remain in the tree unmounted;
 * their valuation, price and in-world trading surfaces must not be
 * re-wired while money is off.
 */
export default function RealEstateLensPage() {
  useLensNav('realestate');
  return (
    <LensShell lensId="realestate" asMain={false} disableAgentFab={true}>
      <AgentWindow />
    </LensShell>
  );
}
