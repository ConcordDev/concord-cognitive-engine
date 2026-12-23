'use client';

import { LensShell } from '@/components/lens/LensShell';
import PolicyFolder from '@/components/insurance/PolicyFolder';
import { useLensNav } from '@/hooks/useLensNav';

/**
 * Insurance — The Policy Folder (approved look 2026-12-22, Tier 2).
 * Money and advice are off: recorded policies/documents/claims/renewals
 * only. No selling, quotes, pricing, coverage determination, claim
 * filing, or payout prediction. The old quote-shopping, coverage-score,
 * agency-workbench and mutual-aid-pact panels remain in the tree
 * unmounted; death pacts belong to the Death Insurance lens, and the
 * quote/advice surfaces must not be re-wired while money is off.
 */
export default function InsuranceLensPage() {
  useLensNav('insurance');
  return (
    <LensShell lensId="insurance" asMain={false} disableAgentFab={true}>
      <PolicyFolder />
    </LensShell>
  );
}
