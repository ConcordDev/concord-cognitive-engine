'use client';

/**
 * Trades — The Blueprint Table (approved look 2026-12-22).
 * Rooms: Jobs · Quote · Schedule · On Site · Invoice · Kits.
 * One quote→job→invoice chain on the domain store; kits are drawers
 * to each trade's calculators. Money off — invoices are records.
 */
import { LensShell } from '@/components/lens/LensShell';
import { useLensNav } from '@/hooks/useLensNav';
import { useLensIdentity } from '@/hooks/useLensIdentity';
import BlueprintTable from '@/components/trades/BlueprintTable';

export default function TradesLensPage() {
  useLensNav('trades');
  useLensIdentity('trades');
  return (
    <LensShell lensId="trades" asMain={false}>
      <BlueprintTable />
    </LensShell>
  );
}
