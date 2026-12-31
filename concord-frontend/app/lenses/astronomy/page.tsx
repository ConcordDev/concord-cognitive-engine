'use client';

/**
 * Sky — The Dome (approved look 2026-12-22 08:57 ET).
 * Thin shell; rooms live once inside Dome. Old sky-chart / log /
 * calculators / live / assistant panels are unmounted, records
 * preserved, named in the dome footer and dossier.
 */
import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { useLensNav } from '@/hooks/useLensNav';
import { Dome } from '@/components/astronomy/Dome';

export default function AstronomyLensPage() {
  useLensNav('astronomy');
  return (
    <LensShell lensId="astronomy" asMain={false}>
      <NorthStarFrame
        lensId="astronomy"
        crumb="Sky"
        subtitle="The dome dial turns to computed azimuth — slit shut below the horizon"
      >
        <Dome />
      </NorthStarFrame>
    </LensShell>
  );
}
