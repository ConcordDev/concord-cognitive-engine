
// AU-03 accessibility + presentation pass. Audit tool over the
// REAL existing systems: AU-P12 subtitles/text-scale, AU-P13
// colorblind palettes (WCAG contrast computed, failing role
// pairs NAMED), AU-P14 reduced-motion source audit. Violations
// are reported, never smoothed into a pass. In-scope fixes are
// the existing normalization/gate helpers surfaced through
// normalizeAccessibilitySettings (clamp text scale, reduced-
// motion gate) — other files' violations go to their owners.
// Presentation checklist items are editor-labelled
// (proof-blocked-editor/runner), not claimed checked here.
// Behind cf.ui.accessibilityAudit (default OFF).
import { SUBTITLE_TUNING, normalizeTextScaleSettings,
  buildSubtitleQueue } from "./concordia-subtitles-text-scale.js";
import { PALETTES, contrastRatio, applyPalette }
  from "./concordia-colorblind-palettes.js";
import { auditReducedMotion, normalizeReducedMotionSettings,
  reducedMotionGate } from "./concordia-reduced-motion-audit.js";
export const CONTRAST_MIN = 4.5; // WCAG AA normal text
export function auditPalettes({ background = "#101418",
    minRatio = CONTRAST_MIN } = {}) {
  const modes = [];
  for (const mode of Object.keys(PALETTES).sort()) {
    const roles = Object.entries(PALETTES[mode]).map(
      ([role, hex]) => ({ role, hex,
        ratio: contrastRatio(hex, background),
        passes: contrastRatio(hex, background) >= minRatio }));
    modes.push({ mode, background, roles,
      violations: roles.filter((r) => !r.passes)
        .map((r) => ({ mode, role: r.role, hex: r.hex,
          ratio: r.ratio, minRatio,
          reason: "contrast-below-wcag-aa-normal-text" })) });
  }
  const violations = modes.flatMap((m) => m.violations);
  return { modes, violations, minRatio, background,
    counts: { modes: modes.length,
      rolePairs: modes.reduce((n, m) => n + m.roles.length, 0),
      violations: violations.length },
    clean: violations.length === 0 };
}
export function auditSubtitles({ lines = [] } = {}) {
  const queue = buildSubtitleQueue(lines);
  const violations = [];
  if (!(SUBTITLE_TUNING.textScaleMax > SUBTITLE_TUNING.textScaleMin))
    {violations.push({ reason: "text-scale-range-invalid" });}
  if (queue.skipped.length)
    {violations.push({ reason: "empty-subtitle-lines-skipped",
      count: queue.skipped.length });}
  const noSpeaker = queue.queue.filter((q) => !q.speaker).length;
  return { tuning: SUBTITLE_TUNING, queueCounts:
      { lines: queue.queue.length, skipped: queue.skipped.length,
        noSpeaker },
    violations,
    notes: ["reading speed + scale bounds tuning-pending proposals (AU-P12)",
      noSpeaker ? "speaker null where source data has none; not invented" : null]
      .filter(Boolean) };
}
export function normalizeAccessibilitySettings(stored = {}) {
  const text = normalizeTextScaleSettings(stored);
  const motion = normalizeReducedMotionSettings(stored);
  return { ...text, ...motion,
    paletteMode: Object.hasOwn(PALETTES, stored?.paletteMode)
      ? stored.paletteMode : "default",
    paletteNote: Object.hasOwn(PALETTES, stored?.paletteMode)
      ? null : "unknown/absent palette mode falls back to default, named",
    subtitlesEnabled: stored?.subtitlesEnabled !== false };
}
export function accessibilityAudit({ sources = [], lines = [],
    background = "#101418" } = {}) {
  const palettes = auditPalettes({ background });
  const subtitles = auditSubtitles({ lines });
  const motion = auditReducedMotion(sources);
  const violations = [
    ...palettes.violations.map((v) => ({ system: "AU-P13 palettes", ...v })),
    ...subtitles.violations.map((v) => ({ system: "AU-P12 subtitles", ...v })),
    ...motion.violations.map((v) => ({ system: "AU-P14 reduced-motion", ...v }))];
  return { palettes, subtitles, motion, violations,
    counts: { violations: violations.length,
      paletteRolePairs: palettes.counts.rolePairs,
      motionScanned: motion.counts.scanned,
      motionCompliant: motion.counts.compliant },
    clean: violations.length === 0,
    cleanNote: violations.length === 0
      ? "no violations in audited scope; presentation still editor-labelled below"
      : "violations named above; not smoothed into a pass",
    presentationChecklist: [
      { item: "subtitle rendering legible in-client at max text scale",
        proof: "proof-blocked-editor" },
      { item: "palette modes applied to live HUD roles (SY-C24)",
        proof: "proof-blocked-editor" },
      { item: "reduced-motion visual check (shake/trails/hitstop off)",
        proof: "proof-blocked-runner" },
      { item: "settings screen exposes subtitles/palette/motion/text-scale",
        proof: "proof-blocked-editor" },
      { item: "presentation pass judgement (AU-03 M8)",
        proof: "proof-blocked-editor (Ramaj seat)" }],
    inScopeFixes: ["normalizeAccessibilitySettings clamps/fallbacks named",
      "reducedMotionGate static-value path (AU-P14)"],
    applyPaletteAvailable: typeof applyPalette === "function",
    reducedMotionGateAvailable: typeof reducedMotionGate === "function" };
}
