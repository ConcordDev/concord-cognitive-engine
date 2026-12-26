
// AN-F12 directional dodge roll. Direction from input angle
// relative to facing (0 = forward, + = right, 180 = back; sectors
// at 45/135). Clips: back Standing_Dodge_Backward and forward
// Dive_Roll / sprint Running_Slide are real manifest clips;
// left/right dodge clips do not exist in Mixamo 110 — null+named,
// strafe walks are NOT substituted. I-frame window + distance are
// tuning-pending proposals for the editor feel pass. Behind
// cf.anim.combat (default OFF). JS mirror of DirectionalDodge.cs.
export function directionForAngle(angleDeg) {
  if (!Number.isFinite(angleDeg)) return null;
  const a = ((angleDeg + 180) % 360 + 360) % 360 - 180; // (-180,180]
  const abs = Math.abs(a);
  if (abs <= 45) return "forward";
  if (abs > 135) return "back";
  return a > 0 ? "right" : "left";
}
const CLIPS = {
  back: { clip: "Standing_Dodge_Backward", gap: null },
  forward: { clip: "Dive_Roll", gap: null },
  left: { clip: null, gap: "MISSING: no left dodge clip in Mixamo 110 (Left_Strafe_Walk is not a dodge)" },
  right: { clip: null, gap: "MISSING: no right dodge clip in Mixamo 110 (Right_Strafe_Walk is not a dodge)" },
};
export function dodgePlan({ angleDeg, sprinting = false, flagOn = false } = {}) {
  if (!flagOn) return null;
  const direction = directionForAngle(angleDeg);
  if (!direction) return { direction: null, clip: null, gap: "invalid-angle" };
  const row = CLIPS[direction];
  return {
    direction,
    clip: direction === "forward" && sprinting ? "Running_Slide" : row.clip,
    gap: row.gap,
    // Proposals only — no dodge tuning exists in tree yet.
    iFrameStartFraction: 0.1, iFrameEndFraction: 0.6,
    distanceM: 2.2, tuningPending: true,
  };
}
