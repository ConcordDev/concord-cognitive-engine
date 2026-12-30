// Catalogue coverage pin: every registry solver is either taught by a
// planner catalogue family (declared in its `solvers`, guide + example) or
// named in DIRECT_CALL_EXCEPTIONS. Before this pass: 12 families taught
// 21/134 graph-capable solvers counted via index.js, 113 untaught
// (2026-12-20 inventory; bracket.plate was domain-only, surface 168).
// Now one count everywhere: 173 = 140 graph-capable (138 taught + the
// graph-only engineering.tolerance-stack / engineering.calc-sheet, read
// from props.toleranceStack / props.calcSheet) + 33 direct.
// A new solver with no family and no named exception fails here; the two
// engineering solvers above are the only named graph-only exceptions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FAMILIES, taughtSolverIds, DIRECT_CALL_EXCEPTIONS, selectFamilies } from "../lib/conkay/build/catalogue.js";
import { catalogueCount, BEFORE } from "../lib/conkay/build/catalogue-count.js";
import { checkPlan, planBuild } from "../lib/conkay/build/planner.js";
import { openDesign, listSolvers } from "../lib/conkay/index.js";
import { getSolver } from "../lib/conkay/physics/registry.js";

const isDirect = (id) => /^\(\)\s*=>\s*\[\]/.test(String(getSolver(id).targets).trim());

test("every graph solver is taught, a named exception, or named graph-only; counts at source", () => {
  const c = catalogueCount();
  assert.equal(BEFORE.taught, 21);
  assert.equal(c.registrySolvers, 173);
  assert.equal(c.graphCapable, 140);
  assert.equal(c.directCall, 33);
  assert.equal(c.families, 27);
  assert.equal(c.taught, 138);
  assert.equal(c.taughtUnique, 138, "no solver taught by two families");
  const graphOnly = ["engineering.calc-sheet", "engineering.tolerance-stack"];
  assert.deepEqual([...c.untaughtGraph].sort(), graphOnly,
    "only the props.calcSheet / props.toleranceStack solvers are untaught graph solvers");
  assert.deepEqual([...c.unaccounted].sort(), graphOnly,
    "every other solver taught or named exception");
  const taught = new Set(taughtSolverIds());
  const exceptions = new Set(DIRECT_CALL_EXCEPTIONS.map((e) => e.id));
  for (const s of listSolvers()) {
    if (isDirect(s.id)) assert.ok(exceptions.has(s.id) && !taught.has(s.id), `${s.id}: direct-call must be a named exception, not taught`);
    else if (graphOnly.includes(s.id)) assert.ok(!taught.has(s.id) && !exceptions.has(s.id), `${s.id}: graph-only, not taught or a direct exception`);
    else assert.ok(taught.has(s.id) && !exceptions.has(s.id), `${s.id}: graph solver must be taught`);
  }
  for (const e of DIRECT_CALL_EXCEPTIONS) assert.ok(e.reason?.length > 10, `${e.id}: exception needs a reason`);
});

test("every family example compiles; declared solvers compute or are named exceptions", () => {
  let computed = 0, excepted = 0;
  for (const f of FAMILIES) {
    assert.ok(f.solvers?.length, `${f.id}: declares solvers`);
    assert.ok(f.guide?.length && f.example, `${f.id}: guide + example`);
    assert.ok(f.always || f.keywords, `${f.id}: selectable`);
    for (const id of Object.keys(f.exceptions || {})) {
      assert.ok(f.solvers.includes(id), `${f.id}: exception ${id} is a declared solver`);
      assert.ok(f.exceptions[id].length > 10, `${f.id}: exception ${id} needs a reason`);
    }
    const c = checkPlan({ design: { id: f.id, name: f.id }, ...structuredClone(f.example) });
    assert.equal(c.ok, true, `${f.id} example compiles: ${JSON.stringify(c.errors)}`);
    const results = openDesign(c.ir).session.results().filter(Boolean);
    for (const id of f.solvers) {
      const env = results.filter((e) => e.solver.id === id);
      const didCompute = env.some((e) => ["PASS", "FAIL", "WARN"].includes(e.status));
      if (didCompute) computed += 1;
      else {
        excepted += 1;
        assert.ok(f.exceptions?.[id], `${f.id}: ${id} did not compute on the example (${env.map((e) => `${e.status} ${e.reason || e.error || ""}`).join("; ") || "not targeted"}) and is not a named exception`);
      }
    }
  }
  assert.equal(computed + excepted, 138);
  assert.ok(computed >= 100, `most taught solvers compute on their family example (got ${computed})`);
});

test("domain briefs select their families; planner prompt carries the teaching", async () => {
  const ids = (t) => selectFamilies(t).map((f) => f.id);
  assert.ok(ids("a humanoid robot gait with joint torque limits").includes("robotics"));
  assert.ok(ids("car top speed, gearing and tyre load index").includes("vehicle-performance"));
  assert.ok(ids("glass fibre composite modulus and CTE").includes("materials-formulation"));
  assert.ok(ids("bolted joint fatigue and galvanic corrosion outdoors").includes("durability-process"));
  assert.ok(ids("safety case single failure redundancy").includes("safety-requirements"));
  assert.deepEqual(ids("a pickling brine with 2 oz salt per quart"), ["parts", "mixture"]);

  let system = "";
  const chat = async (messages) => {
    system = messages[0].content;
    return { ok: true, text: JSON.stringify({ summary: "robot", ir: { design: { id: "r", name: "r" },
      nodes: [{ id: "BOT", kind: "Assembly", name: "bot", props: { walk: { stanceWidth: 0.2, footWidth: 0.12, massKg: 40 } } }], edges: [] },
      lookups: [], questions: [], assumptions: [] }) };
  };
  const r = await planBuild({ brief: "a humanoid robot that walks, 40 kg", chat });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(system, /Solvers this teaches: robotics\.limb-torque/);
  assert.match(system, /raw SI numbers/);
  assert.match(system, /Direct-call solvers \(math\/UQ\/surrogate\/props\) are reachable via solve\.direct/);
  assert.match(system, /never author design-graph props for a direct solver/);
});
