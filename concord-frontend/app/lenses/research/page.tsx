'use client';

import { Suspense } from 'react';
import { LensShell } from '@/components/lens/LensShell';
import { LensLoading } from '@/components/lens-kit';
import { marginSkin } from '@/components/lens/skins/margin';
import { ResearchDesk } from '@/components/research/desk/ResearchDesk';
import { useLensIdentity } from '@/hooks/useLensIdentity';
import { useLensNav } from '@/hooks/useLensNav';
import '@/components/research/desk/desk.css';

export default function ResearchLensPage() {
  useLensNav('research');
  useLensIdentity('research');
  return (
    <LensShell lensId="research" asMain={false} disableAgentFab>
      <div className={marginSkin}><div data-lens-theme="research" className="rs"><Suspense fallback={<LensLoading />}><ResearchDesk /></Suspense></div></div>
    </LensShell>
  );
}
