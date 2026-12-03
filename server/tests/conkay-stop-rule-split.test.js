// CK-SR-01 pin: the stop-rule split (Sentinel plan SS2.4 + SR
// table). Plan pins: without a proof, `physically-infeasible`
// cannot be emitted; flag off -> today's outputs unchanged
// (golden). The harness mirrors conkay-chat-orchestrator.test.js:
// a cantilever whose stress limit is set impossible, so the search
// exhausts. On the pre-fix tree orchestrate() has no stopRuleV2 /
// verifyProof options -- the flag-on tests below fail there.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { orchestrate } from "../lib/conkay/chat/orchestrator.js";
import { sha256 } from "../lib/conkay/iterate/receipt.js";

const P = 1000, L = 0.5, b = 0.04, E = 70e9, RHO = 2700;
const sigma = (h) => (6 * P * L) / (b * h * h);
const delta = (h) => (4 * P * L ** 3) / (E * b * h ** 3);
const envelope = (runId, demand, capacity) => ({ runId, status: demand <= capacity ? "PASS" : "FAIL", margins: [{ check: runId, demand, capacity, utilization: demand / capacity }], provenance: { inputHash: sha256([runId, demand]) } });

const impossibleEvaluator = async (state) => ({
  envelopes: new Map([
    ["stress@ARM", envelope("stress@ARM", sigma(state.h), 1)],        // 1 Pa: no depth in the rule's range passes
    ["deflection@ARM", envelope("deflection@ARM", delta(state.h), 0.005)],
  ]),
  report: {}, massKg: RHO * b * state.h * L, requirementsHash: sha256("r1"), designHash: sha256(state),
});

const depthRule = {
  id: "arm.depth", checks: ["stress@ARM", "deflection@ARM"], variable: "h", cite: "test rule",
  applies: (ctx) => ["stress@ARM", "deflection@ARM"].some((id) => ctx.envelopes.get(id)?.status === "FAIL"),
  candidates: (ctx) => { const out = []; for (let v = ctx.state.h + 0.005; v <= 0.06 + 1e-9; v += 0.005) out.push({ value: Math.round(v * 1e6) / 1e6, label: `h -> ${Math.round(v * 1e3)} mm` }); return out; },
  atBound: () => "the section is at its 60 mm bound",
};

const PROOF = { law: { id: "test.law" }, margin: -1 };

describe("CK-SR-01 stop-rule split", () => {
  it("GOLDEN, flag off: exhaustion is proven-infeasible, exactly the legacy shape", async () => {
    const r = await orchestrate({ evaluate: impossibleEvaluator, rules: [depthRule], initialState: { h: 0.015 } });
    assert.equal(r.outcome.kind, "proven-infeasible");
    assert.equal(r.outcome.terminal, undefined);
    assert.equal(r.outcome.proof, undefined);
    assert.ok(r.outcome.binding.length > 0);
  });

  it("flag on, no proof anywhere: exhaustion is search-exhausted and NON-terminal", async () => {
    const r = await orchestrate({ evaluate: impossibleEvaluator, rules: [depthRule], initialState: { h: 0.015 }, stopRuleV2: true, verifyProof: () => ({ ok: true }) });
    assert.equal(r.outcome.kind, "search-exhausted");
    assert.equal(r.outcome.terminal, false);
    assert.ok(r.outcome.failing.includes("stress@ARM"));
  });

  it("flag on: the build refusal is search-exhausted without a verified proof...", async () => {
    const buildRefusal = async () => { const e = new Error("no tyre in the library meets the rating"); e.code = "build-infeasible"; e.variable = "tyre"; throw e; };
    const r = await orchestrate({ evaluate: buildRefusal, rules: [], initialState: {}, stopRuleV2: true, verifyProof: () => ({ ok: true }) });
    assert.equal(r.outcome.kind, "search-exhausted");
    assert.equal(r.outcome.stage, "build");
    assert.equal(r.outcome.terminal, false);
  });

  it("...and physically-infeasible ONLY when a proof is attached AND the verifier accepts it", async () => {
    const withProof = async () => { const e = new Error("no tyre meets the rating"); e.code = "build-infeasible"; e.variable = "tyre"; e.proof = PROOF; throw e; };
    const accepted = await orchestrate({ evaluate: withProof, rules: [], initialState: {}, stopRuleV2: true, verifyProof: (p) => ({ ok: p === PROOF }) });
    assert.equal(accepted.outcome.kind, "physically-infeasible");
    assert.equal(accepted.outcome.proof, PROOF);
    const rejected = await orchestrate({ evaluate: withProof, rules: [], initialState: {}, stopRuleV2: true, verifyProof: () => ({ ok: false, reason: "margin not negative" }) });
    assert.equal(rejected.outcome.kind, "search-exhausted", "an unverified proof never counts");
    const noVerifier = await orchestrate({ evaluate: withProof, rules: [], initialState: {}, stopRuleV2: true });
    assert.equal(noVerifier.outcome.kind, "search-exhausted", "a proof with no verifier is not verified");
    const flagOff = await orchestrate({ evaluate: withProof, rules: [], initialState: {}, verifyProof: () => ({ ok: true }) });
    assert.equal(flagOff.outcome.kind, "proven-infeasible", "flag off keeps the legacy kind even with a proof attached");
  });
});
