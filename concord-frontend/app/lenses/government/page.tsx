'use client';

/**
 * Government — The Town Clerk's Vault (approved concept, 2026-12-22). Thin shell: practice register, nothing filed with any
 * agency. Old civic-ops panels unmounted, records preserved.
 */
import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { useLensNav } from '@/hooks/useLensNav';
import { TownClerkVault } from '@/components/government/TownClerkVault';

export default function GovernmentPage() {
  useLensNav('government');
  return (
    <LensShell lensId="government" asMain={false}>
      <NorthStarFrame
        lensId="government"
        crumb="Government"
        subtitle="The Town Clerk's Vault — practice register, nothing filed with any agency"
      >
        <TownClerkVault />
      </NorthStarFrame>
    </LensShell>
  );
}
