'use client';

/**
 * Analytics — The Green-Bar (approved look 2026-12-22 09:07 ET).
 * Thin shell; rooms live once inside GreenBar. Old desk/platform/
 * events/advanced/funnels panels are unmounted, records preserved,
 * named in the Green-Bar footer and dossier. Main's newer
 * MissingCause bench (rnd.missing_cause) is preserved below the
 * sheet, not dropped by the redesign.
 */
import { LensShell } from '@/components/lens/LensShell';
import { SkipLink } from '@/components/common/SkipLink';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { useLensNav } from '@/hooks/useLensNav';
import { GreenBar } from '@/components/analytics/GreenBar';
import { MissingCause } from '@/components/missing-cause/MissingCause';

export default function AnalyticsPage() {
  useLensNav('analytics');
  return (
    <LensShell lensId="analytics" asMain={false}>
      <SkipLink targetId="analytics-skip">Skip to analytics content</SkipLink>
      <NorthStarFrame
        lensId="analytics"
        crumb="Analytics"
        subtitle="The Green-Bar — procedures on your tables, seed and hash on every sheet, reproduced or diffed"
      >
        <div id="analytics-skip" tabIndex={-1} className="outline-none">
          <GreenBar />
        </div>
        <details className="mx-auto mt-6 max-w-6xl px-4 pb-10">
          <summary className="min-h-[48px] cursor-pointer py-3 text-[15px] font-medium">
            What&rsquo;s missing? — find what a table leaves out
          </summary>
          <MissingCause />
        </details>
      </NorthStarFrame>
    </LensShell>
  );
}
