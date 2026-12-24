'use client';

import IceCore from '@/components/carbon/IceCore';
import { LensShell } from '@/components/lens/LensShell';
import { useLensIdentity } from '@/hooks/useLensIdentity';
import { useLensNav } from '@/hooks/useLensNav';

/**
 * Carbon — The Ice Core. GHG inventory as a glacier core: activities
 * freeze into year layers on server-confirmed save, gross totals only,
 * credits reported separately and never subtracted. The screens are
 * in components/carbon; the single store is the environment GHG
 * activities bucket.
 */
export default function CarbonLensPage() {
  useLensNav('carbon');
  useLensIdentity('carbon');
  return (
    <LensShell lensId="carbon" asMain={false}>
      <IceCore />
    </LensShell>
  );
}
