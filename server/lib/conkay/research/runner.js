// server/lib/conkay/research/runner.js
//
// The research runner (CK-RS-11): the Sentinel pipeline (plan SS2.2)
// expressed as an ordered step table in the cockpit's step shape
// (key / goal / tier / kind / dependsOn), and executed with injected
// seams so tests run it on mock models with no network:
//
//   retrieve    cheap tier, tool          connectors gather evidence
//   extract     cheap tier, model         propose {value, unit,
//                                         locator} from the excerpts
//   refind      deterministic             RS-08: a proposal counts
//                                         only if literally re-found
//   crosscheck  deterministic             RS-09: standing decision
//   reconcile   strong tier, model        ONLY on conflict /
//                                         unverified: propose more
//                                         queries or candidates --
//                                         which loop back through
//                                         refind, never into a claim
//   sanity      deterministic, LAST       plausibility + unit check
//
// The load-bearing rule is structural: the final step is a
// deterministic check, never a model call. validateResearchPlan
// refuses any step table that breaks the order or ends on a model,
// so no future edit can quietly make a model the last word on a
// number. A model never writes a number into the outcome: the only
// values the runner returns came through refind + crosscheck.

import { literalRefind } from "./extract.js";
import { crossCheck } from "./crosscheck.js";
import { checkPlausibility } from "../knowledge/plausibility.js";

export const RESEARCH_RUNNER_VERSION = "1.0.0";

export const RESEARCH_STEPS = Object.freeze([
  { key: "retrieve", goal: "Gather evidence documents from the connectors", tier: "cheap", kind: "tool", dependsOn: [] },
  { key: "extract", goal: "Propose candidate values from the excerpts", tier: "cheap", kind: "model", dependsOn: ["retrieve"] },
  { key: "refind", goal: "Accept only proposals literally re-found in the evidence", tier: "deterministic", kind: "deterministic", dependsOn: ["extract"] },
  { key: "crosscheck", goal: "Decide the standing: sourced, conflict, unverified, rejected", tier: "deterministic", kind: "deterministic", dependsOn: ["refind"] },
  { key: "reconcile", goal: "On conflict or unverified only: propose more queries or candidates for re-finding", tier: "strong", kind: "model", dependsOn: ["crosscheck"] },
  { key: "sanity", goal: "Final deterministic sanity: plausibility bounds + unit agreement", tier: "deterministic", kind: "deterministic", dependsOn: ["crosscheck", "reconcile"] },
]);

/** Structural gate: order, dependencies, and a deterministic final step. Throws on any violation. */
export function validateResearchPlan(steps = RESEARCH_STEPS) {
  const keys = steps.map((s) => s.key);
  const canonical = RESEARCH_STEPS.map((s) => s.key);
  if (JSON.stringify(keys) !== JSON.stringify(canonical)) {
    throw new Error(`research steps out of order: expected ${canonical.join(" -> ")}, got ${keys.join(" -> ")}`);
  }
  for (const s of steps) {
    for (const dep of s.dependsOn) {
      if (keys.indexOf(dep) >= keys.indexOf(s.key)) throw new Error(`step ${s.key} depends on ${dep}, which does not precede it`);
    }
  }
  const last = steps[steps.length - 1];
  if (last.kind === "model" || last.tier !== "deterministic") {
    throw new Error("the final research step must be a deterministic check, never a model call");
  }
  return true;
}

/**
 * Run the pipeline for one missing value.
 * seams: retrieve() -> evidence docs · propose(docs) -> proposals
 * (the cheap model) · reconcile({ outcome, docs }) -> more proposals
 * (the strong model, optional). Returns { outcome, stepsRun } where
 * outcome is the cross-check result, possibly sanity-adjusted:
 * a "sourced" value that fails the final plausibility sanity is
 * demoted to rejected -- the deterministic check has the last word.
 */
export async function runResearch({ subject = "subject", property, unit = null, materialClass = null, retrieve, propose, reconcile = null } = {}) {
  validateResearchPlan();
  const stepsRun = [];
  const run = (key) => stepsRun.push(RESEARCH_STEPS.find((s) => s.key === key));

  run("retrieve");
  const docs = (await retrieve()) || [];

  run("extract");
  const proposals = (await propose(docs)) || [];

  const refindAll = (list) => list
    .map((p) => literalRefind(p, docs))
    .filter((r) => r.ok)
    .map((r, i) => ({ value: r.value, unit: r.unit ?? unit, sourceId: docs.find((d) => d.locator === r.locator)?.sourceId || "unknown", locator: r.locator }));

  run("refind");
  let candidates = refindAll(proposals);

  run("crosscheck");
  let outcome = crossCheck(candidates, { subject, property, materialClass });

  if ((outcome.status === "conflict" || outcome.status === "unverified_single_source") && reconcile) {
    run("reconcile");
    const more = (await reconcile({ outcome, docs })) || [];
    const added = refindAll(more).filter((c) => !candidates.some((x) => x.value === c.value && x.locator === c.locator));
    if (added.length) {
      candidates = [...candidates, ...added];
      outcome = crossCheck(candidates, { subject, property, materialClass });
      outcome = { ...outcome, reconciled: true };
    }
  }

  run("sanity");
  if (outcome.status === "sourced") {
    const p = checkPlausibility(outcome.value, outcome.unit ?? unit, property, materialClass);
    if (p.ok === false) outcome = { status: "rejected", reason: "out_of_physical_bounds", rejected: [{ value: outcome.value, bounds: p.bounds }], basis: "demoted by the final sanity check" };
  }

  return { outcome, stepsRun };
}
