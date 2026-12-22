import { test } from "node:test";
import assert from "node:assert/strict";
import {
  optimizeChain, runUQ, paretoFront, nonDominatedSort, dominates,
  verifyCandidateReceipt, makeRng, sampleDistribution,
} from "../lib/conkay/optimize/index.js";

// Bracket plate: 200×100 mm steel A36 (yield 250 MPa), cantilever bend
// span 100 mm width 100 mm. Hand checks (σ = 6PL/(bt²), P=2000 N):
//   t=6mm σ=333.3 MPa FAIL · t=8 σ=187.5 (util 0.75, margin 1/3)
//   t=10 σ=120 (util 0.48) · t=12 σ=83.3 (margin 2.0)
// Mass = 0.2·0.1·t·7850: t=8 → 1.256 kg, t=10 → 1.570, t=12 → 1.884.
const bracket = (thickness = "10 mm") => [
  { id: "plate", check: "geometry.plate-mass", material: "steel-a36",
    inputs: { length: "200 mm", width: "100 mm", thickness } },
  { id: "cost", check: "cost.material", material: "steel-a36",
    inputs: { mass: { from: "plate.mass" } } },
  { id: "bend", check: "structural.plate-bending", material: "steel-a36",
    inputs: { load: "2000 N", span: "100 mm", width: "100 mm", thickness } },
];
const sweepThickness = (extra = {}) => optimizeChain({
  steps: bracket(),
  vary: [
    { step: "plate", port: "thickness", values: ["6 mm", "8 mm", "10 mm", "12 mm"] },
    { step: "bend", port: "thickness", values: ["6 mm", "8 mm", "10 mm", "12 mm"] },
  ],
  objectives: [{ from: "mass" }, { from: "margin" }],
  now: () => "2026-12-21T00:00:00.000Z",
  ...extra,
});
// The two thicknesses vary independently: 16 candidates, only the diagonal
// is a coherent plate. For the coherent sweep use a single-thickness chain.
const bendOnly = () => [
  { id: "plate", check: "geometry.plate-mass", material: "steel-a36",
    inputs: { length: "200 mm", width: "100 mm", thickness: "10 mm" } },
  { id: "bend", check: "structural.plate-bending", material: "steel-a36",
    inputs: { load: "2000 N", span: "100 mm", width: "100 mm", thickness: "10 mm" } },
];

test("Pareto front, hand-checked (min/min, ties kept, dominated dropped)", () => {
  const objectives = [{ name: "mass", sense: "min" }, { name: "cost", sense: "min" }];
  const pts = [
    { id: "A", objectives: { mass: 1, cost: 10 } },
    { id: "B", objectives: { mass: 2, cost: 5 } },
    { id: "C", objectives: { mass: 3, cost: 3 } },
    { id: "D", objectives: { mass: 2, cost: 6 } },  // dominated by B
    { id: "E", objectives: { mass: 4, cost: 4 } },  // dominated by C
    { id: "F", objectives: { mass: 1, cost: 10 } }, // ties A: both stay
    { id: "G", objectives: { mass: null, cost: 1 } }, // missing ≠ zero
  ];
  assert.deepEqual(paretoFront(pts, objectives).map((p) => p.id), ["A", "B", "C", "F"]);
  assert.equal(dominates(pts[1], pts[3], objectives), true);
  assert.equal(dominates(pts[3], pts[1], objectives), false);
  assert.equal(dominates(pts[0], pts[5], objectives), false);
  const fronts = nonDominatedSort(pts, objectives).map((f) => f.map((p) => p.id));
  assert.deepEqual(fronts, [["A", "B", "C", "F"], ["D", "E"]]);
});

test("Pareto with a max objective (margin)", () => {
  const objectives = [{ name: "mass", sense: "min" }, { name: "margin", sense: "max" }];
  const pts = [
    { id: "light-weak", objectives: { mass: 1, margin: 0.1 } },
    { id: "mid", objectives: { mass: 2, margin: 0.5 } },
    { id: "heavy-strong", objectives: { mass: 3, margin: 2 } },
    { id: "heavy-weak", objectives: { mass: 3, margin: 0.4 } }, // dominated by mid
  ];
  assert.deepEqual(paretoFront(pts, objectives).map((p) => p.id),
    ["light-weak", "mid", "heavy-strong"]);
});

test("sweep over chain inputs: feasible filter, objectives, front, winner", () => {
  // Vary bend thickness only; plate mass is then constant, so use the
  // bend safety factor as the second objective via margin and check the
  // coherent diagonal separately below.
  const r = optimizeChain({
    steps: bracket(),
    vary: [{ target: "bend.thickness", values: ["6 mm", "8 mm", "10 mm", "12 mm"] }],
    objectives: [{ from: "margin" }, { from: "bend.deflection" }],
    now: () => "2026-12-21T00:00:00.000Z",
  });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(r.counts, { planned: 4, evaluated: 4, feasible: 3, pareto: 1 });
  const thin = r.candidates[0];
  assert.equal(thin.verdict, "FAIL");           // 333 MPa > 250 MPa yield
  assert.equal(thin.feasible, false);
  assert.match(thin.violations.join(" "), /verdict FAIL/);
  // margin hand-checks: 250/187.5−1 = 1/3; 250/120−1; 250/83.33−1 = 2
  assert.ok(Math.abs(r.candidates[1].metrics.margin - 1 / 3) < 1e-9);
  assert.ok(Math.abs(r.candidates[3].metrics.margin - 2) < 1e-9);
  // Thickest has both the best margin and least deflection: sole front member.
  assert.deepEqual(r.pareto, ["cand-4"]);
  assert.equal(r.winner.id, "cand-4");
  assert.match(r.winner.steps.find((s) => s.id === "bend").inputs.thickness, / m$/);
});

test("coherent mass-vs-margin sweep: every feasible thickness is non-dominated", () => {
  // One thickness driving both mass and bending is two ports; sweep the
  // diagonal by varying both and constraining them equal is not expressible,
  // so sweep a chain where mass comes from the bending plate itself via a
  // second vary and pick the diagonal candidates out of the 16.
  const r = sweepThickness();
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.counts.planned, 16);
  const diagonal = r.candidates.filter((c) =>
    c.inputs[0].si === c.inputs[1].si);
  assert.equal(diagonal.length, 4);
  const feasibleDiag = diagonal.filter((c) => c.feasible);
  assert.deepEqual(feasibleDiag.map((c) => c.inputs[0].display), ["8 mm", "10 mm", "12 mm"]);
  // mass hand-checks
  assert.ok(Math.abs(feasibleDiag[0].metrics.mass - 1.256) < 1e-9);
  assert.ok(Math.abs(feasibleDiag[2].metrics.mass - 1.884) < 1e-9);
  assert.ok(feasibleDiag.every((c) => c.metrics.cost > 0));
  // heavier = more margin, so no diagonal candidate dominates another
  for (const a of feasibleDiag) {for (const b of feasibleDiag) {
    if (a !== b) assert.equal(dominates(a, b, r.objectives), false, `${a.id} vs ${b.id}`);
  }}
});

test("constraint filtering: maxUtilization and typed output bound", () => {
  const base = {
    steps: bendOnly(),
    vary: [{ step: "bend", port: "thickness", values: ["8 mm", "10 mm", "12 mm"] }],
    objectives: [{ from: "margin" }],
  };
  // utils: 0.75, 0.48, 0.333 — maxUtilization 0.5 drops the 8 mm candidate
  const r = optimizeChain({ ...base, constraints: [{ maxUtilization: 0.5 }] });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(r.candidates.map((c) => c.feasible), [false, true, true]);
  assert.match(r.candidates[0].violations.join(" "), /utilization .* violates <= 0\.5/);
  // safetyFactor >= 2 (typed ratio bound): SFs are 1.333, 2.083, 3.0
  const r2 = optimizeChain({ ...base,
    constraints: [{ from: "bend.safetyFactor", op: ">=", value: 2 }] });
  assert.deepEqual(r2.candidates.map((c) => c.feasible), [false, true, true]);
  // a dimensioned bound stated bare is refused
  const r3 = optimizeChain({ ...base,
    constraints: [{ from: "bend.deflection", op: "<=", value: 2 }] });
  assert.equal(r3.ok, false);
  assert.match(r3.errors.join(" "), /bare number 2 has no unit/);
});

test("winner selection: lexicographic default vs weighted", () => {
  const spec = {
    steps: bracket(),
    vary: [
      { step: "plate", port: "thickness", values: ["8 mm", "12 mm"] },
      { step: "bend", port: "thickness", values: ["8 mm", "12 mm"] },
    ],
    objectives: [{ from: "mass" }, { from: "margin" }],
  };
  const lex = optimizeChain(spec);
  assert.equal(lex.ok, true, JSON.stringify(lex.errors));
  // lightest feasible wins lexicographically (plate 8mm, bend 8mm or 12mm tie
  // on mass, margin breaks it toward the 12mm bend)
  assert.equal(lex.winner.inputs[0].display, "8 mm");
  assert.equal(lex.winner.inputs[1].display, "12 mm");
  const weighted = optimizeChain({ ...spec, select: { weights: { mass: 1 } } });
  assert.equal(weighted.winner.inputs[0].display, "8 mm");
  assert.match(weighted.winner.rationale, /weighted score/);
  const bad = optimizeChain({ ...spec, select: { weights: { nope: 1 } } });
  assert.equal(bad.ok, false);
  assert.match(bad.errors.join(" "), /unknown objective/);
});

test("typed vary: bare numbers, wrong dimension, plugged port all refused", () => {
  const bare = optimizeChain({ steps: bendOnly(),
    vary: [{ step: "bend", port: "thickness", values: [8, "10 mm"] }] });
  assert.equal(bare.ok, false);
  assert.match(bare.errors.join(" "), /bare number 8 has no unit/);

  const wrongDim = optimizeChain({ steps: bendOnly(),
    vary: [{ step: "bend", port: "thickness", values: ["8 kg"] }] });
  assert.equal(wrongDim.ok, false);
  assert.match(wrongDim.errors.join(" "), /expects length/);

  const plugged = optimizeChain({ steps: bracket(),
    vary: [{ step: "cost", port: "mass", values: ["1 kg", "2 kg"] }] });
  assert.equal(plugged.ok, false);
  assert.match(plugged.errors.join(" "), /plugged from plate\.mass/);

  const unknownObjective = optimizeChain({ steps: bendOnly(),
    vary: [{ step: "bend", port: "thickness", values: ["8 mm"] }],
    objectives: [{ from: "cost" }] });
  assert.equal(unknownObjective.ok, false);
  assert.match(unknownObjective.errors.join(" "), /no step outputs cost/);
});

test("range sweep with unit conversion; candidate cap is honest partial", () => {
  const r = optimizeChain({
    steps: bendOnly(),
    vary: [{ step: "bend", port: "thickness",
      range: { from: "0.25 in", to: "0.5 in", count: 5 } }],
    objectives: [{ from: "margin" }],
    maxCandidates: 3,
  });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.counts.planned, 5);
  assert.equal(r.counts.evaluated, 3);
  assert.equal(r.partial, true);
  assert.match(r.partialReason, /first 3 of 5/);
  // 0.25 in = 6.35 mm exactly in SI
  assert.ok(Math.abs(r.candidates[0].inputs[0].si - 0.00635) < 1e-12);
  const stepped = optimizeChain({
    steps: bendOnly(),
    vary: [{ step: "bend", port: "thickness",
      range: { from: "8 mm", to: "12 mm", step: "2 mm" } }],
    objectives: [{ from: "margin" }],
  });
  assert.deepEqual(stepped.candidates.map((c) => Math.round(c.inputs[0].si * 1000)), [8, 10, 12]);
});

test("no feasible candidate: winner null, front empty, reasons kept", () => {
  const r = optimizeChain({
    steps: bendOnly(),
    vary: [{ step: "bend", port: "thickness", values: ["4 mm", "5 mm"] }],
    objectives: [{ from: "margin" }],
  });
  assert.equal(r.ok, true);
  assert.equal(r.counts.feasible, 0);
  assert.deepEqual(r.pareto, []);
  assert.equal(r.winner, null);
  assert.ok(r.candidates.every((c) => c.violations.length > 0));
});

test("candidate receipt: attest shape, reproducible digest, tamper-evident", () => {
  const spec = {
    steps: bendOnly(),
    vary: [{ step: "bend", port: "thickness", values: ["8 mm", "10 mm"] }],
    objectives: [{ from: "margin" }],
    now: () => "2026-12-21T00:00:00.000Z",
  };
  const a = optimizeChain(spec), b = optimizeChain(spec);
  const receipt = a.candidates[0].receipt;
  assert.equal(receipt.receiptSchema, "conkay-optimize-candidate/1");
  assert.equal(receipt.signature.alg, "Ed25519");
  assert.equal(receipt.signature.canon, "sorted-json-v1");
  assert.match(receipt.signature.digest, /^[0-9a-f]{64}$/);
  // no cited reference was checked, so Concord does not sign it
  assert.equal(receipt.signature.signature, null);
  assert.equal(receipt.signature.reason, "missing_declaration");
  // same spec + same clock → same digest; different candidate → different
  assert.equal(receipt.signature.digest, b.candidates[0].receipt.signature.digest);
  assert.notEqual(receipt.signature.digest, a.candidates[1].receipt.signature.digest);
  assert.equal(verifyCandidateReceipt(receipt).digestValid, true);
  const tampered = JSON.parse(JSON.stringify(receipt));
  tampered.objectives.margin = 99;
  const check = verifyCandidateReceipt(tampered);
  assert.equal(check.digestValid, false);
  assert.equal(check.reason, "digest_mismatch");
  const tamperedVerdict = JSON.parse(JSON.stringify(receipt));
  tamperedVerdict.verdict = "FAIL";
  tamperedVerdict.feasible = false;
  assert.equal(verifyCandidateReceipt(tamperedVerdict).digestValid, false);
});

// UQ fixture: bend only, t=10mm. σ = 6·P·0.1/(0.1·0.01²) = 60000·P Pa,
// so σ=250 MPa (yield) at P = 4166.7 N. Load ~ U(2000, 6000) N:
// P(fail) = (6000−4166.7)/4000 = 0.4583. Median load 4000 N → σ=240 MPa
// → median margin 250/240−1 = 0.04167.
const uqSpec = (extra = {}) => ({
  steps: [{ id: "bend", check: "structural.plate-bending", material: "steel-a36",
    inputs: { load: "4000 N", span: "100 mm", width: "100 mm", thickness: "10 mm" } }],
  distributions: [{ step: "bend", port: "load", dist: "uniform", min: "2000 N", max: "6000 N" }],
  samples: 2000, seed: 42,
  now: () => "2026-12-21T00:00:00.000Z",
  ...extra,
});

test("UQ: seeded reproducibility and analytic P(fail) / median margin", () => {
  const a = runUQ(uqSpec()), b = runUQ(uqSpec());
  assert.equal(a.ok, true, JSON.stringify(a.errors));
  assert.deepEqual(a.margin, b.margin);
  assert.equal(a.pFail, b.pFail);
  assert.equal(a.receipt.signature.digest, b.receipt.signature.digest);
  assert.ok(Math.abs(a.pFail - 0.4583) < 0.04, `pFail ${a.pFail}`);
  assert.ok(Math.abs(a.margin.p50 - 0.04167) < 0.03, `p50 ${a.margin.p50}`);
  assert.ok(a.margin.p5 < a.margin.p50 && a.margin.p50 < a.margin.p95);
  assert.equal(a.pNotComputed, 0);
  assert.ok(Math.abs(a.pMarginNegative - a.pFail) < 1e-12);
  const other = runUQ(uqSpec({ seed: 7 }));
  assert.notEqual(other.margin.mean, a.margin.mean);
  const stringSeed = runUQ(uqSpec({ seed: "bracket-1", samples: 200 }));
  const stringSeed2 = runUQ(uqSpec({ seed: "bracket-1", samples: 200 }));
  assert.deepEqual(stringSeed.margin, stringSeed2.margin);
});

test("UQ: normal and triangular distributions, typed parameters enforced", () => {
  const normal = runUQ(uqSpec({
    distributions: [{ step: "bend", port: "load", dist: "normal", mean: "3 kN", sd: "0.5 kN" }],
    samples: 500, seed: 3,
  }));
  assert.equal(normal.ok, true, JSON.stringify(normal.errors));
  assert.ok(normal.margin.p50 > 0.3 && normal.margin.p50 < 0.55, `p50 ${normal.margin.p50}`); // σ≈180MPa → margin≈0.39
  assert.ok(normal.pFail < 0.05);

  const triangular = runUQ(uqSpec({
    distributions: [{ target: "bend.thickness", dist: "triangular",
      min: "9 mm", mode: "10 mm", max: "11 mm" }],
    samples: 500, seed: 3,
  }));
  assert.equal(triangular.ok, true, JSON.stringify(triangular.errors));
  assert.equal(triangular.counts.pass + triangular.counts.fail
    + triangular.counts.notComputed, 500);

  const bare = runUQ(uqSpec({
    distributions: [{ step: "bend", port: "load", dist: "normal", mean: "3000 N", sd: 500 }] }));
  assert.equal(bare.ok, false);
  assert.match(bare.errors.join(" "), /bare number 500 has no unit/);

  const inverted = runUQ(uqSpec({
    distributions: [{ step: "bend", port: "load", dist: "uniform", min: "6 kN", max: "2 kN" }] }));
  assert.equal(inverted.ok, false);
  assert.match(inverted.errors.join(" "), /min must be below max/);

  const modeOutside = runUQ(uqSpec({
    distributions: [{ step: "bend", port: "thickness", dist: "triangular",
      min: "9 mm", mode: "12 mm", max: "11 mm" }] }));
  assert.equal(modeOutside.ok, false);
  assert.match(modeOutside.errors.join(" "), /mode must lie between/);
});

test("UQ: sample cap partial, no-margin chain refused, RNG stream sane", () => {
  const capped = runUQ(uqSpec({ samples: 99999 }));
  assert.equal(capped.ok, true);
  assert.equal(capped.samplesRun, 5000);
  assert.equal(capped.partial, true);

  const noMargin = runUQ({
    steps: [{ id: "plate", check: "geometry.plate-mass", material: "steel-a36",
      inputs: { length: "200 mm", width: "100 mm", thickness: "10 mm" } }],
    distributions: [{ step: "plate", port: "thickness", dist: "uniform", min: "9 mm", max: "11 mm" }],
    samples: 100,
  });
  assert.equal(noMargin.ok, false);
  assert.match(noMargin.errors.join(" "), /no margin/);

  const rng = makeRng(1);
  const draws = Array.from({ length: 1000 }, () => rng());
  assert.ok(draws.every((u) => u > 0 && u < 1));
  const mean = draws.reduce((s, u) => s + u, 0) / draws.length;
  assert.ok(Math.abs(mean - 0.5) < 0.04, `rng mean ${mean}`);
  // triangular sampler stays inside its support
  const rng2 = makeRng(9);
  for (let i = 0; i < 500; i++) {
    const v = sampleDistribution({ kind: "triangular", min: 2, mode: 3, max: 7 }, rng2);
    assert.ok(v >= 2 && v <= 7);
  }
});

test("adversarial: NaN/Infinity objectives never enter the front; empty objectives, no front", () => {
  const objectives = [{ name: "mass", sense: "min" }];
  const pts = [
    { id: "nan", objectives: { mass: NaN } },
    { id: "inf", objectives: { mass: Infinity } },
    { id: "real", objectives: { mass: 2 } },
  ];
  assert.deepEqual(paretoFront(pts, objectives).map((p) => p.id), ["real"]);
  assert.deepEqual(paretoFront(pts, []), []);
  assert.deepEqual(nonDominatedSort(pts, []), []);
});

test("adversarial: {value,unit} vary is typed; bad select spec refused even with no feasible candidate", () => {
  const typed = optimizeChain({
    steps: bendOnly(),
    vary: [{ target: "bend.thickness", values: [{ value: 8, unit: "mm" }, { value: 12, unit: "mm" }] }],
    objectives: [{ from: "margin" }],
  });
  assert.equal(typed.ok, true, JSON.stringify(typed.errors));
  assert.equal(typed.counts.feasible, 2);

  const badWeights = optimizeChain({
    steps: bendOnly(),
    vary: [{ target: "bend.thickness", values: ["6 mm"] }], // FAIL: empty front
    objectives: [{ from: "margin" }],
    select: { weights: { nope: 1 } },
  });
  assert.equal(badWeights.ok, false);
  assert.match(badWeights.errors.join(" "), /unknown objective/);

  const negativeWeight = optimizeChain({
    steps: bendOnly(),
    vary: [{ target: "bend.thickness", values: ["8 mm", "12 mm"] }],
    objectives: [{ from: "margin" }],
    select: { weights: { margin: -1 } },
  });
  assert.equal(negativeWeight.ok, false);
  assert.match(negativeWeight.errors.join(" "), />= 0/);
});

test("adversarial: UQ receipt distinguishes numeric seed 1 from string seed \"1\"", () => {
  const numeric = runUQ(uqSpec({ seed: 1, samples: 100 }));
  const string = runUQ(uqSpec({ seed: "1", samples: 100 }));
  assert.equal(numeric.seed, "1");
  assert.equal(numeric.seedType, "number");
  assert.equal(string.seedType, "string");
  assert.notEqual(numeric.margin.mean, string.margin.mean); // different streams, now labelled
  assert.equal(runUQ(uqSpec({ seed: NaN })).ok, false);
});
