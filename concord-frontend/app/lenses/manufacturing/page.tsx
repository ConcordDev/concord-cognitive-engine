'use client';

/**
 * /lenses/manufacturing — Manufacturing, one place in the Operations app.
 *
 * Manufacturing, Supply Chain and Logistics are one app, The Departure Board
 * (components/operations/OperationsApp): four places (Make, Stock, Buy, Ship)
 * under the platform's shared left bar and top bar only. This route opens it
 * on "make"; the other two lens routes open the same app on their own place.
 * Every view reads and writes through registered macros and shares one stock,
 * one purchase-order and one shipments store.
 */

import { LensShell } from '@/components/lens/LensShell';
import { useLensNav } from '@/hooks/useLensNav';
import { OperationsApp } from '@/components/operations/OperationsApp';

export default function ManufacturingLensPage() {
  useLensNav('manufacturing');
  return (
    <LensShell lensId="manufacturing" asMain={false} className="h-full">
      <OperationsApp home="make" />
    </LensShell>
  );
}
