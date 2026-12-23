'use client';

import { LensShell } from '@/components/lens/LensShell';
import CampaignBoard from '@/components/marketing/CampaignBoard';
import { useLensNav } from '@/hooks/useLensNav';

/**
 * Marketing — The Campaign Board (approved look 2026-12-22, Tier 2).
 * Money is off and dark patterns are refused: no ad spend, prices,
 * buy/boost or ROI-as-fact; budget is planned effort only. Nothing is
 * sent or published here. Audience is aggregate opted-in counts with
 * consent source+date. The old Hub/Execution Studio panels remain in
 * the tree unmounted; their email/social send, lead-scoring, SEO,
 * workflow and ROI surfaces must not be re-wired onto this board.
 */
export default function MarketingLensPage() {
  useLensNav('marketing');
  return (
    <LensShell lensId="marketing" asMain={false} disableAgentFab={true}>
      <CampaignBoard />
    </LensShell>
  );
}
