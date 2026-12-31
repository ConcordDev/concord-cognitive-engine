'use client';

import { LensShell } from '@/components/lens/LensShell';
import EstateBox from '@/components/inheritance/EstateBox';
import { useLensNav } from '@/hooks/useLensNav';

/**
 * Inheritance — The Estate Box (approved look 2026-12-22, Tier 2).
 * Record only: no values, prices, payment, transfer or advice; your
 * own record, not legal advice and not a will. Earlier beneficiary,
 * will, asset, executor, notice and intestacy records are kept inside
 * the box rooms. The earlier tools are in the Records room
 * (InheritanceTools.tsx). Paid heir slots and locks stay out while
 * money is off.
 */
export default function InheritancePage() {
  useLensNav('inheritance');
  return (
    <LensShell lensId="inheritance" asMain={false} disableAgentFab={true}>
      <EstateBox />
    </LensShell>
  );
}
