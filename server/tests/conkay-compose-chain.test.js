import { test } from "node:test";
import assert from "node:assert/strict";
import { validateChain, runChain, planChain, solverCatalogue, CHECKS } from "../lib/conkay/compose/chain.js";
import "../lib/conkay/index.js"; // registers solvers for catalogue

const bracketChain = (load = "500 N") => [
  { id: "plate", check: "geometry.plate-mass", material: "steel-a36",
    inputs: { length: "200 mm", width: "100 mm", thickness: "10 mm", holes: 4, holeDiameter: "10 mm" } },
  { id: "cost", check: "cost.material", material: "steel-a36", inputs: { mass: { from: "plate.mass" } } },
  { id: "bend", check: "structural.plate-bending", material: "steel-a36",
    inputs: { load, span: "100 mm", width: "100 mm", thickness: "10 mm" } },
  { id: "bolts", check: "joint.bolt-shear", material: "astm-a325",
    inputs: { load, boltDiameter: "10 mm", bolts: 4 } },
  { id: "heat", check: "thermal.conduction",
    inputs: { thickness: "10 mm", area: { from: "plate.area" }, conductivity: "50 W/(m·K)", hotTemperature: "400 K", coldTemperature: "300 K" } },
  { id: "fatigue", check: "fatigue.paris",
    inputs: { stressRange: { from: "bend.maxStress" }, parisC: { value: 6.9e-12, source: "test fixture, MPa√m basis" },
      parisM: 3, initialCrack: "1 mm", finalCrack: "5 mm", requiredCycles: 1000 } },
];

test("complex multi-solver chain: plugs traced end-to-end, verdict gated", () => {
  const r = runChain(bracketChain());
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.order, ["plate", "cost", "bend", "bolts", "heat", "fatigue"]);
  const plate = r.steps.find((s) => s.id === "plate");
  assert.ok(Math.abs(plate.outputs.mass.si - 1.545) < 0.01, plate.outputs.mass.display);
  // provenance: cost.mass plugged from plate.mass, heat.area from plate.area, fatigue stress from bend
  assert.ok(r.trace.some((t) => t.startsWith("cost.mass ← plate.mass")), r.trace.join(";"));
  assert.ok(r.trace.some((t) => t.startsWith("heat.area ← plate.area")));
  assert.ok(r.trace.some((t) => t.startsWith("fatigue.stressRange ← bend.maxStress")));
  assert.ok(r.trace.some((t) => t.includes("material:steel-a36")));
  for (const s of r.steps) assert.equal(s.status, "PASS", `${s.id}: ${s.reason || ""}`);
  assert.equal(r.verdict, "PASS");
});

test("failed step outputs do not plug downstream", () => {
  const r = runChain(bracketChain("5000 N")); // bending fails at 10mm/100mm span? stress 300MPa > yield
  const bend = r.steps.find((s) => s.id === "bend");
  const fatigue = r.steps.find((s) => s.id === "fatigue");
  if (bend.status === "FAIL") {
    assert.equal(fatigue.status, "NOT_COMPUTED");
    assert.match(fatigue.reason, /failed step|ended FAIL/);
  }
  assert.notEqual(r.verdict, "PASS");
});

test("incompatible plug refused, not converted", () => {
  const v = validateChain([
    { id: "plate", check: "geometry.plate-mass", material: "steel-a36", inputs: { length: "200 mm", width: "100 mm", thickness: "6 mm" } },
    { id: "bend", check: "structural.plate-bending", material: "steel-a36",
      inputs: { load: { from: "plate.mass" }, span: "100 mm", width: "100 mm", thickness: "6 mm" } },
  ]);
  assert.equal(v.ok, false);
  assert.match(v.errors.join(" "), /incompatible plug.*mass.*force/);
});

test("bare numbers, cycles, unknown ports refused; missing inputs are questions", () => {
  const bare = validateChain([{ id: "b", check: "structural.plate-bending", material: "steel-a36",
    inputs: { load: 5000, span: "100 mm", width: "100 mm", thickness: "6 mm" } }]);
  assert.match(bare.errors.join(" "), /bare number 5000.*no unit/);
  const cycle = validateChain([
    { id: "a", check: "cost.material", inputs: { mass: { from: "b.cost" }, pricePerKg: "1 USD/kg" } },
    { id: "b", check: "cost.material", inputs: { mass: { from: "a.cost" }, pricePerKg: "1 USD/kg" } },
  ]);
  assert.match(cycle.errors.join(" "), /incompatible|cycle/);
  const missing = runChain([{ id: "b", check: "structural.plate-bending", inputs: { load: "5 kN" } }]);
  assert.equal(missing.ok, false);
  assert.equal(missing.error, "missing_inputs");
  assert.ok(missing.questions.length >= 3);
});

test("unit conversion on plugs and literals (kN, inches, MPa)", () => {
  const r = runChain([
    { id: "bend", check: "structural.plate-bending", material: "steel-a36",
      inputs: { load: "0.5 kN", span: "4 in", width: "100 mm", thickness: "10 mm" } },
  ]);
  assert.equal(r.ok, true);
  const load = r.steps[0].inputs.find((i) => i.port === "load");
  assert.equal(load.si, 500);
});

test("mock planner composes, repairs a bad plug, runs real solvers", async () => {
  let calls = 0;
  const chat = async () => {
    calls++;
    if (calls === 1) {return { ok: true, text: JSON.stringify({ summary: "bad plug", steps: [
      { id: "plate", check: "geometry.plate-mass", material: "steel-a36", inputs: { length: "200 mm", width: "100 mm", thickness: "10 mm" } },
      { id: "cost", check: "cost.material", material: "steel-a36", inputs: { mass: { from: "plate.volume" } } },
    ] }) };}
    return { ok: true, text: JSON.stringify({ summary: "plate + cost", steps: [
      { id: "plate", check: "geometry.plate-mass", material: "steel-a36", inputs: { length: "200 mm", width: "100 mm", thickness: "10 mm" } },
      { id: "cost", check: "cost.material", material: "steel-a36", inputs: { mass: { from: "plate.mass" } } },
    ] }) };
  };
  const r = await planChain({ brief: "steel plate mass and cost", chat });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.attempts, 2);
  assert.equal(r.result.verdict, "PASS");
});

test("catalogue exposes registry honestly with chainable ports", () => {
  const c = solverCatalogue();
  assert.equal(c.total, 173);
  assert.equal(c.counts.plannerTaught, 138);
  assert.equal(c.counts.direct, 33);
  assert.equal(c.counts.graphCapable, 140);
  assert.equal(c.counts.graph, 2); // graph-only, not planner-taught
  assert.deepEqual(
    c.solvers.filter((s) => s.reachability === "graph").map((s) => s.id).sort(),
    ["engineering.calc-sheet", "engineering.tolerance-stack"],
    "props.calcSheet / props.toleranceStack solvers are the only untaught graph solvers");
  assert.equal(c.chainable.length, 21); // 18 sync + 3 async engine checks
  assert.ok(c.families.includes("bolted-joint"));
  for (const ch of c.chainable) for (const p of [...ch.inputs, ...ch.outputs]) assert.ok(p.dim && p.unit);
  assert.ok(Object.keys(CHECKS).includes("fatigue.paris"));
});

test("complex multi-domain chain brains-off: material props direct + structural + thermal + fatigue + cost plugs traced", () => {
  // No chat/planner anywhere: every number is a stated input, a material
  // table value (props.material direct checks), or a typed plug.
  const r = runChain([
    { id: "yield", check: "props.material.yieldStrength", material: "steel-a36", inputs: { temperature: "20 °C" } },
    { id: "young", check: "props.material.E", material: "steel-a36", inputs: { temperature: "20 °C" } },
    { id: "rho", check: "props.material.density", material: "steel-a36", inputs: { temperature: "20 °C" } },
    { id: "kcond", check: "props.material.thermalConductivity", material: "steel-a36", inputs: { temperature: "20 °C" } },
    { id: "plate", check: "geometry.plate-mass", material: "steel-a36",
      inputs: { length: "200 mm", width: "100 mm", thickness: "10 mm", holes: 4, holeDiameter: "10 mm",
        density: { from: "rho.value" } } },
    { id: "cost", check: "cost.material", material: "steel-a36", inputs: { mass: { from: "plate.mass" } } },
    { id: "bend", check: "structural.plate-bending",
      inputs: { load: "2000 N", span: "150 mm", width: "100 mm", thickness: "10 mm",
        yield: { from: "yield.value" }, youngsModulus: { from: "young.value" } } },
    { id: "buckle", check: "structural.buckling",
      inputs: { load: { from: "plate.weight" }, length: "200 mm", width: "100 mm", thickness: "10 mm",
        youngsModulus: { from: "young.value" } } },
    { id: "bolts", check: "joint.bolt-shear", material: "steel-a36",
      inputs: { load: "2000 N", boltDiameter: "10 mm", bolts: 4 } },
    { id: "vm", check: "structural.von-mises",
      inputs: { stress: [[100e6, 0, 0], [0, 0, 0], [0, 0, 0]], yield: { from: "yield.value" } } },
    { id: "fatigue", check: "fatigue.paris",
      inputs: { stressRange: { from: "bend.maxStress" }, parisC: { value: 6.9e-12, source: "test fixture, MPa√m basis" },
        parisM: 3, initialCrack: "1 mm", finalCrack: "5 mm", requiredCycles: 1000 } },
    { id: "heat", check: "thermal.conduction",
      inputs: { thickness: "10 mm", area: { from: "plate.area" }, conductivity: { from: "kcond.value" },
        hotTemperature: "400 K", coldTemperature: "300 K" } },
    { id: "gci", check: "verify.mesh-convergence",
      inputs: { solutions: [1.01, 1.04, 1.16], refinementRatio: 2, tolerance: 0.05 } },
  ]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.verdict, "PASS", JSON.stringify(r.steps.map((s) => [s.id, s.status, s.reason])));
  for (const plug of ["plate.density ← rho.value", "cost.mass ← plate.mass", "bend.yield ← yield.value",
    "bend.youngsModulus ← young.value", "buckle.load ← plate.weight", "vm.yield ← yield.value",
    "fatigue.stressRange ← bend.maxStress", "heat.area ← plate.area", "heat.conductivity ← kcond.value"]) {
    assert.ok(r.trace.some((t) => t.startsWith(plug)), `${plug} in ${r.trace.join("; ")}`);
  }
  const bend = r.steps.find((s) => s.id === "bend");
  // Hand check: sigma = 6PL/(bt^2) = 6*2000*0.15/(0.1*0.01^2) = 180 MPa.
  assert.ok(Math.abs(bend.outputs.maxStress.si - 180e6) < 1e6, bend.outputs.maxStress.display);
  const plate = r.steps.find((s) => s.id === "plate");
  const cost = r.steps.find((s) => s.id === "cost");
  assert.ok(cost.outputs.cost.si > 0 && plate.outputs.mass.si > 1.4 && plate.outputs.mass.si < 1.7);
  assert.ok(r.steps.find((s) => s.id === "fatigue").outputs.cycles.si > 1000);
  assert.ok(r.steps.find((s) => s.id === "heat").outputs.heatFlow.si > 0);
});

test("a check returning NaN outputs is NOT_COMPUTED, never PASS (conduction, material without conductivity)", () => {
  const r = runChain([
    { id: "heat", check: "thermal.conduction", material: "steel-a36",
      inputs: { thickness: "10 mm", area: "0.02 m2", hotTemperature: "400 K", coldTemperature: "300 K" } },
  ]);
  assert.equal(r.ok, true);
  assert.equal(r.steps[0].status, "NOT_COMPUTED");
  assert.match(r.steps[0].reason, /no finite heatFlow/);
  assert.equal(r.verdict, "NOT_COMPUTED");
});
