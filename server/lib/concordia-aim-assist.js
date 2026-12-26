
// SY-C13 soft aim assist (pure math; client applies, server can
// recompute the same bound). Correction pulls aim direction toward
// the target bearing by a fraction that falls off with angular
// offset (cosine falloff inside the assist cone, zero outside) and
// with distance. Settings respect: disabled or strength 0 = exactly
// zero correction; strength clamps 0..1. Cone/pull numbers have no
// source values in tree: tuningPending proposals. Behind
// cf.combat.aimAssist (default OFF); flag off = raw aim.
export const AIM_TUNING = Object.freeze({
  coneHalfAngleDeg: 12,   // proposal
  maxPullFraction: 0.35,  // proposal: max fraction of offset corrected
  fullStrengthRangeM: 15, // proposal
  zeroStrengthRangeM: 60, // proposal (matches SY-C01 maxRangeM)
  tuningPending: true,
});
export function aimCorrection({ offsetDeg, distanceM,
  settings = {}, tuning = AIM_TUNING } = {}) {
  const enabled = settings.enabled !== false;
  const strength = Number.isFinite(settings.strength)
    ? Math.min(1, Math.max(0, settings.strength)) : 1;
  if (!enabled || strength === 0)
    {return { correctionDeg: 0, reason: "disabled" };}
  if (!Number.isFinite(offsetDeg) || !Number.isFinite(distanceM))
    {return { correctionDeg: 0, reason: "invalid-input" };}
  const abs = Math.abs(offsetDeg);
  if (abs === 0 || abs >= tuning.coneHalfAngleDeg)
    {return { correctionDeg: 0, reason: abs === 0 ? "on-target" : "outside-cone" };}
  if (distanceM >= tuning.zeroStrengthRangeM)
    {return { correctionDeg: 0, reason: "out-of-range" };}
  const angleFalloff = Math.cos((abs / tuning.coneHalfAngleDeg) * Math.PI / 2);
  const rangeFalloff = distanceM <= tuning.fullStrengthRangeM ? 1
    : 1 - (distanceM - tuning.fullStrengthRangeM)
        / (tuning.zeroStrengthRangeM - tuning.fullStrengthRangeM);
  const pull = tuning.maxPullFraction * strength * angleFalloff * rangeFalloff;
  // Correction is toward the target: sign opposite the offset, and
  // never overshoots (pull fraction < 1 by construction).
  return { correctionDeg: -offsetDeg * pull, pullFraction: pull,
    angleFalloff, rangeFalloff, tuningPending: true };
}
