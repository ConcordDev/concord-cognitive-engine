
// AU-P14 reduced-motion audit. Scans source texts for motion
// surfaces (shake / animated / trail / hitstop / camera motion)
// and requires a reducedMotion guard in the same source; every
// unguarded hit is a named violation, never smoothed into a pass.
// The pin runs this over the real server/lib/concordia-*.js tree:
// damage-numbers, hitstop, and weapon-trails carry guards today;
// anything else motion-shaped is reported as found. Fixes land
// only in in-scope code via reducedMotionGate; other files'
// violations are reported for their owners, not silently edited.
// Visual verification is proof-blocked-runner.
// Behind cf.audio.reducedMotionAudit (default OFF).
export const MOTION_KEYWORDS = Object.freeze([
  "shake", "animated", "trail", "hitstop", "cameraMotion",
  "screenShake", "bobbing", "sway"]);
const GUARD = /reducedMotion|reduced-motion|ReducedMotion/;
export function auditReducedMotion(sources = []) {
  const compliant = [], violations = [], noMotion = [];
  for (const { name, text } of sources) {
    // "handshake" is a greeting/emote name, not camera motion:
    // strip it so the shake keyword cannot false-positive.
    const src = String(text ?? "").replace(/handshake/gi, "");
    const hits = MOTION_KEYWORDS.filter((k) =>
      new RegExp(k, "i").test(src));
    if (hits.length === 0) { noMotion.push(name); continue; }
    if (GUARD.test(src)) compliant.push({ name, keywords: hits });
    else {violations.push({ name, keywords: hits,
      reason: "motion-surface-without-reduced-motion-guard" });}
  }
  return { compliant, violations, noMotion,
    counts: { scanned: sources.length, compliant: compliant.length,
      violations: violations.length, noMotion: noMotion.length },
    clean: violations.length === 0,
    visualProof: "proof-blocked-runner (visual reduced-motion check)" };
}
/** In-scope fix helper: pick the static value under reduced motion. */
export function reducedMotionGate(settings, animatedValue, staticValue) {
  return settings?.reducedMotion === true ? staticValue : animatedValue;
}
export function normalizeReducedMotionSettings(stored = {}) {
  return { reducedMotion: stored.reducedMotion === true,
    source: stored.reducedMotion === true || stored.reducedMotion === false
      ? "stored" : "default-off-named" };
}
