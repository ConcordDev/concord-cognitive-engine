import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CHECKS, validateChain, runChain, runChainAsync, planChain,
  solverCatalogue, composeCatalogueText,
} from "../lib/conkay/compose/chain.js";
import "../lib/conkay/index.js"; // registers solvers for catalogue

// Mock engine runner: records every call, answers from a script keyed by
// "engineId:op". No live binary, no RPC — the chain contract only.
function mockEngine(script) {
  const calls = [];
  const fn = async (engineId, op, request) => {
    calls.push({ engineId, op, request });
    const answer = script[`${engineId}:${op}`];
    if (typeof answer === "function") return answer(request);
    if (answer) return answer;
    return { status: "NOT_COMPUTED", reason: `engine_unavailable:${engineId}`,
      failures: [`engine ${engineId} is not installed (test mock)`],
      provenance: { engine: engineId, version: null, kernelHash: null } };
  };
  fn.calls = calls;
  return fn;
}

const asterPass = {
  status: "PASS",
  outputs: { tipDisplacement: 0.001, expectedDisplacement: 0.001, relError: 0.0002 },
  provenance: { engine: "code-aster", version: "17.4.0", kernelHash: "test-hash" },
};

const asterStep = (extra = {}) => ({
  id: "bar", check: "engine.code-aster.tension",
  inputs: { length: "1 m", area: "0.0001 m2", youngsModulus: "210 GPa", force: "21 kN", ...extra },
});

test("engine output plugs downstream with unit conversion and provenance", async () => {
  const runEngine = mockEngine({ "code-aster:tension": asterPass });
  const r = await runChainAsync([
    asterStep(),
    { id: "plate", check: "geometry.plate-mass", material: "steel-a36",
      inputs: { length: "200 mm", width: "100 mm", thickness: { from: "bar.displacement" } } },
    { id: "cost", check: "cost.material", material: "steel-a36", inputs: { mass: { from: "plate.mass" } } },
    { id: "fatigue", check: "fatigue.paris",
      inputs: { stressRange: { from: "bar.axialStress" }, parisC: { value: 6.9e-12, source: "test fixture, MPa√m basis" },
        parisM: 3, initialCrack: "1 mm", finalCrack: "5 mm", requiredCycles: 10 } },
  ], { runEngine });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.verdict, "PASS", JSON.stringify(r.steps.map((s) => [s.id, s.status, s.reason])));
  // The kernel request carries the exact live contract field names, SI values.
  assert.deepEqual(runEngine.calls, [{
    engineId: "code-aster", op: "tension",
    request: { lengthM: 1, areaM2: 0.0001, ePa: 210e9, forceN: 21000 },
  }]);
  const bar = r.steps.find((s) => s.id === "bar");
  assert.equal(bar.async, true);
  assert.equal(bar.engine, "code-aster");
  assert.equal(bar.outputs.displacement.si, 0.001);
  assert.equal(bar.outputs.axialStress.si, 210e6); // derived F/A, labelled as such
  assert.ok(bar.notes.some((n) => /derived/i.test(n)), bar.notes.join("; "));
  // 0.001 m displacement plugs into a mm port: converted, provenance traced.
  const thickness = r.steps.find((s) => s.id === "plate").inputs.find((i) => i.port === "thickness");
  assert.equal(thickness.si, 0.001);
  assert.equal(thickness.display, "1 mm");
  assert.ok(r.trace.some((t) => t.startsWith("plate.thickness ← bar.displacement")), r.trace.join("; "));
  assert.ok(r.trace.some((t) => t.startsWith("fatigue.stressRange ← bar.axialStress")));
  assert.ok(r.steps.find((s) => s.id === "cost").outputs.cost.si > 0);
});

test("openfoam cavity and swmm runoff serve only the typed outputs their kernels return", async () => {
  const runEngine = mockEngine({
    "openfoam:cavity": { status: "PASS",
      outputs: { uY08516: 0.23151, uY06172: -0.13641, uY04531: -0.2109, uY01719: -0.1015, uLid: 1, maxDeviation: 0.004 },
      provenance: { engine: "openfoam", version: "2406", kernelHash: "test-hash" } },
    "swmm:runoff": { status: "PASS",
      outputs: { outfallVolumeM3: 248.5, expectedVolumeM3: 250, relError: 0.006, converged: true },
      provenance: { engine: "swmm", version: "5.2.4", kernelHash: "test-hash" } },
  });
  const r = await runChainAsync([
    { id: "cavity", check: "engine.openfoam.cavity", inputs: { endTime: "10 s" } },
    { id: "storm", check: "engine.swmm.runoff", inputs: { rainDepth: "25 mm" } },
  ], { runEngine });
  assert.equal(r.verdict, "PASS", JSON.stringify(r.steps.map((s) => [s.id, s.status, s.reason])));
  assert.deepEqual(runEngine.calls.map((c) => [c.engineId, c.op, c.request]),
    [["openfoam", "cavity", { endTime: 10 }], ["swmm", "runoff", { rainMm: 25 }]]);
  const cavity = r.steps.find((s) => s.id === "cavity");
  assert.equal(cavity.outputs.uY08516.si, 0.23151);
  assert.equal(cavity.outputs.uY08516.dim, "velocity");
  assert.equal(cavity.outputs.uLid.unit, "m/s");
  const storm = r.steps.find((s) => s.id === "storm");
  assert.equal(storm.outputs.outfallVolume.si, 248.5);
  assert.equal(storm.outputs.outfallVolume.dim, "volume");
  // No invented ports: the kernels return no drag force / peak flow.
  assert.equal(CHECKS["engine.openfoam.cavity"].outputs.some((o) => o.dim === "force"), false);
  assert.equal(CHECKS["engine.swmm.runoff"].outputs.some((o) => o.dim === "volume_flow"), false);
  assert.equal(CHECKS["engine.elmer.thermal"], undefined);
});

test("engine unavailable or RPC error is NOT_COMPUTED and blocks downstream", async () => {
  for (const [label, script, reasonRe] of [
    ["unavailable", {}, /engine_unavailable:code-aster/],
    ["rpc throw", { "code-aster:tension": () => { throw new Error("rpc connect ECONNREFUSED"); } },
      /engine_failed:code-aster:.*ECONNREFUSED/],
    ["engine failed status", { "code-aster:tension": { status: "FAIL", reason: "engine_failed:code-aster:exit 6", failures: ["exit 6"] } },
      /engine_failed:code-aster:exit 6/],
    ["non-finite output", { "code-aster:tension": { status: "PASS",
        outputs: { tipDisplacement: NaN, expectedDisplacement: 0.001, relError: 0 } } },
      /non-finite tipDisplacement/],
  ]) {
    const runEngine = mockEngine(script);
    const r = await runChainAsync([
      asterStep(),
      { id: "plate", check: "geometry.plate-mass", material: "steel-a36",
        inputs: { length: "200 mm", width: "100 mm", thickness: { from: "bar.displacement" } } },
    ], { runEngine });
    assert.equal(r.ok, true, label);
    assert.equal(r.verdict, "NOT_COMPUTED", label);
    const bar = r.steps.find((s) => s.id === "bar");
    assert.equal(bar.status, "NOT_COMPUTED", label);
    assert.match(bar.reason, reasonRe, label);
    assert.deepEqual(bar.outputs, {}, label);
    const plate = r.steps.find((s) => s.id === "plate");
    assert.equal(plate.status, "NOT_COMPUTED", label);
    assert.match(plate.reason, /ended NOT_COMPUTED/, label);
    assert.deepEqual(plate.outputs, {}, label);
  }
});

test("FAIL margin on an engine step never plugs downstream", async () => {
  const runEngine = mockEngine({ "code-aster:tension": asterPass });
  const r = await runChainAsync([
    asterStep({ yield: "100 MPa" }), // axial stress 210 MPa > 100 MPa yield
    { id: "fatigue", check: "fatigue.paris",
      inputs: { stressRange: { from: "bar.axialStress" }, parisC: { value: 6.9e-12, source: "test fixture" },
        parisM: 3, initialCrack: "1 mm", finalCrack: "5 mm", requiredCycles: 10 } },
  ], { runEngine });
  const bar = r.steps.find((s) => s.id === "bar");
  assert.equal(bar.status, "FAIL");
  assert.ok(bar.margins.some((m) => m.utilization > 1 && /yield/i.test(m.check)), JSON.stringify(bar.margins));
  const fatigue = r.steps.find((s) => s.id === "fatigue");
  assert.equal(fatigue.status, "NOT_COMPUTED");
  assert.match(fatigue.reason, /ended FAIL/);
  assert.equal(r.verdict, "FAIL");
});

test("sync runChain refuses an engine check as NOT_COMPUTED without throwing", () => {
  const r = runChain([
    asterStep(),
    { id: "plate", check: "geometry.plate-mass", material: "steel-a36",
      inputs: { length: "200 mm", width: "100 mm", thickness: { from: "bar.displacement" } } },
  ]);
  assert.equal(r.ok, true);
  assert.equal(r.steps[0].status, "NOT_COMPUTED");
  assert.match(r.steps[0].reason, /engine check requires runChainAsync/);
  assert.equal(r.steps[1].status, "NOT_COMPUTED");
  assert.equal(r.verdict, "NOT_COMPUTED");
});

test("validateChain still rejects mismatches, bare numbers and cycles on engine checks", () => {
  const mismatch = validateChain([
    asterStep(),
    { id: "cost", check: "cost.material", inputs: { mass: { from: "bar.displacement" }, pricePerKg: "1 USD/kg" } },
  ]);
  assert.equal(mismatch.ok, false);
  assert.match(mismatch.errors.join(" "), /incompatible plug.*length.*mass/);

  const bare = validateChain([{ ...asterStep(), inputs: { length: "1 m", area: "0.0001 m2", youngsModulus: "210 GPa", force: 21000 } }]);
  assert.equal(bare.ok, false);
  assert.match(bare.errors.join(" "), /bare number 21000.*no unit/);

  const cycle = validateChain([
    { id: "bar", check: "engine.code-aster.tension",
      inputs: { length: "1 m", area: "0.0001 m2", youngsModulus: "210 GPa", force: { from: "plate.weight" } } },
    { id: "plate", check: "geometry.plate-mass", material: "steel-a36",
      inputs: { length: "200 mm", width: "100 mm", thickness: { from: "bar.displacement" } } },
  ]);
  assert.equal(cycle.ok, false);
  assert.match(cycle.errors.join(" "), /cycle in chain/);
});

test("catalogue and planner text carry async/engine metadata; planChain runs async", async () => {
  const cat = solverCatalogue();
  const aster = cat.chainable.find((c) => c.id === "engine.code-aster.tension");
  assert.equal(aster.async, true);
  assert.equal(aster.engine, "code-aster");
  assert.equal(aster.op, "tension");
  const sync = cat.chainable.find((c) => c.id === "geometry.plate-mass");
  assert.equal(sync.async, false);
  assert.match(composeCatalogueText(), /engine\.code-aster\.tension.*async.*runChainAsync/);

  const runEngine = mockEngine({ "code-aster:tension": asterPass });
  const chat = async () => ({ ok: true, text: JSON.stringify({
    summary: "engine tension bar", steps: [asterStep()], questions: [], assumptions: [],
  }) });
  const planned = await planChain({ brief: "tension bar on the engine", chat, runEngine });
  assert.equal(planned.ok, true, JSON.stringify(planned));
  assert.equal(planned.result.verdict, "PASS");
  assert.equal(runEngine.calls.length, 1);
});
