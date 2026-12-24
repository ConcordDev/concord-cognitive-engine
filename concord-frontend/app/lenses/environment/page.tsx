'use client';

/**
 * Earth lens — The Flag Line (approved Ramaj 2026-12-22).
 * Map · Places · Field Log · Kits · Monitoring in one nav, one chosen
 * place shared across kits, pink tape tied only on server confirmation.
 * Screens live in components/environment/FlagLine.tsx.
 */

import FlagLine from '@/components/environment/FlagLine';
import { LensShell } from '@/components/lens/LensShell';
import { useLensIdentity } from '@/hooks/useLensIdentity';
import { useLensNav } from '@/hooks/useLensNav';

export default function EnvironmentLensPage() {
  useLensNav('environment');
  useLensIdentity('environment');
  return (
    <LensShell lensId="environment" asMain={false}>
      <FlagLine />
    </LensShell>
  );
}
