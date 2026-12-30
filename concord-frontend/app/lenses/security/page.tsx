'use client';

/**
 * Security — The Night Watch Desk (approved 2026-12-22).
 * Watch-log hero, parchment page on a blue-charcoal desk, amber
 * sole primary. Rooms: Dashboard · Incidents · Assets · Patrols ·
 * Surveillance · Access · Threats. Old SOC/Ops/Advisories/Scanner/
 * Vulns panels are unmounted, records preserved.
 */

import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import NightWatchDesk from '@/components/security/NightWatchDesk';
import { useLensNav } from '@/hooks/useLensNav';

export default function SecurityLensPage() {
  useLensNav('security');
  return (
    <LensShell lensId="security" asMain={false}>
      <NorthStarFrame
        lensId="security"
        crumb="Security"
        subtitle="The Night Watch Desk — calm watch log, confirmed entries only, severity in words, no alarm theatre."
      >
        <NightWatchDesk />
      </NorthStarFrame>
    </LensShell>
  );
}
