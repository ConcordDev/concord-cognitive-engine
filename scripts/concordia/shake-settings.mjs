
// AN-F22 shake respects settings. ConcordiaSettings already persists
// reducedMotion + cameraShake (0..1) but CombatFeel ignored both —
// every shake landed at full legacy amplitude. This resolver is the
// one place amplitude is scaled: flag off (cf.feel.shakeSettings,
// default) returns the legacy amplitude unchanged; flag on, reduced
// motion drops shake entirely (factor 0 — accessibility choice, the
// settings doc says "damp or drop"; shake is dropped, FOV punch is
// AN-F21's editor cross-lane call) and cameraShake scales linearly.
// JS mirror of ShakeSettings.cs; keep the two in step.
export const REDUCED_MOTION_SHAKE_FACTOR = 0;
export function scaleShake(baseAmplitude, settings = {}) {
  const base = Number.isFinite(baseAmplitude) ? Math.max(0, baseAmplitude) : 0;
  if (!settings.flagOn) return base; // legacy path, settings unread
  if (settings.reducedMotion) return base * REDUCED_MOTION_SHAKE_FACTOR;
  const raw = settings.cameraShake;
  const intensity = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 1;
  return base * intensity;
}
