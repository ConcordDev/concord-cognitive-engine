
// AN-F16 death animations (directional). Hit direction relative
// to facing selects the clip; only the front death exists in
// Mixamo 110 (Falling_Back_Death — struck from the front, falls
// back). Back/left/right deaths are null+named; Falling_To_Landing
// is a fall landing, NOT a death substitute. Death state is
// terminal regardless of clip availability, and an already-downed
// body never re-triggers a death animation. AN-F14 cross-lane.
// Behind cf.anim.combat (default OFF). JS mirror of
// DeathPresentation.cs.
import { directionForAngle } from "./directional-dodge.mjs";
export function deathPlan({ dead = false, hitAngleDeg = 0,
  stance = "Neutral", flagOn = false } = {}) {
  if (!flagOn) return null;
  if (!dead) return { clip: null, gap: null, terminal: false, reason: "not-dead" };
  if (stance === "Downed")
    return { clip: null, gap: null, terminal: true, reason: "already-downed" };
  const dir = directionForAngle(hitAngleDeg);
  if (!dir) return { clip: null, gap: "invalid-angle", terminal: true };
  if (dir === "forward")
    return { clip: "Falling_Back_Death", gap: null, terminal: true, direction: dir };
  return { clip: null, terminal: true, direction: dir,
    gap: `MISSING: no death-from-${dir} clip in Mixamo 110 (Falling_To_Landing is a fall, not a substitute)` };
}
