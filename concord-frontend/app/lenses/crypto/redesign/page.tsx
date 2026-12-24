'use client';

/** /lenses/crypto/redesign — same Coin Cabinet as the live page (approved look shipped). */
import { LensShell } from '@/components/lens/LensShell';
import CoinCabinet from '@/components/crypto/CoinCabinet';
import { useLensNav } from '@/hooks/useLensNav';

export default function CryptoRedesignPage() {
  useLensNav('crypto');
  return (
    <LensShell lensId="crypto" asMain={false} disableAgentFab={true}>
      <CoinCabinet />
    </LensShell>
  );
}
