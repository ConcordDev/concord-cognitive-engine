'use client';

/**
 * Whiteboard — The Glass Wall (approved look 2026-12-22).
 * Thin route shell. LensShell supplies the lens plumbing (active-lens
 * registration, the main landmark, reduced-motion and contrast
 * attributes) and draws nothing; the Glass Wall draws everything.
 * Previous WhiteboardStudio/workbench/collab panels remain in
 * components/whiteboard unmounted (do not rewire); existing boards,
 * shared boards, grants, votes and comments read through the glass-*
 * macros in server/domains/whiteboard.js.
 */
import { LensShell } from '@/components/lens/LensShell';
import { useLensNav } from '@/hooks/useLensNav';
import GlassWall from '@/components/whiteboard/GlassWall';

export default function WhiteboardLensPage() {
  useLensNav('whiteboard');
  return (
    <LensShell lensId="whiteboard" asMain={false} disableAgentFab={true}>
      <GlassWall />
    </LensShell>
  );
}
