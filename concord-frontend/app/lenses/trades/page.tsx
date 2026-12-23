'use client';

import BlueprintTable from '@/components/trades/BlueprintTable';
import { LensShell } from '@/components/lens/LensShell';
import { useLensIdentity } from '@/hooks/useLensIdentity';
import { useLensNav } from '@/hooks/useLensNav';

/** Trades: quote it, book it, do it, bill it. The screens are in components/trades. */
export default function TradesLensPage() {
  useLensNav('trades');
  useLensIdentity('trades');
  return (
    <LensShell lensId="trades" asMain={false}>
      <BlueprintTable />
    </LensShell>
  );
}
