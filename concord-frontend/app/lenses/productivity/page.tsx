'use client';

import { LensShell } from '@/components/lens/LensShell';
import TicklerFile from '@/components/productivity/TicklerFile';
import { useLensNav } from '@/hooks/useLensNav';

/**
 * Productivity — The Tickler File (approved look 2026-12-22, Tier 1).
 * 31 day folders, today's folder pulled forward, slips refiled by
 * server civil-date recurrence. Quick-add previews before filing;
 * habits are dots with no streak; focus logs actual elapsed time;
 * goals count recorded milestones/linked slips only. The earlier tools
 * are in the Planner room (ProductivityTools.tsx).
 */
export default function ProductivityLensPage() {
  useLensNav('productivity');
  return (
    <LensShell lensId="productivity" asMain={false} disableAgentFab={true}>
      <TicklerFile />
    </LensShell>
  );
}
