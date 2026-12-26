
// SY-C18 Court refusal (server-enforced safe-zone combat refusal).
// Canon in tree: concordia-kingdom-snapshot.js — "No live steel in
// the Court. Blades die as flowers except in the Arena." The field
// substrate (concordia-world-field.js fieldAt/localRules) already
// computes flowerLaw / steelLive, but NOTHING enforced it in the
// hit path (combat-netcode validateHit had no Court check) — that
// absence is what this ticket closes, opt-in like SY-C02: caller
// passes { court: { field } } or { court: { flowerLaw } } under
// cf.combat.courtRefusal (default OFF); absent arg = legacy exact.
// Arena geometry is not in tree: caller asserts inArena explicitly
// (labelled), it is never guessed from position here.
export function courtRefusal({ field = null, flowerLaw = null,
  inArena = false } = {}) {
  const law = flowerLaw !== null && flowerLaw !== undefined
    ? !!flowerLaw
    : field && field.ok ? !!field.flowerLaw : null;
  if (law === null)
    {return { refused: false, reason: "court-state-unknown" };}
  if (!law) return { refused: false, reason: "steel-live" };
  if (inArena) return { refused: false, reason: "arena-exception" };
  return { refused: true, reason: "court-flower-law",
    law: "No live steel in the Court. Blades die as flowers except in the Arena." };
}
