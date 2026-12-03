// CK-RS-11 pin: the research runner as cockpit steps (Sentinel plan
// RS table). Plan pin (mock-model): the step order and tiers are
// enforced; the final check is never a model call. On the pre-fix
// tree research/runner.js does not exist -- the tests below fail
// there. All seams are injected: no network, mock models only.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { RESEARCH_STEPS, validateResearchPlan, runResearch } from "../lib/conkay/research/runner.js";
import { openstaxEvidenceDoc } from "../lib/conkay/knowledge/connectors/openstax.js";

const DOC = openstaxEvidenceDoc({
  book: "University Physics Volume 1", section: "12.3 Stress, Strain, and Elastic Modulus",
  url: "https://openstax.org/x", passage: "Young's modulus for aluminum is about 69 GPa, varying little with composition.",
}, "2026-12-02");
const retrieve = async () => [DOC];

describe("CK-RS-11 research runner", () => {
  it("the step table: order, tiers, and kinds are the plan's pipeline", () => {
    assert.deepEqual(RESEARCH_STEPS.map((s) => s.key), ["retrieve", "extract", "refind", "crosscheck", "reconcile", "sanity"]);
    assert.equal(RESEARCH_STEPS.find((s) => s.key === "retrieve").tier, "cheap");
    assert.equal(RESEARCH_STEPS.find((s) => s.key === "extract").tier, "cheap");
    assert.equal(RESEARCH_STEPS.find((s) => s.key === "reconcile").tier, "strong");
    const last = RESEARCH_STEPS[RESEARCH_STEPS.length - 1];
    assert.equal(last.key, "sanity");
    assert.equal(last.kind, "deterministic", "the final check is never a model call");
    assert.equal(validateResearchPlan(), true);
  });

  it("validateResearchPlan refuses a reordered table and a model-final table", () => {
    const shuffled = [...RESEARCH_STEPS].reverse();
    assert.throws(() => validateResearchPlan(shuffled), /out of order/);
    const modelLast = RESEARCH_STEPS.map((s) => (s.key === "sanity" ? { ...s, kind: "model", tier: "strong" } : s));
    assert.throws(() => validateResearchPlan(modelLast), /never a model call/);
  });

  it("mock-model run: a hallucinated proposal dies at refind; the printed value is sourced end to end", async () => {
    const propose = async () => ([
      { value: 71, unit: "GPa", locator: DOC.locator },   // not in the excerpt: hallucinated
      { value: 69, unit: "GPa", locator: DOC.locator },   // literally printed
    ]);
    const { outcome, stepsRun } = await runResearch({ property: "youngs_modulus", materialClass: "metal", unit: "GPa", retrieve, propose });
    assert.equal(outcome.status, "sourced");
    assert.equal(outcome.value, 69);
    assert.deepEqual(stepsRun.map((s) => s.key), ["retrieve", "extract", "refind", "crosscheck", "sanity"], "no reconcile when the first pass decides");
  });

  it("reconcile runs only on conflict/unverified, and its proposals re-enter through refind", async () => {
    const propose = async () => [{ value: 69, unit: "GPa", locator: DOC.locator }];
    let reconcileCalls = 0;
    const reconcile = async () => { reconcileCalls++; return [{ value: 69, unit: "GPa", locator: DOC.locator }]; };
    // one tier-A candidate with table corroboration decides immediately:
    const decided = await runResearch({ property: "youngs_modulus", materialClass: "metal", unit: "GPa", retrieve, propose, reconcile });
    assert.equal(decided.outcome.status, "sourced");
    assert.equal(reconcileCalls, 0);
    // a lone WEB candidate is unverified -> reconcile is consulted:
    const webDoc = { ...DOC, sourceId: "web", locator: "Some Blog" };
    const out2 = await runResearch({
      property: "youngs_modulus", materialClass: "metal", unit: "GPa",
      retrieve: async () => [webDoc],
      propose: async () => [{ value: 69, unit: "GPa", locator: "Some Blog" }],
      reconcile,
    });
    assert.equal(reconcileCalls, 1);
    assert.ok(out2.stepsRun.some((s) => s.key === "reconcile"));
    assert.equal(out2.stepsRun[out2.stepsRun.length - 1].key, "sanity", "sanity still runs last");
  });

  it("the final sanity check has the last word: a sourced-but-impossible value is demoted", async () => {
    const bigDoc = openstaxEvidenceDoc({
      book: "B", section: "S", url: "https://openstax.org/y",
      passage: "A misprint in this printing gives the modulus as 900 GPa.",
    }, "2026-12-02");
    const { outcome } = await runResearch({
      property: "youngs_modulus", materialClass: "metal", unit: "GPa",
      retrieve: async () => [bigDoc],
      propose: async () => [{ value: 900, unit: "GPa", locator: bigDoc.locator }],
    });
    assert.equal(outcome.status, "rejected");
    assert.equal(outcome.reason, "out_of_physical_bounds");
  });
});
