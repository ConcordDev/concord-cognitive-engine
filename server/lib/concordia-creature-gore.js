
// MA-07 creature gore by family. Family comes from real taxonomy
// clade / CP-09 undead classification. Rules are proposals
// labelled as such (no family-gore tuning in tree): undead,
// construct, amorphous and sprite families present no blood;
// other families follow the account gore level. Every path routes
// through MA-01 effectiveMatureSettings (default gore "off"
// pending Ramaj Q11) and the MA-10 Court/Hub guard — Court/Hub
// suppresses regardless of eligibility, settings, or flags.
// MA-02 editor presentation proof-blocked-editor. Behind
// cf.mature.creatureGore (default OFF).
import { effectiveMatureSettings } from "./concordia-mature.js";
import { guardPresentation, goreSuppressedInZone }
  from "./concordia-court-hub-gore-guard.js";
export const NO_BLOOD_FAMILIES = Object.freeze(
  ["undead", "construct", "amorphous", "sprite", "drift-kin"]);
export function creatureGoreDecision({ family = null, account = null,
  stored = null, flagOn = false, zone = null } = {}) {
  const eff = effectiveMatureSettings({ account, stored, flagOn });
  let decision;
  if (!family)
    {decision = { presentation: "fade", gore: "off",
      reason: "unknown-family-safest" };}
  else if (!eff.applied || eff.gore === "off")
    {decision = { presentation: "fade", gore: "off",
      reason: eff.applied ? "gore-setting-off-q11-default" : eff.reason,
      q11Pending: true };}
  else if (NO_BLOOD_FAMILIES.includes(String(family).toLowerCase()))
    {decision = { presentation: "dissolve", gore: "off",
      reason: "no-blood-family-proposal", family,
      tuningPending: true };}
  else
    {decision = { presentation: eff.gore === "full"
        ? "creature-wound-detail" : "bandage-marker",
      gore: eff.gore, reason: "eligible-family-gore-proposal",
      family, tuningPending: true };}
  const guarded = guardPresentation(decision, zone);
  return { ...guarded, zoneSuppressed: goreSuppressedInZone(zone),
    editorPresentation: "proof-blocked-editor (MA-02)" };
}
