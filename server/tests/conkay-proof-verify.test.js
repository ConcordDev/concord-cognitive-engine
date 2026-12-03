// CK-SR-02 pin: the proof object schema + interval verifier
// (Sentinel plan SS2.4 + SR table). Plan pins: a valid proof is
// accepted; a proof with an UNKNOWN constant, a wrong corner, or a
// positive margin is rejected. On the pre-fix tree neither
// proof/verify.js nor proof/interval.js exists -- the tests fail
// there.
//
// The hand case: an electric car's range. The battery's energy is
// bounded by the mass budget times the specific-energy ceiling;
// range = energy / consumption. Numbers: mass in [800, 1200] kg
// (free), specific energy ASSUMED-bounded [150, 250] Wh/kg (its
// favourable end, 250, is what the proof must use), consumption
// 200 Wh/km SOURCED. Optimistic range = 1200 * 250 / 200 = 1500 km.
// A 2000 km requirement gives margin -500: proven infeasible.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { verifyProof, createProofVerifier } from "../lib/conkay/proof/verify.js";
import { add, mul, div, pow, sqrt, iv } from "../lib/conkay/proof/interval.js";
import { orchestrate } from "../lib/conkay/chat/orchestrator.js";

const evaluate = (expression, env) => {
  if (expression !== "test.range-bound") throw new Error(`unknown expression ${expression}`);
  return div(mul(env.mass, env.specEnergy), env.consumption);
};

const baseProof = () => ({
  law: { id: "test.range", statement: "range cannot exceed battery energy over consumption", source: "test fixture" },
  requirement: { id: "requirement.range", value: 2000, unit: "km" },
  freeVariables: [{ id: "mass", domain: [800, 1200], source: "the design's mass budget" }],
  constants: [
    { id: "specEnergy", status: "assumed-bounded", interval: [150, 250], source: "cell class bounds" },
    { id: "consumption", status: "sourced", value: 200, source: "the cited consumption table" },
  ],
  bound: { expression: "test.range-bound", evaluatedAtOptimisticCorner: 1500, unit: "km", monotone: { mass: "increasing" } },
  margin: -500,
  argument: "monotone",
  requirementOptions: [{ change: "relax requirement.range to 1400 km", makesFeasible: true, applied: false }],
});

describe("CK-SR-02 interval arithmetic", () => {
  it("computes tight point-exact intervals", () => {
    assert.deepEqual(add(iv(1, 2), iv(3, 4)), { lo: 4, hi: 6 });
    assert.deepEqual(mul(iv(-2, 3), 4), { lo: -8, hi: 12 });
    assert.deepEqual(div(iv(10, 20), iv(2, 5)), { lo: 2, hi: 10 });
    assert.deepEqual(pow(iv(-3, 2), 2), { lo: 0, hi: 9 });
    assert.deepEqual(sqrt(iv(4, 9)), { lo: 2, hi: 3 });
    assert.throws(() => div(iv(1, 2), iv(-1, 1)), /spanning zero/);
  });
});

describe("CK-SR-02 proof verifier", () => {
  it("plan pin: a valid proof is accepted (monotone AND interval arguments)", () => {
    const mono = verifyProof(baseProof(), { evaluate });
    assert.deepEqual([mono.ok, mono.margin, mono.optimisticBound], [true, -500, 1500]);
    const intervalProof = { ...baseProof(), argument: "interval" };
    delete intervalProof.bound.monotone;
    const inter = verifyProof(intervalProof, { evaluate });
    assert.deepEqual([inter.ok, inter.margin], [true, -500], "interval arithmetic over the whole box reaches the same optimistic end");
  });

  it("plan pin: an UNKNOWN constant rejects the proof", () => {
    const p = baseProof();
    p.constants[1] = { id: "consumption", status: "unknown", source: "nobody knows" };
    const out = verifyProof(p, { evaluate });
    assert.equal(out.ok, false);
    assert.match(out.reason, /consumption/);
  });

  it("plan pin: a wrong corner rejects the proof (the declared value is re-evaluated, not trusted)", () => {
    const p = baseProof();
    p.bound.evaluatedAtOptimisticCorner = 1000; // the PESSIMISTIC mass corner (800 kg), declared as optimistic
    p.margin = -1000;
    const out = verifyProof(p, { evaluate });
    assert.equal(out.ok, false);
    assert.match(out.reason, /does not match the re-evaluation/);
  });

  it("plan pin: a positive margin rejects the proof (the design CAN meet a 1000 km requirement)", () => {
    const p = baseProof();
    p.requirement = { id: "requirement.range", value: 1000, unit: "km" };
    p.margin = 500;
    const out = verifyProof(p, { evaluate });
    assert.equal(out.ok, false);
    assert.match(out.reason, /margin/);
  });

  it("an assumed-bounded constant is used at its FAVOURABLE end, never its unfavourable one", () => {
    // If the verifier used 150 Wh/kg, the optimistic bound would be
    // 900 km and the declared 1500 would mismatch: acceptance here
    // proves the favourable end (250) is what entered.
    const p = baseProof();
    assert.equal(verifyProof(p, { evaluate }).ok, true);
    const lying = baseProof();
    lying.bound.evaluatedAtOptimisticCorner = 900;
    lying.margin = -1100;
    assert.equal(verifyProof(lying, { evaluate }).ok, false);
  });

  it("schema refusals: an applied requirement option, a unit mismatch, an uncited law", () => {
    const applied = baseProof();
    applied.requirementOptions[0].applied = true;
    assert.match(verifyProof(applied, { evaluate }).reason, /never applies/);
    const units = baseProof();
    units.bound.unit = "mi";
    assert.match(verifyProof(units, { evaluate }).reason, /units/);
    const lawless = baseProof();
    delete lawless.law.source;
    assert.match(verifyProof(lawless, { evaluate }).reason, /law/);
  });

  it("end to end with SR-01: the orchestrator emits physically-infeasible only through this verifier", async () => {
    const verifier = createProofVerifier({ "test.range-bound": (env) => evaluate("test.range-bound", env) });
    const refusal = async () => { const e = new Error("the library cannot build it"); e.code = "build-infeasible"; e.proof = baseProof(); throw e; };
    const r = await orchestrate({ evaluate: refusal, rules: [], initialState: {}, stopRuleV2: true, verifyProof: verifier });
    assert.equal(r.outcome.kind, "physically-infeasible");
    const broken = baseProof();
    broken.margin = 5;
    const refusal2 = async () => { const e = new Error("x"); e.code = "build-infeasible"; e.proof = broken; throw e; };
    const r2 = await orchestrate({ evaluate: refusal2, rules: [], initialState: {}, stopRuleV2: true, verifyProof: verifier });
    assert.equal(r2.outcome.kind, "search-exhausted");
  });
});
