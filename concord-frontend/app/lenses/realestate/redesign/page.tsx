'use client';

/** /lenses/realestate/redesign — same Estate Agent Window as the live page. */

import { LensShell } from '@/components/lens/LensShell';
import { useLensNav } from '@/hooks/useLensNav';
import AgentWindow from '@/components/realestate/AgentWindow';

export default function RealestateRedesignPage() {
  useLensNav('realestate');
  return (
    <LensShell lensId="realestate" asMain={false} disableAgentFab={true}>
      <AgentWindow />
    </LensShell>
  );
}
