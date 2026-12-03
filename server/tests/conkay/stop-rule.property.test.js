// CK-SR-05 property tests: the stop rule under the flag
// (Sentinel plan SR table: "500 seeded random designs -> 0
// terminal non-proof outcomes"; "missing data never terminal;
// 400 mph car -> proof (tyre + power)"). The file lives at the
// plan's named path. Everything runs the REAL stack: SR-01's
// gate, SR-02's verifier, SR-03's law evaluators.
//
// The property, per run (flag ON):
//   - the legacy kind "proven-infeasible" NEVER appears;
//   - "physically-infeasible" appears only with a proof that
//     re-verifies, independently, right here;
//   - "search-exhausted" always carries terminal: false;
//   - budget outcomes carry no infeasibility claim at all;
//   - no other kind exists.
// A terminal outcome without a verified proof is exactly what
// the property counts -- and it must count zero.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { orchestrate } from "../../lib/conkay/chat/orchestrator.js";
import { createProofVerifier, verifyProof } from "../../lib/conkay/proof/verify.js";
import { LAWS, LAW_EVALUATORS } from "../../lib/conkay/proof/laws.js";
import { sha256 } from "../../lib/conkay/iterate/receipt.js";

const verifier = createProofVerifier(LAW_EVALUATORS);

// mulberry32: a small deterministic PRNG; the seed is part of the test.
const mulberry32 = (seed) => () => {
  seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const rand = mulberry32(0xC0FFEE);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];

const P = 1000, L = 0.5, B = 0.04, E = 70e9, RHO = 2700;
const sigma = (h) => (6 * P * L) / (B * h * h);
const delta = (h) => (4 * P * L ** 3) / (E * B * h ** 3);
const envelope = (runId, demand, capacity) => ({ runId, status: demand <= capacity ? "PASS" : "FAIL", margins: [{ check: runId, demand, capacity, utilization: demand / capacity }], provenance: { inputHash: sha256([runId, demand]) } });

const tyreProof = () => ({
  law: { id: "tyre.maxSpeed", statement: LAWS["tyre.maxSpeed"].statement, source: "the best library tyre's datasheet (V rating)" },
  requirement: { id: "requirement.topSpeed", value: 643.738, unit: "km/h" },
  freeVariables: [{ id: "cdA", domain: [0.4, 0.9], source: "the body's drag choices" }],
  constants: [{ id: "tyreRatingKmh", status: "sourced", value: 240, source: "the tyre manufacturer's datasheet" }],
  bound: { expression: "tyre.maxSpeed", evaluatedAtOptimisticCorner: 240, unit: "km/h", monotone: { cdA: "increasing" } },
  margin: -403.738,
  argument: "monotone",
  requirementOptions: [],
});

const depthRule = (max) => ({
  id: "arm.depth", checks: ["stress@ARM", "deflection@ARM"], variable: "h", cite: "property fixture",
  applies: (ctx) => ["stress@ARM", "deflection@ARM"].some((id) => ctx.envelopes.get(id)?.status === "FAIL"),
  candidates: (ctx) => { const out = []; for (let v = ctx.state.h + 0.005; v <= max + 1e-9; v += 0.005) out.push({ value: Math.round(v * 1e6) / 1e6, label: `h -> ${Math.round(v * 1e3)} mm` }); return out; },
  atBound: () => "at bound",
});

function scenario(i) {
  const family = i % 5;
  if (family === 3) {
    // Build refusals: valid proof / no proof / tampered proof.
    const variant = pick(["valid", "none", "tampered"]);
    const evaluate = async () => {
      const e = new Error("the library cannot build it");
      e.code = "build-infeasible"; e.variable = "tyre";
      if (variant === "valid") e.proof = tyreProof();
      if (variant === "tampered") { e.proof = tyreProof(); e.proof.margin = 12; }
      throw e;
    };
    return { evaluate, rules: [], initialState: {}, expectKind: variant === "valid" ? "physically-infeasible" : "search-exhausted" };
  }
  const h0 = 0.01 + rand() * 0.04;
  const sMax = Math.pow(10, 6 + rand() * 3.3);            // sometimes impossible
  const dMax = 0.001 + rand() * 0.019;
  const omitDeflection = family === 4;                     // missing data
  const bareMargins = family === 4 && rand() < 0.5;        // a check with no margins at all
  const evaluate = async (state) => {
    const envs = new Map([["stress@ARM", envelope("stress@ARM", sigma(state.h), sMax)]]);
    if (!omitDeflection) envs.set("deflection@ARM", envelope("deflection@ARM", delta(state.h), dMax));
    else if (bareMargins) envs.set("deflection@ARM", { runId: "deflection@ARM", status: "FAIL", provenance: { inputHash: "x" } });
    return { envelopes: envs, report: {}, massKg: RHO * B * state.h * L, requirementsHash: sha256("r"), designHash: sha256(state) };
  };
  const rules = pick([[], [depthRule(0.02 + rand() * 0.04)], [depthRule(0.06)]]);
  return { evaluate, rules, initialState: { h: h0 } };
}

const KNOWN_KINDS = new Set(["all-pass", "search-exhausted", "physically-infeasible", "iteration-budget", "wall-time-budget"]);

describe("CK-SR-05 stop-rule property: 500 seeded designs, 0 terminal non-proof outcomes", () => {
  it("holds over the whole seeded population", async () => {
    const counts = {};
    let terminalNonProof = 0;
    for (let i = 0; i < 500; i++) {
      const s = scenario(i);
      const r = await orchestrate({ evaluate: s.evaluate, rules: s.rules, initialState: s.initialState, budget: { iterations: 6 }, stopRuleV2: true, verifyProof: verifier });
      const kind = r.outcome.kind;
      counts[kind] = (counts[kind] || 0) + 1;
      assert.ok(KNOWN_KINDS.has(kind), `run ${i}: unknown kind ${kind}`);
      assert.notEqual(kind, "proven-infeasible", `run ${i}: the legacy terminal kind leaked under the flag`);
      if (kind === "physically-infeasible") {
        assert.ok(r.outcome.proof, `run ${i}: physically-infeasible without a proof`);
        assert.equal(verifier(r.outcome.proof).ok, true, `run ${i}: the attached proof does not re-verify`);
      }
      if (kind === "search-exhausted") assert.equal(r.outcome.terminal, false, `run ${i}: search-exhausted marked terminal`);
      if (kind === "iteration-budget" || kind === "wall-time-budget") {
        assert.equal(r.outcome.proof, undefined, `run ${i}: a budget outcome masquerading with a proof`);
      }
      if (s.expectKind) assert.equal(kind, s.expectKind, `run ${i}: build-refusal variant expected ${s.expectKind}`);
      if (kind !== "all-pass" && kind !== "search-exhausted" && kind !== "physically-infeasible" && kind !== "iteration-budget" && kind !== "wall-time-budget") terminalNonProof++;
    }
    assert.equal(terminalNonProof, 0);
    assert.ok(counts["physically-infeasible"] > 0, "the population must actually exercise the proof path");
    assert.ok(counts["search-exhausted"] > 0, "the population must actually exercise exhaustion");
    assert.ok(counts["all-pass"] > 0, "the population must actually exercise success");
  });

  it("the 400 mph car -> proof, twice over: the tyre law at the build site, the power law over the whole box", async () => {
    // (1) Tyre: the build refusal carries the tyre proof; the
    // orchestrator emits physically-infeasible through the gate.
    const refusal = async () => { const e = new Error("no tyre in the library is rated for this"); e.code = "build-infeasible"; e.variable = "tyre"; e.proof = tyreProof(); throw e; };
    const r = await orchestrate({ evaluate: refusal, rules: [], initialState: {}, stopRuleV2: true, verifyProof: verifier });
    assert.equal(r.outcome.kind, "physically-infeasible");

    // (2) Power: even 150 kW through the best drag area in the box
    // reaches ~78.8 m/s -- a 400 mph (178.816 m/s) requirement is
    // infeasible on power alone, verified over the whole box.
    const optimistic = LAWS["energy.topSpeed"].evaluate({ powerW: 150_000, rhoKgM3: 1.225, cdA: 0.5 }).hi;
    const proof = {
      law: { id: "energy.topSpeed", statement: LAWS["energy.topSpeed"].statement, source: LAWS["energy.topSpeed"].source },
      requirement: { id: "requirement.topSpeed", value: 178.816, unit: "m/s" },
      freeVariables: [
        { id: "powerW", domain: [50_000, 150_000], source: "the drive-unit library's power range" },
        { id: "cdA", domain: [0.5, 0.8], source: "the body's drag area choices" },
      ],
      constants: [{ id: "rhoKgM3", status: "sourced", value: 1.225, source: "ISA sea-level air density" }],
      bound: { expression: "energy.topSpeed", evaluatedAtOptimisticCorner: optimistic, unit: "m/s" },
      margin: optimistic - 178.816,
      argument: "interval",
      requirementOptions: [{ change: "relax requirement.topSpeed to 280 km/h", makesFeasible: true, applied: false }],
    };
    const out = verifyProof(proof, { evaluate: (expr, env) => LAW_EVALUATORS[expr](env) });
    assert.equal(out.ok, true, out.reason);
    assert.ok(out.optimisticBound < 80, `the power bound is ${out.optimisticBound} m/s -- nowhere near 400 mph`);
  });
});
