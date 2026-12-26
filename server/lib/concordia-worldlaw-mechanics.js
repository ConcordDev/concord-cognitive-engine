
// SY-08 WorldLaw mechanics per land. Derivation from canon data
// only: per-land meta.json fields (world_name, magic_level,
// tech_level, theme) + lore.json presence, judged through the
// real law.js catalog (DEFAULT_LAWS, assessCrime, lawsFor
// per-world override). No lore is invented or paraphrased: lore
// contributes presence only. A land with no laws.json override
// uses the default catalog and says so. Mechanics are flag-gated
// default OFF: flag off returns the derived rules as inactive
// data with enforcement off. Q12a (Ramaj WorldLaw lore/mechanics
// review) is the labelled decision gate.
// Behind cf.world.worldLawMechanics (default OFF).
import { DEFAULT_LAWS, assessCrime, lawsFor } from "./law.js";
export const WORLDLAW_Q12A_GATE = Object.freeze({ decided: false,
  gate: "Q12a Ramaj: WorldLaw lore/mechanics review",
  effect: "mechanics flag-gated default off until review" });
export function worldLawForLand({ meta = null, lorePresent = false,
    worldLaws = null, flagOn = false } = {}) {
  if (!meta?.world_id)
    {return { ok: false, reason: "canon-meta-required-no-land-invented" };}
  const laws = lawsFor(worldLaws);
  return { ok: true, landId: meta.world_id,
    worldName: meta.world_name ?? null,
    canon: { magicLevel: meta.magic_level ?? null,
      techLevel: meta.tech_level ?? null, theme: meta.theme ?? null,
      lorePresent: lorePresent === true,
      loreNote: "lore presence only; no lore invented or paraphrased" },
    lawSource: worldLaws && Object.keys(worldLaws).length
      ? "per-land laws override supplied"
      : "law.js DEFAULT_LAWS (no per-land laws.json override in tree)",
    crimes: Object.entries(laws).map(([id, def]) => ({ id,
      severityTier: def.severityTier, appliesIn: def.appliesIn })),
    mechanics: { active: flagOn === true,
      enforcement: flagOn === true ? "assessCrime prevention/reaction"
        : "inactive-flag-off",
      gate: WORLDLAW_Q12A_GATE } };
}
export function worldLawAssess({ meta = null, worldLaws = null,
    crime = null, zoneLawfulness = "lawful", flagOn = false } = {}) {
  const land = worldLawForLand({ meta, worldLaws, flagOn });
  if (!land.ok) return land;
  const assessment = assessCrime(crime, zoneLawfulness, worldLaws);
  return { ok: true, landId: land.landId, crime, zoneLawfulness,
    assessment, enforced: flagOn === true && assessment.isCrime,
    note: flagOn === true ? null
      : "mechanics inactive (flag off/Q12a); assessment is data only" };
}
export { DEFAULT_LAWS };
