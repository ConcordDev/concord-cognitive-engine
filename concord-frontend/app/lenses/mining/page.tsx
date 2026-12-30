'use client';

/**
 * Mine — The Long Section (approved look 2026-12-22 08:56 ET).
 * Thin shell; rooms live once inside LongSection. Old geology /
 * plan / fleet / GIS / environmental / calcs workbenches are
 * unmounted, records preserved, named in the section footer and
 * dossier. MSHA lookup stays mounted in Safety/Permits.
 */
import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { useLensNav } from '@/hooks/useLensNav';
import { LongSection } from '@/components/mining/LongSection';

export default function MiningLensPage() {
  useLensNav('mining');
  return (
    <LensShell lensId="mining" asMain={false}>
      <NorthStarFrame
        lensId="mining"
        crumb="Mine"
        subtitle="Drill traces from saved intervals — estimate hatched, never drilled"
      >
        <LongSection />
      </NorthStarFrame>
    </LensShell>
  );
}
