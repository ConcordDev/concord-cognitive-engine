'use client';

/**
 * Whiteboard — The Glass Wall (approved look 2026-12-22). Thin route
 * shell. LensShell supplies the lens plumbing (active-lens
 * registration, the main landmark, reduced-motion and contrast
 * attributes) and draws nothing; the Glass Wall draws everything.
 * Existing boards, shared boards, grants, votes and comments read
 * through the glass-* macros in server/domains/whiteboard.js. The
 * earlier tools are in the Toolkit room (WhiteboardTools.tsx).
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
