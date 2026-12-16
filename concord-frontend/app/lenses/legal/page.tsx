/* eslint-disable lensManifest/lens-page-uses-shell -- thin wrapper: <ChambersShell> mounts <LensShell lensId="legal"> one level down; this rule only scans this file. */
'use client';

/**
 * Chambers — the Legal lens, with Law folded in (route /lenses/legal).
 *
 * Lens rebuild, 2026-12-11 (B6). Identity approved by Ramaj first-hand
 * 2026-12-10 23:34 ET; dossier at ~/workspace/lens-redesign/chambers/.
 *
 * Six rooms: Matters, Time & Trust, Contracts, Research, Docket, and
 * Intake & Conflicts (Ramaj's ruling, 2026-12-11 ~00:14 ET). The body is
 * the ChambersShell; this page is a thin wrapper (playbook step 3).
 *
 * What changed from the old Legal page:
 *   - ShellPreview is gone — it was the only dead chrome (placeholder-only
 *     for legal, duplicate block, collapsed by default).
 *   - The five workbenches (Practice / Analyzer / Docket / Q&A / Case Law)
 *     are re-roomed: the practice app lives in Matters + Time & Trust +
 *     Intake & Conflicts, the Analyzer stays paste-and-analyze in
 *     Contracts, the docket + calendar live in Docket, Q&A + case law in
 *     Research.
 *   - The Court Wire (LiveFeed + RealtimeDataPanel) and the DTU feed
 *     (LensFeedPanel) are LIVE and stay, roomed in Research.
 *   - The old Law page (/lenses/law) redirects here (?room=contracts).
 */
import { ChambersShell } from '@/components/legal/chambers/ChambersShell';

export default function LegalLensPage() {
  return <ChambersShell />;
}
