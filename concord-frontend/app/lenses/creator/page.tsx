'use client';

/**
 * Creator — Creator Studio.
 * Thin route shell. LensShell supplies the lens plumbing (active-lens
 * registration, the main landmark, reduced-motion and contrast
 * attributes) and draws nothing; CreatorStudio draws everything.
 * CreatorProvider stays around the studio so the Listings and Royalties
 * rooms render the existing marketplace ListingsPanel and the royalty
 * CascadeTreePanel exactly as before. Sales, tiers, supporters and
 * payouts are recorded through the existing creator macros. The lens
 * agent button stays so the creator can ask for help from any room.
 */
import { useState } from 'react';
import LensAgentFab from '@/components/lens/LensAgentFab';
import { LensShell } from '@/components/lens/LensShell';
import { useLensNav } from '@/hooks/useLensNav';
import { CreatorProvider } from '@/components/creator/CreatorProvider';
import CreatorStudio from '@/components/creator/CreatorStudio';
import LensAgentFab from '@/components/lens/LensAgentFab';
import type { CreatorView } from '@/components/creator/types';

export default function CreatorLensPage() {
  useLensNav('creator');
  const [view, setView] = useState<CreatorView>('home');
  return (
    <LensShell lensId="creator" asMain={false} disableAgentFab>
      <CreatorProvider view={view} setView={setView}>
        <CreatorStudio />
      </CreatorProvider>
      <LensAgentFab
        lensId="creator"
        lensPrompt="You're inside Concord's Creator Studio — creations, feedback, sales records, listings, royalties, profile, plan and audience. Prefer expert_mode for growth research, run_lens_action for listing/profile updates, create_dtu to save analysis."
      />
    </LensShell>
  );
}
