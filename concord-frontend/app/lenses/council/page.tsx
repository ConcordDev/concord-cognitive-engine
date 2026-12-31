'use client';

/**
 * Council — The Meeting Hall v2 (approved look 2026-12-22 09:03 ET).
 * Thin shell; rooms live once inside MeetingHall. The earlier tools
 * are in the Meetings room (CouncilTools.tsx).
 */
import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { useLensNav } from '@/hooks/useLensNav';
import { MeetingHall } from '@/components/council/MeetingHall';

export default function CouncilLensPage() {
  useLensNav('council');
  return (
    <LensShell lensId="council" asMain={false}>
      <NorthStarFrame
        lensId="council"
        crumb="Council"
        subtitle="The meeting hall — secret ballots, quorum in aggregates, stacks revealed on close"
      >
        <MeetingHall />
      </NorthStarFrame>
    </LensShell>
  );
}
