'use client';

/**
 * Language — The Phrasebook (approved look 2026-12-22).
 * Thin route shell only. The previous linguistics notebook/analysis/
 * lookup/learning/workbench panels remain in components/linguistics
 * unmounted for this redesign (do not rewire sentiment/morphology or
 * gamification surfaces here); existing vocab and decks read through
 * the phrase-* macros in server/domains/linguistics.js. Translation
 * stays its own app; machine output enters here only as a pencil
 * segment the user confirms.
 */
import Phrasebook from '@/components/linguistics/Phrasebook';

export default function LinguisticsLensPage() {
  return <Phrasebook />;
}
