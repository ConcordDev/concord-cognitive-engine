
// SY-C11 hitstop + impact (pure derivation; client applies).
// Durations REUSE server/lib/combat/impact-feel.js SEVERITY_FEEL
// (flinch 55/0, rocked 150/45, knockdown 205/60 target/attacker ms,
// kill = at-least-knockdown) via impactFeel() — not re-invented.
// This layer adds settings respect, mirroring AN-F22 ShakeSettings:
// reducedMotion zeroes shake amplitude and scales hitstop down
// (scale factor is a tuningPending proposal — accessibility first,
// feel pass owns the number); cameraShake setting clamps 0..1.
// Behind cf.feel.hitstop (default OFF); flag off = legacy feel path.
import { impactFeel, maxSeverity } from "./combat/impact-feel.js";
export const HITSTOP_TUNING = Object.freeze({
  reducedMotionHitstopScale: 0.25, // proposal
  tuningPending: true,
});
export function deriveHitstop({ severity = "none", momentum = 0,
  killed = false, reducedMotion = false, cameraShake = 1,
  tuning = HITSTOP_TUNING } = {}) {
  const sev = killed ? maxSeverity(severity, "knockdown") : severity;
  const feel = impactFeel(sev, momentum);
  const shakeSetting = Number.isFinite(cameraShake)
    ? Math.min(1, Math.max(0, cameraShake)) : 1;
  const hitstopScale = reducedMotion ? tuning.reducedMotionHitstopScale : 1;
  return {
    severity: sev,
    targetHitstopMs: Math.round(feel.targetPauseMs * hitstopScale),
    attackerHitstopMs: Math.round(feel.attackerPauseMs * hitstopScale),
    knockback: feel.knockback, knockMs: feel.knockMs, wince: feel.wince,
    // AN-F22 rule: reduced motion drops shake entirely.
    shakeAmplitudeFactor: reducedMotion ? 0 : shakeSetting,
    reducedMotion: !!reducedMotion, tuningPending: true,
  };
}
