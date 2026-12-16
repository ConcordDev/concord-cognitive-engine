// CK-SR-04 pin: the search-exhausted handler (Sentinel plan SS2.4
// + SR table). Plan pin: a scenario with no applicable car rule ->
// research + widened rule -> continues. On the pre-fix tree
// chat/search-exhausted.js does not exist -- the tests fail there.
// The widen seam stands in for CK-DC-02's generic classes (an M4
// item) exactly as the production wiring will receive them.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { runWithHandler } from "../lib/conkay/chat/search-exhausted.js";
import { sha256 } from "../lib/conkay/iterate/receipt.js";

const P = 1000, L = 0.5, b = 0.04, E = 70e9, RHO = 2700;
const sigma = (h) => (6 * P * L) / (b * h * h);
const delta = (h) => (4 * P * L ** 3) / (E * b * h ** 3);
const envelope = (runId, demand, capacity) => ({ runId, status: demand <= capacity ? "PASS" : "FAIL", margins: [{ check: runId, demand, capacity, utilization: demand / capacity }], provenance: { inputHash: sha256([runId, demand]) } });
const evaluator = async (state) => ({
  envelopes: new Map([
    ["stress@ARM", envelope("stress@ARM", sigma(state.h), 100e6)],
    ["deflection@ARM", envelope("deflection@ARM", delta(state.h), 0.005)],
  ]),
  report: {}, massKg: RHO * b * state.h * L, requirementsHash: sha256("r1"), designHash: sha256(state),
});

// A GENERIC section up-size class (the DC-02 shape): not the car
// table's rule -- it arrives only through the widen seam.
const genericSectionRule = {
  id: "generic.section-upsize", checks: ["stress@ARM", "deflection@ARM"], variable: "h", cite: "generic class fixture: deepen the section in 5 mm steps",
  applies: (ctx) => ["stress@ARM", "deflection@ARM"].some((id) => ctx.envelopes.get(id)?.status === "FAIL"),
  candidates: (ctx) => { const out = []; for (let v = ctx.state.h + 0.005; v <= 0.06 + 1e-9; v += 0.005) out.push({ value: Math.round(v * 1e6) / 1e6, label: `h -> ${Math.round(v * 1e3)} mm` }); return out; },
  atBound: () => "the section is at its bound",
};

describe("CK-SR-04 search-exhausted handler", () => {
  it("plan pin: no applicable rule -> research runs, the widened generic rule arrives, the design CONTINUES to all-pass", async () => {
    const seen = [];
    const r = await runWithHandler({
      evaluate: evaluator, rules: [], initialState: { h: 0.015 },
      research: async (vars) => { seen.push(["research", vars]); return null; },
      widen: async () => [genericSectionRule],
    });
    assert.equal(r.outcome.kind, "all-pass");
    assert.equal(r.state.h, 0.035);
    assert.deepEqual(r.handlerSteps.map((s) => s.step), ["research", "widen"]);
    assert.deepEqual(r.handlerSteps[1].addedRules, ["generic.section-upsize"]);
  });

  it("research that resolves a binding variable resumes the search on the enriched state", async () => {
    // A capped rule (20 mm max) exhausts with h named binding; the
    // researched value (35 mm) resumes the search straight to pass.
    const cappedRule = { ...genericSectionRule, id: "capped.depth", candidates: (ctx) => [{ value: 0.02, label: "h -> 20 mm" }] };
    const r = await runWithHandler({
      evaluate: evaluator, rules: [cappedRule], initialState: { h: 0.015 },
      research: async () => ({ state: { h: 0.035 } }),
      widen: async () => null,
    });
    assert.equal(r.outcome.kind, "all-pass");
    assert.deepEqual(r.handlerSteps.map((s) => s.step), ["research"]);
  });

  it("unresolved after research + widen -> ASK, at most 3 questions, and the outcome stays non-terminal", async () => {
    const r = await runWithHandler({
      evaluate: evaluator, rules: [], initialState: { h: 0.015 },
      research: async () => null, widen: async () => [],
    });
    assert.equal(r.action, "ask");
    assert.ok(r.questions.length >= 1 && r.questions.length <= 3);
    assert.equal(r.outcome.kind, "search-exhausted");
    assert.equal(r.outcome.terminal, false);
  });

  it("budget spent -> PAUSED, never failed: the result is a pause with its reason, not an infeasible outcome", async () => {
    const r = await runWithHandler({
      evaluate: evaluator, rules: [], initialState: { h: 0.015 }, handlerBudget: 1,
      research: async () => null, widen: async () => [genericSectionRule],
    });
    assert.equal(r.action, "paused");
    assert.equal(r.reason, "budget");
    assert.equal(r.outcome.kind, "search-exhausted");
  });

  it("a design that passes unaided never touches the handler", async () => {
    const r = await runWithHandler({
      evaluate: evaluator, rules: [genericSectionRule], initialState: { h: 0.015 },
      research: async () => { throw new Error("must not be called"); },
      widen: async () => { throw new Error("must not be called"); },
    });
    assert.equal(r.outcome.kind, "all-pass");
    assert.deepEqual(r.handlerSteps, []);
  });
});
