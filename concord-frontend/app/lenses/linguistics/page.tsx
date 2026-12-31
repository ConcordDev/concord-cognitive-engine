'use client';

/**
 * Language — The Phrasebook (approved look 2026-12-22).
 * Thin route shell. LensShell supplies the lens plumbing (active-lens
 * registration, the main landmark, reduced-motion and contrast
 * attributes) and draws nothing; the Phrasebook draws everything.
 * The previous linguistics notebook/analysis/lookup/learning/workbench
 * panels remain in components/linguistics unmounted (do not rewire
 * sentiment/morphology or gamification surfaces here); existing vocab
 * and decks read through the phrase-* macros in server/domains/
 * linguistics.js. Translation stays its own app; machine output enters
 * here only as a pencil segment the user confirms.
 */
import { LensShell } from '@/components/lens/LensShell';
import { useLensNav } from '@/hooks/useLensNav';
import Phrasebook from '@/components/linguistics/Phrasebook';

export default function LinguisticsLensPage() {
  useLensNav('linguistics');
  return (
    <LensShell lensId="linguistics" asMain={false}>
      <Phrasebook />
    </LensShell>
  );
}
