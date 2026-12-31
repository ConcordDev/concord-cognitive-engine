'use client';

/**
 * Docs — The Herbarium (approved look 2026-12-22). Thin route shell
 * only. Existing pages, blocks, databases, versions, comments and
 * shares read through the herb-* macros in server/domains/docs.js. The
 * earlier tools are in the Library room (DocsTools.tsx).
 */
import Herbarium from '@/components/docs/Herbarium';

export default function DocsLensPage() {
  return <Herbarium />;
}
