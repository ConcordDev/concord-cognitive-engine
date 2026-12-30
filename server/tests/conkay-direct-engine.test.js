// Pins: solve.direct route for the 33 direct-call solvers, typed port
// schemas, dimension-typed chain joins, and declared engine tiers with
// honest availability (manifest counted at source; unwired tiers are
// NOT_COMPUTED regardless of binaries, planner text routes around).
import { test } from "node:test";
import assert from "node:assert/strict";
import "../lib/conkay/index.js"; // registers solvers
// bracket.plate registers via index.js — registry is 173 on every path
// (incl. graph-only engineering.calc-sheet / engineering.tolerance-stack,
// read from props.calcSheet / props.toleranceStack).
import { solveDirect, directCatalogue, directSchema, DIRECT_SCHEMAS } from "../lib/conkay/compose/direct.js";
import { runChain, validateChain, solverCatalogue, composeCatalogueText, CHECKS } from "../lib/conkay/compose/chain.js";
import { listTieredSolvers, engineAvailability, selectTier, ENGINE_TIERS, ENGINE_TIER_EXCEPTIONS } from "../lib/conkay/select.js";
import registerConkayDesignActions from "../domains/conkay-design.js";

test("inventory counted at source: 33 direct, 0 unreachable, catalogue reachability honest", () => {
  const d = directCatalogue();
  assert.equal(d.total, 33);
  assert.deepEqual(d.unreachable, []);
  assert.equal(Object.keys(DIRECT_SCHEMAS).length, 33);
  const c = solverCatalogue();
  assert.equal(c.counts.direct, 33);
  assert.equal(c.counts.unreachableDirect, 0);
  assert.equal(c.counts.direct + c.counts.plannerTaught + c.counts.graph, c.counts.total);
  assert.equal(c.counts.total, 173);
  assert.equal(c.counts.plannerTaught, 138); // taughtSolverIds at source, not the stale hardcoded 21
  assert.equal(c.counts.graph, 2); // graph-capable but untaught
  assert.deepEqual(
    c.solvers.filter((s) => s.reachability === "graph").map((s) => s.id).sort(),
    ["engineering.calc-sheet", "engineering.tolerance-stack"],
    "props.calcSheet / props.toleranceStack solvers are the only untaught graph solvers");
  assert.equal(c.counts.graphCapable, 140);
  assert.equal(c.counts.chainableChecks, 21); // 8 base + 8 props + von-mises + gci + 3 async engine checks
  for (const s of c.solvers) assert.ok(["direct", "planner-taught", "graph"].includes(s.reachability), s.id);
  assert.ok(!JSON.stringify(c).includes("graph-or-direct"));
  assert.ok(!c.note.includes("no graph/API route yet"));
});

test("every direct schema is typed and merged with its registry descriptor", () => {
  for (const id of Object.keys(DIRECT_SCHEMAS)) {
    const s = directSchema(id);
    assert.ok(s, id);
    assert.ok(s.targets.length >= 1, id);
    assert.ok(s.method && s.fidelity.startsWith("L"), id);
    assert.ok(s.inputs.length >= 1 && s.outputs.length >= 1, id);
    for (const p of [...s.inputs, ...s.outputs]) {
      assert.ok(p.name && p.type, `${id}.${p.name}`);
      if (p.type === "quantity") assert.ok(p.dim && p.unit, `${id}.${p.name}`);
    }
  }
});

test("solve.direct runs a direct solver through the envelope (manufactured system)", async () => {
  const r = await solveDirect({ solver: "math.linsolve", target: "solve", inputs: { A: [[2, 1], [1, 3]], b: [5, 5] } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.result.status, "PASS");
  assert.deepEqual(r.result.outputs.x, [2, 1]); // b = A·[2,1] by hand
  assert.equal(r.result.solver.id, "math.linsolve");
});

test("solve.direct quantity ports convert to SI and refuse wrong dimensions", async () => {
  const r = await solveDirect({ solver: "props.material", target: "yieldStrength",
    inputs: { material: "steel-a36", temperature: "500 °C" } });
  assert.equal(r.result.status, "PASS");
  assert.equal(r.result.outputs.yieldStrength.value, 195e6); // EN 1993-1-2 ky=0.78 at 500 °C
  assert.equal(r.plugs.find((p) => p.port === "temperature").si, 773.15);
  const bad = await solveDirect({ solver: "props.material", target: "E",
    inputs: { material: "steel-a36", temperature: "5 kg" } });
  assert.equal(bad.ok, false);
  assert.match(bad.errors.join(" "), /expected a temperature/);
});

test("solve.direct gates: unknown solver/target/input refused, missing inputs are questions", async () => {
  assert.equal((await solveDirect({ solver: "nope", target: "x", inputs: {} })).error, "solver_unknown");
  assert.equal((await solveDirect({ solver: "mass.part", target: "x", inputs: {} })).error, "solver_unknown");
  assert.equal((await solveDirect({ solver: "math.linsolve", target: "nope", inputs: { A: [[1]] } })).error, "target_unknown");
  const unknownInput = await solveDirect({ solver: "math.linsolve", target: "det", inputs: { A: [[2]], bogus: 1 } });
  assert.equal(unknownInput.error, "inputs_invalid");
  assert.match(unknownInput.errors.join(" "), /no input port "bogus".*refused, not ignored/);
  const missing = await solveDirect({ solver: "props.material", target: "E", inputs: {} });
  assert.equal(missing.error, "missing_inputs");
  assert.ok(missing.questions.some((q) => q.port === "material"));
  const wrongType = await solveDirect({ solver: "math.linsolve", target: "det", inputs: { A: "not-a-matrix" } });
  assert.equal(wrongType.error, "inputs_invalid");
});

test("engine targets and unwired engine tiers are labelled NOT_COMPUTED, fast path beside", async () => {
  const qr = await solveDirect({ solver: "math.linsolve", target: "qr", inputs: { A: [[1, 0], [0, 1]], b: [1, 1] } });
  assert.equal(qr.ok, true);
  assert.equal(qr.result.status, "NOT_COMPUTED");
  assert.match(qr.result.reason, /requires_engine_tier:lapack-petsc/);
  // Asking for the declared L4 petsc tier: NOT_COMPUTED engine_unavailable
  // with the labelled JS-tier outputs beside it, never as the engine result.
  const top = await solveDirect({ solver: "math.linsolve", target: "solve", tier: 4,
    inputs: { A: [[2, 1], [1, 3]], b: [5, 5] } });
  assert.equal(top.result.status, "NOT_COMPUTED");
  assert.equal(top.result.reason, "engine_unavailable:petsc");
  assert.deepEqual(top.result.outputs.x, [2, 1]);
  assert.equal(top.result.solver.fidelity, "L3");
  assert.equal(top.result.solver.screening, true);
});

test("dimension-typed direct solvers join compose chains as checks with typed plugs", () => {
  const r = runChain([
    { id: "y", check: "props.material.yieldStrength", material: "steel-a36", inputs: { temperature: "20 °C" } },
    { id: "bend", check: "structural.plate-bending", material: "steel-a36",
      inputs: { load: "500 N", span: "100 mm", width: "100 mm", thickness: "10 mm", yield: { from: "y.value" } } },
    { id: "vm", check: "structural.von-mises", material: "steel-a36",
      inputs: { stress: [[100e6, 0, 0], [0, 0, 0], [0, 0, 0]] } },
    { id: "gci", check: "verify.mesh-convergence",
      inputs: { solutions: [1.01, 1.04, 1.16], refinementRatio: 2, tolerance: 0.05 } },
  ]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.verdict, "PASS");
  assert.ok(r.trace.some((t) => t.startsWith("bend.yield ← y.value")), r.trace.join(";"));
  assert.equal(r.steps.find((s) => s.id === "vm").outputs.vonMises.si, 100e6);
  assert.ok(r.steps.find((s) => s.id === "gci").outputs.gciFine.si < 0.05);
  // A quantity plug into an array port is refused, not converted.
  const bad = validateChain([
    { id: "plate", check: "geometry.plate-mass", material: "steel-a36",
      inputs: { length: "200 mm", width: "100 mm", thickness: "6 mm" } },
    { id: "vm", check: "structural.von-mises", inputs: { stress: { from: "plate.mass" } } },
  ]);
  assert.equal(bad.ok, false);
  assert.match(bad.errors.join(" "), /incompatible plug.*array literal/);
  for (const id of ["props.material.E", "props.material.density", "structural.von-mises", "verify.mesh-convergence"]) {
    assert.ok(CHECKS[id], id);
  }
});

test("engine tiers declared in select.js with honest availability", () => {
  const rows = listTieredSolvers().filter((r) => r.engineDependent);
  assert.equal(rows.length, 15); // was 0 at inventory
  assert.equal(ENGINE_TIERS.length, 15);
  const fea = rows.find((r) => r.id === "fea.solid3d");
  const feaTier = fea.tiers.find((t) => t.engineId === "calculix");
  assert.equal(feaTier.manifested, true);
  assert.equal(feaTier.wired, true);
  if (!feaTier.available) assert.equal(feaTier.reason, "engine_unavailable:calculix");
  const chem = rows.find((r) => r.id === "chem.equilibrium");
  const chemTier = chem.tiers.find((t) => t.engineId === "cantera");
  assert.equal(chemTier.manifested, true); // cantera manifest entry landed (nextgen Lane D, 2026-12-20)
  if (!chemTier.available) assert.equal(chemTier.reason, "engine_unavailable:cantera");
  const linsolveTop = rows.find((r) => r.id === "math.linsolve").tiers.find((t) => t.tier === 4);
  assert.equal(linsolveTop.wired, false);
  assert.equal(linsolveTop.available, false); // unwired: unavailable even if a binary appears
  assert.equal(selectTier("math.eigen", 4).topTierBlocked.reason, "engine_unavailable:petsc");
  assert.ok(ENGINE_TIER_EXCEPTIONS.length >= 16);
  assert.ok(ENGINE_TIER_EXCEPTIONS.some((e) => e.solverId === "math.pde-fem" && e.engine === "fenicsx"));
});

test("catalogue/planner availability: manifest counted, NOT_COMPUTED labelled, routes around", () => {
  const engines = engineAvailability();
  assert.equal(engines.total, 81); // 79 + occ + cantera (nextgen Lane D, 2026-12-20)
  assert.equal(engines.present + engines.absent, 81);
  assert.match(engines.note, new RegExp(`${engines.present}/81`));
  assert.match(engines.note, /NOT_COMPUTED engine_unavailable/);
  assert.match(engines.note, /route around/);
  const c = solverCatalogue();
  assert.equal(c.engines.total, 81);
  assert.equal(c.counts.engineDependent, 15);
  assert.match(c.note, /solve\.direct/);
  const text = composeCatalogueText();
  assert.match(text, /Direct-call solvers \(33:/);
  assert.match(text, /NOT_COMPUTED \(not checked\)/);
  assert.match(text, /never plan a result that needs an absent engine/);
  assert.match(text, /props\.material\.yieldStrength/);
});

test("lens action solve.direct: same no-sign-in gate as compose, envelope result", async () => {
  const actions = {};
  registerConkayDesignActions((domain, name, fn) => { actions[`${domain}.${name}`] = fn; });
  const r = await actions["conkay_design.solve.direct"]({}, null,
    { solver: "math.roots", target: "brent", inputs: { coefficients: [1, 0, -2], bracket: [0, 2] } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.result.status, "PASS");
  assert.ok(Math.abs(r.result.outputs.root - Math.SQRT2) < 1e-9);
  const noSolver = await actions["conkay_design.solve.direct"]({}, null, {});
  assert.equal(noSolver.ok, false);
  const solvers = await actions["conkay_design.solvers"]({}, null, {});
  assert.equal(solvers.result.catalogue.counts.direct, 33);
});

test("compose/solve.direct refusals survive the lensRun envelope shape (message + result)", async () => {
  const actions = {};
  registerConkayDesignActions((domain, name, fn) => { actions[`${domain}.${name}`] = fn; });
  // Missing inputs -> questions; incompatible plug -> errors. Both must
  // ride message + result:{errors,questions}, the fields lensRun keeps.
  const missing = await actions["conkay_design.compose"]({}, null,
    { steps: [{ id: "b", check: "structural.plate-bending", inputs: { load: "5 kN" } }] });
  assert.equal(missing.ok, false);
  assert.equal(missing.error, "missing_inputs");
  assert.ok(missing.questions.length >= 3);
  assert.deepEqual(missing.result.questions, missing.questions);
  assert.match(missing.message, /What is span/);
  const badPlug = await actions["conkay_design.compose"]({}, null, { steps: [
    { id: "plate", check: "geometry.plate-mass", material: "steel-a36",
      inputs: { length: "200 mm", width: "100 mm", thickness: "6 mm" } },
    { id: "bend", check: "structural.plate-bending", material: "steel-a36",
      inputs: { load: { from: "plate.mass" }, span: "100 mm", width: "100 mm", thickness: "6 mm" } },
  ] });
  assert.equal(badPlug.ok, false);
  assert.match(badPlug.result.errors.join(" "), /incompatible plug/);
  assert.match(badPlug.message, /incompatible plug/);
  const directMissing = await actions["conkay_design.solve.direct"]({}, null,
    { solver: "props.material", target: "E", inputs: {} });
  assert.equal(directMissing.ok, false);
  assert.ok(directMissing.result.questions.some((q) => q.port === "material"));
  assert.match(directMissing.message, /material/);
});
