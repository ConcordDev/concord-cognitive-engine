
// SY-10 retire CombatDefenseEvaluator. Audit (pinned by test over
// Assets/**/*.cs): the class had ZERO code callers — only its own
// definition, a Hostile.cs comment, and docs (.Aura/bible) saying
// "disconnected, do not wire". The live defense grammar is
// Concordia.Core.HitResolver (ConcordiaPlayer.TakeHit / Hostile),
// ordered i-frames -> parry -> block -> hit. Per ticket rule the
// class is therefore DELETED (named deletion), not shimmed; flag-off
// legacy is unchanged because nothing called it. This module records
// the audit + the outcome mapping onto the unified resolver so no
// future code resurrects a second evaluator. Behind
// cf.combat.unifiedDefense (default OFF).
export const RETIRED = Object.freeze({
  symbol: "CombatDefenseEvaluator",
  file: "GameplayCore/Combat/CombatContracts.cs",
  codeCallers: 0,
  evidence: "grep Assets/**/*.cs: definition + comments only",
  unifiedResolver: "Concordia.Core.HitResolver",
  livePath: "ConcordiaPlayer.TakeHit -> Core.HitResolver.Resolve" });
export const OUTCOME_MAP = Object.freeze({
  // old CombatDefenseOutcome -> unified DefenseOutcome (HitResolver)
  Hit: "Hit", Blocked: "Blocked", PerfectGuarded: "Parried",
  Parried: "Parried", Dodged: "Dodged",
  // unified-only outcomes with no old equivalent:
  unifiedOnly: ["GuardBroken", "OutOfRange"] });
export function mapLegacyOutcome(outcome) {
  return Object.prototype.hasOwnProperty.call(OUTCOME_MAP, outcome)
    && outcome !== "unifiedOnly" ? OUTCOME_MAP[outcome] : null;
}
export function defenseRoute({ flagOn = false } = {}) {
  // Both flag states resolve through HitResolver: flag-off is the
  // legacy live path, flag-on names it the unified grammar. There
  // is no third evaluator to fall back to — that is the point.
  return { resolver: RETIRED.unifiedResolver,
    grammar: flagOn ? "unified" : "legacy-live",
    retiredEvaluatorAvailable: false };
}
