
// AN-F15 stagger + knockdown + get-up presentation. Tier comes
// from ActorState's poise model (None/Flinch/Rocked/Knockdown) —
// presentation reads it, never re-decides. Directional rocked
// clips exist for front/right only in Mixamo 110; left/back are
// null+named. Knockdown clip is a liver-shot specific; a generic
// knockdown is a named gap in the note. AN-F14 (reaction system)
// cross-lane. Behind cf.anim.combat (default OFF).
// JS mirror of StaggerPresentation.cs.
import { directionForAngle } from "./directional-dodge.mjs";
const TIERS = ["None", "Flinch", "Rocked", "Knockdown"];
export function staggerPlan({ tier = "None", hitAngleDeg = 0,
  stance = "Neutral", gettingUp = false, flagOn = false } = {}) {
  if (!flagOn) return null;
  if (!TIERS.includes(tier)) return { clip: null, gap: "unknown-tier" };
  if (gettingUp)
    return { clip: stance === "Downed" ? "Getting_Up_From_Prone" : "Getting_Up",
             gap: null };
  switch (tier) {
    case "Flinch": return { clip: "Hit_Reaction", gap: null };
    case "Rocked": {
      const dir = directionForAngle(hitAngleDeg);
      if (dir === "forward") return { clip: "Standing_React_Large_From_Front", gap: null };
      if (dir === "right") return { clip: "Standing_React_Small_From_Right", gap: null };
      return { clip: null,
        gap: `MISSING: no rocked-from-${dir} clip in Mixamo 110 (front/right only)` };
    }
    case "Knockdown":
      return { clip: "Livershot_Knockdown", gap: null,
        note: "liver-shot specific clip; generic knockdown is a named gap" };
    default:
      return stance === "Downed"
        ? { clip: "Prone_Idle", gap: null }
        : { clip: null, gap: null };
  }
}
