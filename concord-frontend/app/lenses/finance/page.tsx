'use client';

import { LensShell } from '@/components/lens/LensShell';
import EnvelopeDesk from '@/components/finance/EnvelopeDesk';
import { useLensNav } from '@/hooks/useLensNav';

/**
 * Finance — The Envelope Desk (approved look 2026-12-22, Tier 2).
 * Money is off: no money moves, no buy/sell/trade, bills and goal
 * contributions are records, accounts are manual (no bank sync, no
 * credentials), estimates are labelled and are not financial advice.
 * The old terminal panels remain in the tree unmounted; their trading /
 * ticker surfaces must not be re-wired while money is off.
 */
export default function FinanceLensPage() {
  useLensNav('finance');
  return (
    <LensShell lensId="finance" asMain={false} disableAgentFab={true}>
      <EnvelopeDesk />
    </LensShell>
  );
}
