'use client';

/**
 * Creator — Creator Studio v2 (approved look 2026-12-22 17:41 ET).
 * Thin route shell only. Previous creator panels remain in
 * components/creator unmounted for this redesign (do-not-rewire);
 * creations/feedback/sales/profile/plan/audience/media-kit read
 * through the existing creator macros plus studio-* in
 * server/domains/creator.js.
 */
import CreatorStudio from '@/components/creator/CreatorStudio';

export default function CreatorLensPage() {
  return <CreatorStudio />;
}
