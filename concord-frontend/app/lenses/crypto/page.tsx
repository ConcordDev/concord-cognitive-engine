'use client';

import { LensShell } from '@/components/lens/LensShell';
import CoinCabinet from '@/components/crypto/CoinCabinet';
import { useLensNav } from '@/hooks/useLensNav';

/**
 * Crypto — The Coin Cabinet (approved look 2026-12-22 18:24 ET, Tier 2).
 * Money is off and trading is not open: record of holdings only, no
 * buy/sell/swap/send/bridge/stake, no yield/prediction/advice. A holding
 * card appears only from a recorded or synced balance — a typed price
 * moves nothing. Wallets are watch-only; keys are never shown here.
 * Legacy trading panels (CryptoWalletWorkspace, SwapPanel, trade panels)
 * remain in the tree unmounted — do not rewire while money is off.
 */
export default function CryptoLensPage() {
  useLensNav('crypto');
  return (
    <LensShell lensId="crypto" asMain={false} disableAgentFab={true}>
      <CoinCabinet />
    </LensShell>
  );
}
