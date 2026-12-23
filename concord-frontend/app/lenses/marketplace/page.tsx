'use client';

import { LensShell } from '@/components/lens/LensShell';
import MarketHall from '@/components/marketplace/MarketHall';
import { useLensNav } from '@/hooks/useLensNav';

/**
 * Marketplace — The Market Hall (approved look 2026-12-22).
 * Money is off: purchases are not open, listings and orders are
 * records, free listings stay free. The old DTU cart/checkout app
 * (MarketplaceApp + panels) is unmounted, not deleted; its money
 * paths must not be re-wired until Ramaj opens money.
 */
export default function MarketplaceLensPage() {
  useLensNav('marketplace');
  return (
    <LensShell lensId="marketplace" asMain={false} disableAgentFab={true}>
      <MarketHall />
    </LensShell>
  );
}
