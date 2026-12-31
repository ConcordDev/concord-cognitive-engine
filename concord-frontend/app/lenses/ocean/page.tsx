'use client';

/**
 * Ocean — The Tide Staff (approved look 2026-12-22 11:08 ET).
 * Thin shell; rooms live once inside TideStaff. Old tide/wave/live/
 * logbook/map panels are unmounted, records preserved, named in
 * the staff footer and dossier.
 */
import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { useLensNav } from '@/hooks/useLensNav';
import { TideStaff } from '@/components/ocean/TideStaff';

export default function OceanLensPage() {
  useLensNav('ocean');
  return (
    <LensShell lensId="ocean" asMain={false}>
      <NorthStarFrame
        lensId="ocean"
        crumb="Ocean"
        subtitle="The tide staff rises to the observed waterline — prediction dashed, gap in plain words"
      >
        <TideStaff />
      </NorthStarFrame>
    </LensShell>
  );
}
