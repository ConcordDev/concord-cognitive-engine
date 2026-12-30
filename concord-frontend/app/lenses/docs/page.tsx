'use client';

/**
 * Docs — The Herbarium (approved look 2026-12-22).
 * Thin route shell only. Previous workspace/guide/analysis/API-hub/
 * tooling panels remain in components/docs unmounted for this
 * redesign (do not rewire presence/analysis/gallery surfaces here);
 * existing pages, blocks, databases, versions, comments and shares
 * read through the herb-* macros in server/domains/docs.js.
 */
import Herbarium from '@/components/docs/Herbarium';

export default function DocsLensPage() {
  return <Herbarium />;
}
