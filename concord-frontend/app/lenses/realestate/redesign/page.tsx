'use client';

/**
 * /lenses/realestate/redesign — the lens-kit rebuild of realestate, side by side with the live page.
 *
 * The live /lenses/realestate is untouched. This mount exists so the rebuild can be driven
 * and checked (specs/realestate/) before the owner approves its identity and it replaces
 * the live page. A thin mount: the lens owns everything below the shared bars.
 */

import { LensShell } from '@/components/lens/LensShell';
import { useLensNav } from '@/hooks/useLensNav';
import { PropertyApp } from '@/components/realestate/property/PropertyApp';

export default function RealestateRedesignPage() {
  useLensNav('realestate');
  return (
    <LensShell lensId="realestate" asMain={false} className="h-full">
      <PropertyApp />
    </LensShell>
  );
}
