
// AN-F13 guard + parry pose. PRESENTATION ONLY: outcome/stance are
// inputs decided by HitResolver/ActorState (Core) — per the Core
// directive, animation never claims a parry resolution did not
// grant. Guard idle/impact clips are real manifest clips; parry
// and guard-break clips do not exist in Mixamo 110 (null+named,
// Block is not a parry substitute). Parry window is a
// tuning-pending proposal (no parry timing constant in tree).
// Cross-lane: AN-F08 upper-body layer, AN-03 clip route. Behind
// cf.anim.combat (default OFF). JS mirror of GuardParryPresentation.cs.
export const PARRY_WINDOW = { windowMs: 180, tuningPending: true };
const OUTCOMES = ["Hit", "Blocked", "GuardBroken", "Parried", "Dodged", "OutOfRange"];
export function guardParryPlan({ stance = "Neutral", outcome = null,
  shield = false, counterOpening = false, flagOn = false } = {}) {
  if (!flagOn) return null;
  if (outcome != null && !OUTCOMES.includes(outcome))
    return { clip: null, gap: "unknown-outcome", counterOpening: false };
  switch (outcome) {
    case "Blocked":
      return { clip: shield ? "Sword_And_Shield_Impact" : "Block",
               gap: shield ? null : "note: generic Block; no unarmed guard-impact clip",
               counterOpening: false };
    case "Parried":
      return { clip: null,
               gap: "MISSING: no parry clip in Mixamo 110 (Block is not a substitute); route AN-03/AN-04 Q9",
               counterOpening: counterOpening === true };
    case "GuardBroken":
      return { clip: null,
               gap: "MISSING: no guard-break clip in Mixamo 110; stagger presentation is AN-F15",
               counterOpening: counterOpening === true };
    case "Hit": case "Dodged": case "OutOfRange":
      return { clip: null, gap: null, counterOpening: false,
               note: "owned by hit/dodge presentation, not guard" };
    default:
      if (stance === "Guarding")
        return { clip: shield ? "Sword_And_Shield_Block_Idle" : "Block",
                 gap: null, counterOpening: false };
      return { clip: null, gap: null, counterOpening: false };
  }
}
