'use client';

/**
 * Nonprofit — The Giving Tree (approved 2026-12-22).
 * Bright daylight cream/leaf-green/bark-brown, apricot sole
 * primary. Rooms: Campaigns · Donors · Giving page · Grants ·
 * Volunteers · Receipts. Payments are not open yet — a record of
 * giving, no money moves here. Old Overview/Workbench/Campaigns/
 * Analysis/Explorer panels are unmounted, records preserved.
 */

import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import GivingTree from '@/components/nonprofit/GivingTree';
import { useLensNav } from '@/hooks/useLensNav';

export default function NonprofitLensPage() {
  useLensNav('nonprofit');
  return (
    <LensShell lensId="nonprofit" asMain={false}>
      <NorthStarFrame
        lensId="nonprofit"
        crumb="Nonprofit"
        subtitle="The Giving Tree — campaigns as branches, leaves only from confirmed donations, payments not open."
      >
        <GivingTree />
      </NorthStarFrame>
    </LensShell>
  );
}
