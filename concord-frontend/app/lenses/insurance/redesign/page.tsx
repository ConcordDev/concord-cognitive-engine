'use client';

/** /lenses/insurance/redesign — same Policy Folder as the live lens. */
import { LensShell } from '@/components/lens/LensShell';
import PolicyFolder from '@/components/insurance/PolicyFolder';
import { useLensNav } from '@/hooks/useLensNav';

export default function InsuranceRedesignPage() {
  useLensNav('insurance');
  return (
    <LensShell lensId="insurance" asMain={false} disableAgentFab={true}>
      <PolicyFolder />
    </LensShell>
  );
}
