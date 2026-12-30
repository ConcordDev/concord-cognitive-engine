'use client';

/**
 * Database — The Card Index (approved look 2026-12-22 17:54 ET).
 * Oak catalogue drawers, brass label holders, cream card paper,
 * ink-navy sole action. Rooms: Query · Tables · Schema map ·
 * Indexes · Monitoring · History. Connections by name only;
 * credentials never shown; slips filed only on confirmed runs.
 */

import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import CardIndex from '@/components/database/CardIndex';
import { useLensNav } from '@/hooks/useLensNav';

export default function DatabaseLensPage() {
  useLensNav('database');
  return (
    <LensShell lensId="database" asMain={false}>
      <NorthStarFrame
        lensId="database"
        crumb="Database"
        subtitle="The Card Index — catalogue drawers for your tables, query slips filed only on confirmed runs, credentials never shown."
      >
        <CardIndex />
      </NorthStarFrame>
    </LensShell>
  );
}
