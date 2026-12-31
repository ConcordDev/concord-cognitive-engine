'use client';

/**
 * App Maker — Lively Studio (v2 approved look 2026-12-22 17:47 ET).
 * Thin shell: rooms live once inside LivelyStudio. The earlier tools
 * are in the Toolbox room (AppMakerTools.tsx).
 */
import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { useLensNav } from '@/hooks/useLensNav';
import { LivelyStudio } from '@/components/app-maker/LivelyStudio';

export default function AppMakerLens() {
  useLensNav('app-maker');
  return (
    <LensShell lensId="app-maker" asMain={false}>
      <NorthStarFrame
        lensId="app-maker"
        crumb="App Maker"
        subtitle="Snap parts together, save the page, publish a snapshot"
      >
        <LivelyStudio />
      </NorthStarFrame>
    </LensShell>
  );
}
