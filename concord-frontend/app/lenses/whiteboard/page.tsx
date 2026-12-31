'use client';

/**
 * Whiteboard — The Glass Wall (approved look 2026-12-22).
 * Thin route shell only. Previous WhiteboardStudio/workbench/collab
 * panels remain in components/whiteboard unmounted for this redesign
 * (do not rewire); existing boards, shared boards, grants, votes and
 * comments read through the glass-* macros in
 * server/domains/whiteboard.js.
 */
import GlassWall from '@/components/whiteboard/GlassWall';

export default function WhiteboardLensPage() {
  return <GlassWall />;
}
