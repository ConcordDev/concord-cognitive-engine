'use client';

/**
 * /lenses/crypto/redesign — the lens-kit rebuild of crypto, side by side with the live page.
 *
 * The live /lenses/crypto is untouched. This mount exists so the rebuild can be driven
 * and checked (specs/crypto/) before the owner approves its identity and it replaces
 * the live page. A thin mount: the lens owns everything below the shared bars.
 */

import { LensShell } from '@/components/lens/LensShell';
import { useLensNav } from '@/hooks/useLensNav';
import { CryptoApp } from '@/components/crypto/crypto/CryptoApp';

export default function CryptoRedesignPage() {
  useLensNav('crypto');
  return (
    <LensShell lensId="crypto" asMain={false} className="h-full">
      <CryptoApp />
    </LensShell>
  );
}
