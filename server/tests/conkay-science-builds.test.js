// Science engines inside builds. With the engines installed (CONKAY_ENGINE_PYBAMM_BIN,
// CONKAY_ENGINE_PHREEQC_BIN, CONKAY_ENGINE_RDKIT_BIN) the numbers are checked against
// published values; without them the build says it was not computed.
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { checkBuild, saveBuild, makePackForBuild } from "../lib/conkay/build/index.js";
import { up as migrate518 } from "../migrations/518_conkay_builds.js";
import { up as migrate543 } from "../migrations/543_conkay_build_measurements.js";
import { explain, correct, listPredictions } from "../lib/conkay/build/learn.js";
import { solveSettled } from "../lib/conkay/build/uncertainty.js";
import { selectFamilies, catalogueText } from "../lib/conkay/build/catalogue.js";
import { engineReachable, SALT_NAMES } from "../lib/conkay/physics/solvers/science-engines.js";

const need = (id) => (engineReachable(id) ? false : `${id} is not installed here`);
const near = (a, b, rel, msg = "") => assert.ok(Math.abs(a - b) <= rel * Math.abs(b), `${msg} ${a} vs ${b}`);
const build = (props, name = "thing") => ({ design: { id: "d", name }, nodes: [{ id: "N", kind: "Part", name, props }], edges: [] });
const run = async (props) => { const r = await solveSettled(build(props)); assert.ok(r.ok, JSON.stringify(r.errors)); return (sid) => r.engine.results().find((e) => e.solver.id === sid); };
const pack = (more = {}) => ({ batteryPack: { cell: "lg-m50", series: 10, parallel: 4, power: "140 W", ambient: "25 °C", ...more } });
const water = (solutes, more = {}) => ({ waterChemistry: { volume: "1 L", temperature: "25 °C", solutes, ...more } });

test("a bad request is refused in words, before any engine runs", async () => {
  for (const [props, sid, re] of [
    [pack({ cell: "mystery" }), "battery.pack", /must be one of lg-m50/],
    [pack({ series: 2.5 }), "battery.pack", /whole numbers/],
    [pack({ power: "5 kg" }), "battery.pack", /power/],
    [pack({ health: 2 }), "battery.pack", /health/],
    [water([{ salt: "kryptonite", mass: "1 g" }]), "chem.water", /not a solute/],
    [water([{ salt: "NaCl" }]), "chem.water", /how much/],
    [water([]), "chem.water", /at least one salt/],
    [{ engineRun: { engine: "nope", op: "x" } }, "engine.run", /no engine called/],
    [{ engineRun: { engine: "rdkit", op: "synthesise" } }, "engine.run", /has no operation/],
  ]) { const e = (await run(props))(sid); assert.equal(e.status, "NOT_COMPUTED"); assert.match(e.reason, re); }
});

test("an engine that is not here is a gap in the report, never a pass", { skip: engineReachable("pybamm") && "PyBaMM is installed here" }, async () => {
  const r = await checkBuild(build(pack()), { text: "" });
  assert.notEqual(r.report.verdict, "passes_checked");
  assert.ok(r.report.gaps.some((g) => /not installed/.test(g.reason)), JSON.stringify(r.report.gaps));
});

test("the planner is offered the checks a brief needs", () => {
  const ids = (t) => selectFamilies(t).map((f) => f.id);
  assert.ok(ids("an e-bike battery from 21700 cells").includes("battery"));
  assert.ok(ids("hydroponic nutrient tank with pH 6").includes("water-chemistry"));
  assert.ok(ids("a protein docking screen").includes("science-engine"));
  const text = catalogueText(selectFamilies("a protein docking screen for a molecule"));
  assert.match(text, engineReachable("rdkit") ? /rdkit descriptors/ : /None of these engines is installed|Ready here/);
});

test("one LG M50 cell's share gives its rated 5 Ah, and barely warms", { skip: need("pybamm") }, async () => {
  const e = (await run(pack()))("battery.pack"); // 3.5 W a cell
  assert.equal(e.status, "PASS", e.reason);
  near(e.outputs.runtime.value / 3600, 5.36, 0.02, "hours");
  near(e.outputs.energyDelivered.value, 40 * 18.2, 0.05, "Wh: LG rates the cell at 18.2 Wh");
  assert.ok(e.outputs.cellTemperaturePeak.value - 298.15 < 5);
});

test("asked for too much, the pack fails on current and heat; asked to last too long, on runtime", { skip: need("pybamm") }, async () => {
  const hot = (await run(pack({ power: "1040 W" })))("battery.pack"); // 26 W a cell
  assert.equal(hot.status, "FAIL");
  assert.ok(["current", "warms"].every((w) => hot.margins.some((m) => m.check.includes(w) && m.demand > m.capacity)), JSON.stringify(hot.margins));
  assert.equal((await run(pack({ minRuntime: { value: "8 h", source: "the person" } })))("battery.pack").status, "FAIL");
});

test("a pack that ran short: tired cells are found, and correcting them gives the measured time", { skip: need("pybamm") }, async () => {
  const ir = build(pack(), "pack"), of = async (x) => { const r = await solveSettled(x); return listPredictions(r.graph, r.engine.results()).find((p) => p.id.endsWith("|runtime")); };
  const tired = structuredClone(ir); tired.nodes[0].props.batteryPack.health = 0.8;
  const want = (await of(tired)).value, p = await of(ir);
  const f = await explain(ir, { id: p.id, measured: `${want} s` });
  assert.equal(f.agrees, false);
  const c = f.causes.find((x) => x.kind === "setting");
  near(c.factor, 0.8, 0.01, "capacity left");
  assert.match(c.text, /less than new/);
  const fixed = correct(ir, c, "measured");
  assert.ok(fixed.ok, JSON.stringify(fixed));
  near((await of(fixed.ir)).value, want, 0.01);
});

test("a cell temperature is compared by how much it warmed, not in kelvin", { skip: need("pybamm") }, async () => {
  const ir = build(pack({ power: "600 W" }), "pack"), r = await solveSettled(ir);
  const p = listPredictions(r.graph, r.engine.results()).find((x) => x.id.endsWith("|cellTemperaturePeak"));
  const f = await explain(ir, { id: p.id, measured: `${p.value - 273.15 + 15} °C` });
  assert.equal(f.agrees, false, f.headline);
  assert.equal((await explain(ir, { id: p.id, measured: "20 °C" })).error, "bad_measurement");
});

test("the parts list says what to buy for a pack and a tank", async () => {
  const ir = build({ ...pack(), ...water([{ salt: "NaCl", mass: "5 g" }]) }, "rig");
  const db = new Database(":memory:"); migrate518(db); migrate543(db);
  const ran = await checkBuild(ir, { text: "", settle: false });
  const id = saveBuild(db, { userId: "u", brief: "", answers: [], result: { ok: true, summary: "a rig", ir, plan: { questions: [], assumptions: [], sources: [] }, report: ran.report } });
  const m = await makePackForBuild(db, { id, userId: "u" });
  assert.ok(m.ok, JSON.stringify(m));
  assert.equal(m.pack.parts.find((p) => /LG M50/.test(p.name))?.qty, 40);
  assert.equal(m.pack.parts.find((p) => p.name === "NaCl")?.size, "5 g");
  assert.match(m.files.find((f) => /\.csv$/.test(f.name)).data, /LG M50/);
});

test("water: strong acid, baking soda and salt water give their textbook values", { skip: need("phreeqc") }, async () => {
  const of = async (s, more) => (await run(water(s, more)))("chem.water").outputs;
  near((await of([{ salt: "HCl", amount: "0.001 mol" }])).pH.value, 3.0, 0.01, "0.001 M HCl");
  near((await of([{ salt: "NaHCO3", amount: "0.01 mol" }])).pH.value, 8.3, 0.02, "baking soda");
  near((await of([{ salt: "NaCl", mass: "5.844 g" }])).conductivity.value, 10.67, 0.03, "0.1 M NaCl, mS/cm (CRC Handbook)");
});

test("water: a pH out of range and scale both fail the check", { skip: need("phreeqc") }, async () => {
  const lye = (await run(water([{ salt: "NaOH", mass: "0.4 g" }], { pH: { min: 5, max: 6.5, source: "test" } })))("chem.water");
  assert.equal(lye.status, "FAIL");
  const chalk = (await run(water([{ salt: "CaCl2", mass: "2 g" }, { salt: "Na2CO3", mass: "2 g" }], { noScale: true })))("chem.water");
  assert.equal(chalk.status, "FAIL");
  assert.ok(chalk.margins.some((m) => /limescale/.test(m.check) && m.demand > m.capacity), JSON.stringify(chalk.margins));
  assert.ok(SALT_NAMES.length > 20);
});

test("any installed engine can be a check with a stated limit", { skip: need("rdkit") }, async () => {
  const ask = (limits) => run({ engineRun: { engine: "rdkit", op: "descriptors", request: { smiles: "CCO" }, limits } }).then((f) => f("engine.run"));
  assert.equal((await ask([{ output: "molWt", max: 100, source: "test" }])).status, "PASS");
  assert.equal((await ask([{ output: "molWt", max: 40, source: "test" }])).status, "FAIL");
  assert.match((await ask([{ output: "colour", max: 1 }])).reason, /gives no number called/);
});
