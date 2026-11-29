'use client';

/**
 * /lenses/insurance/redesign — the lens-kit rebuild of insurance, side by side with the live page.
 *
 * The live /lenses/insurance is untouched. This mount exists so the rebuild can be driven
 * and checked (specs/insurance/) before the owner approves its identity and it replaces
 * the live page. A thin mount: the lens owns everything below the shared bars.
 */

import { LensShell } from '@/components/lens/LensShell';
import { useLensNav } from '@/hooks/useLensNav';
import { InsuranceApp } from '@/components/insurance/insurance/InsuranceApp';

export default function InsuranceRedesignPage() {
  useLensNav('insurance');
  return (
    <LensShell lensId="insurance" asMain={false} className="h-full">
      <InsuranceApp />
    </LensShell>
  );
}
