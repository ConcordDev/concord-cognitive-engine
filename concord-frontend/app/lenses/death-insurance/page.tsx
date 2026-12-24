'use client';

/**
 * /lenses/death-insurance — The Sealed Envelope (approved 2026-12-22).
 * Calm personal planning record: beneficiaries in aggregate, documents
 * gathered/missing, wishes encrypted at rest, designated confirmer,
 * gentle review. Money off — no sales/pricing/premiums/quotes/amounts/
 * advice. The legacy Concordia sparks pact panels (PactWriter/PactCard/
 * PayoutHistory/…) are unmounted while money is off; their macros stay
 * registered for their own tests. Do not rewire payout/premium surfaces
 * here until Ramaj opens money.
 */

import { LensShell } from '@/components/lens/LensShell';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { SealedEnvelope } from '@/components/death-insurance/SealedEnvelope';

export default function DeathInsurancePage() {
  return (
    <LensShell lensId="death-insurance" asMain={false}>
      <DepthBadge lensId="death-insurance" size="sm" className="ml-2" />
      <SealedEnvelope />
    </LensShell>
  );
}
