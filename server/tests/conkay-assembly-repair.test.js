// Parts sit on their joints, loose parts are caught, and what the solvers find
// goes back to Kay until the design passes or she names what stops it.
// The model is a stub: its replies are the test's inputs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFromBrief, checkBuild, buildToolSummary } from "../lib/conkay/build/index.js";
import { boxGap } from "../lib/conkay/build/place.js";
import { weakerThan } from "../lib/conkay/build/repair.js";
import { solidRequest } from "../lib/conkay/geometry/solids.js";
import { framePoses } from "../lib/conkay/build/place.js";

const plate = (id, length, position, thickness = "6 mm") => ({ id, kind: "Part", name: id.toLowerCase(), material: "steel-a36", ...(position ? { position } : {}), geometry: { shape: "plate", length, width: "40 mm", thickness } });
const bracket = ({ fix = "fixed", t = "6 mm", load = "-392.4 N", fs = 2, extra = [], shift = 0 } = {}) => ({
  design: { id: "bracket", name: "wall bracket" },
  nodes: [
    { id: "ASM", kind: "Assembly", name: "bracket", props: { frameModel: {
      nodes: [{ id: "A", x: 0, y: 0, z: 0 }, { id: "B", x: "250 mm", y: 0, z: 0 }, { id: "C", x: 0, y: 0, z: "-200 mm" }],
      members: [{ id: "ARM_M", i: "A", j: "B", part: "ARM" }, { id: "LEG_M", i: "A", j: "C", part: "LEG" }, { id: "BRACE_M", i: "C", j: "B", part: "BRACE" }],
      supports: [{ node: "A", fix }, { node: "C", fix }],
      loadCases: [{ id: "tip", nodal: [{ node: "B", F: [0, 0, load] }] }],
      factorOfSafety: { value: fs, basis: "design rule" } } } },
    plate("ARM", "250 mm", { x: "125 mm", y: 0, z: `${shift} mm` }, t), plate("LEG", "200 mm", { x: 0, y: 0, z: `${shift - 100} mm` }, t), plate("BRACE", "320.16 mm", { x: "125 mm", y: 0, z: `${shift - 100} mm` }, t),
    ...extra,
  ],
  edges: ["ARM", "LEG", "BRACE", ...extra.map((e) => e.id)].map((to) => ({ from: "ASM", to, type: "CONTAINS" })),
});
const reply = (ir, more = {}) => ({ ok: true, text: JSON.stringify({ summary: "a wall bracket", ir, lookups: [], questions: [], assumptions: [], ...more }) });
const script = (...replies) => { const seen = []; const chat = async (m) => { seen.push(m.map((x) => x.content).join("\n")); return replies[Math.min(seen.length, replies.length) - 1]; }; return { chat, seen }; };
const none = async () => ({ ok: true, results: [] });
const run = (chat, o = {}) => buildFromBrief({ brief: "a wall bracket 250 mm out holding 40 kg at the tip", chat, lookup: none, settle: false, ...o });
const boundsOf = (mesh, id) => {
  const r = mesh.partRanges.find((p) => p.id === id), lo = [9, 9, 9], hi = [-9, -9, -9];
  for (let v = r.v0; v < r.v1; v++) for (let k = 0; k < 3; k++) { const q = mesh.positions[v * 3 + k]; lo[k] = Math.min(lo[k], q); hi[k] = Math.max(hi[k], q); }
  return { lo, hi };
};

test("a braced bracket is drawn standing up: the brace runs corner to corner, the leg is vertical", async () => {
  const r = await checkBuild(bracket(), { text: "40 kg 250 mm", plan: {} });
  assert.equal(r.report.verdict, "passes_checked", r.report.headline);
  assert.deepEqual(r.report.gaps, []);
  const brace = boundsOf(r.artifact, "BRACE"), leg = boundsOf(r.artifact, "LEG"), arm = boundsOf(r.artifact, "ARM");
  // view axes are y-up: the brace spans 250 mm out and 200 mm up, plus half its 6 mm thickness at each corner
  assert.ok(Math.abs(brace.hi[0] - brace.lo[0] - 0.2537) < 1e-3 && Math.abs(brace.hi[1] - brace.lo[1] - 0.2047) < 1e-3, JSON.stringify(brace));
  assert.ok(Math.abs(leg.hi[1] - leg.lo[1] - 0.2) < 1e-6 && leg.hi[0] - leg.lo[0] < 0.007, "the leg stands on end");
  assert.ok(arm.hi[1] - arm.lo[1] < 0.007 && Math.abs(arm.hi[2] - arm.lo[2] - 0.04) < 1e-6, "the arm lies flat, 40 mm across");
});

test("the STEP request turns each part the way the view does", async () => {
  const r = await checkBuild(bracket(), { text: "", plan: {} });
  const nodes = r.session.graph.nodes, req = solidRequest(nodes.get("BRACE"), framePoses(nodes).get("BRACE"));
  const [a, b, c] = req.rotation;
  assert.ok(Math.abs(Math.abs(a[0]) - 250 / 320.156) < 1e-4 && Math.abs(Math.abs(c[0]) - 200 / 320.156) < 1e-4);
  const det = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  assert.ok(Math.abs(det - 1) < 1e-9, "a turn, never a mirror image");
});

test("joints written about another origin: the parts keep the plan's layout", async () => {
  const r = await checkBuild(bracket({ shift: 500 }), { text: "", plan: {} });
  assert.ok(Math.abs(boundsOf(r.artifact, "ARM").lo[1] - 0.497) < 1e-6);
});

test("a shaft split at its gears, overhanging its bearings, is one part and no mismatch", async () => {
  const ir = { design: { id: "s", name: "shaft" }, nodes: [
    { id: "ASM", kind: "Assembly", name: "shaft line", props: { frameModel: {
      nodes: [{ id: "B1", x: 0, y: 0, z: 0 }, { id: "G", x: "60 mm", y: 0, z: 0 }, { id: "B2", x: "200 mm", y: 0, z: 0 }],
      members: [{ id: "S1", i: "B1", j: "G", part: "SHAFT" }, { id: "S2", i: "G", j: "B2", part: "SHAFT" }],
      supports: [{ node: "B1", fix: ["x", "y", "z", "rx"] }, { node: "B2", fix: ["y", "z"] }],
      loadCases: [{ id: "mesh", nodal: [{ node: "G", F: [0, 0, "-500 N"] }] }], factorOfSafety: { value: 2, basis: "design rule" } } } },
    { id: "SHAFT", kind: "Part", name: "shaft", material: "steel-a36", position: { x: "110 mm", y: 0, z: 0 }, geometry: { shape: "rod", diameter: "25 mm", length: "300 mm" } }],
    edges: [{ from: "ASM", to: "SHAFT", type: "CONTAINS" }] };
  const r = await checkBuild(ir, { text: "", plan: {} });
  assert.equal(r.report.verdict, "passes_checked", r.report.headline);
  assert.ok(Math.abs(boundsOf(r.artifact, "SHAFT").lo[0] + 0.04) < 1e-6, "the stated 110 mm centre is kept");
  ir.nodes[1].geometry.length = "150 mm"; // shorter than its joints is still a real disagreement
  assert.equal((await checkBuild(ir, { text: "", plan: {} })).report.verdict, "mismatch");
});

test("a part that touches nothing, and one with no position, are named", async () => {
  const r = await checkBuild(bracket({ extra: [plate("SHELF", "200 mm", { x: "125 mm", y: 0, z: "80 mm" }), plate("CLIP", "20 mm", null)] }), { text: "250 mm", plan: {} });
  assert.equal(r.report.layout.loose.length, 1);
  assert.match(r.report.gaps.find((g) => g.layout === "loose").reason, /nearest part is .*, 74 mm away/);
  assert.deepEqual(r.report.layout.stacked.map((s) => s.id), ["CLIP"]);
  assert.match(r.report.headline, /1 part is not attached/);
});

test("box gaps against hand geometry", () => {
  const I = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], s = Math.SQRT1_2;
  const cube = (c, axes = I) => ({ c, axes, half: [0.5, 0.5, 0.5] });
  assert.ok(Math.abs(boxGap(cube([0, 0, 0]), cube([1.5, 0, 0])) - 0.5) < 1e-12);
  assert.ok(Math.abs(boxGap(cube([0, 0, 0]), cube([0.9, 0, 0])) + 0.1) < 1e-12);
  // turned 45°, its corner reaches 0.7071: gap = 1.5 − 0.5 − 0.7071
  assert.ok(Math.abs(boxGap(cube([0, 0, 0]), cube([1.5, 0, 0], [[s, s, 0], [-s, s, 0], [0, 0, 1]])) - (1 - s)) < 1e-12);
});

test("a mechanism goes back to Kay with the reason, and her fix is kept", async () => {
  const { chat, seen } = script(reply(bracket({ fix: "pinned" })), reply(bracket()));
  const stages = [];
  const r = await run(chat, { onStage: (s, p) => stages.push([s, p]) });
  assert.equal(seen.length, 2);
  assert.match(seen[1], /mechanism/); assert.match(seen[1], /Pinned supports in one line/);
  assert.match(seen[1], /"BRACE_M"/, "the whole previous plan is shown to her");
  assert.equal(r.report.verdict, "passes_checked");
  assert.equal(r.report.repair.solved, true);
  assert.deepEqual(stages.filter(([s]) => s === "repair").map(([, p]) => p.round), [1]);
  assert.equal(buildToolSummary(r).fixedAndRetried.solved, true);
});

test("a failing size is revised and the change is listed", async () => {
  const { chat } = script(reply(bracket({ t: "1 mm", load: "-4000 N" })), reply(bracket({ t: "12 mm", load: "-4000 N" })));
  const r = await run(chat);
  assert.equal(r.report.verdict, "passes_checked", r.report.headline);
  assert.ok(r.report.repair.changes.some((c) => /1 mm → 12 mm/.test(c)), r.report.repair.changes.join());
});

test("passing by asking less is refused: lighter load or lower safety factor", async () => {
  for (const cheat of [{ load: "-40 N" }, { load: "-4000 N", fs: 1 }]) {
    const { chat, seen } = script(reply(bracket({ t: "1 mm", load: "-4000 N" })), reply(bracket({ t: "12 mm", ...cheat })));
    const r = await run(chat);
    assert.equal(r.report.verdict, "fails");
    assert.equal(r.report.repair.solved, false);
    assert.equal(r.report.repair.changes.length, 0);
    assert.match(seen[2], /thrown away because it (carried less load|lowered the safety factor)/);
  }
  assert.equal(weakerThan({ total: 0, factor: null, limits: [{ id: "R", max: 2 }], solvers: new Set() }, { total: 0, factor: null, limits: [{ id: "R", max: 3 }], solvers: new Set() }), "it loosened the limit R");
});

test("no way through: the best attempt is kept and the blocker is named", async () => {
  const bad = bracket({ t: "1 mm", load: "-4000 N" });
  const { chat, seen } = script(reply(bad), reply(bad, { blocker: "1 mm plate cannot carry 400 kg; it needs at least 8 mm" }));
  const r = await run(chat);
  assert.equal(seen.length, 2, "it stops asking once it knows the answer");
  assert.match(r.report.repair.blocker, /at least 8 mm/);
  assert.ok(r.report.repair.remaining.length > 0);
});

test("a broken or slow revision never loses the build", async () => {
  const bad = bracket({ t: "1 mm", load: "-4000 N" });
  const r = await run(script(reply(bad), { ok: false, error: "budget_exceeded" }).chat);
  assert.equal(r.ok, true); assert.equal(r.report.repair.stopped, "planner");
  const s = script(reply(bad));
  const none2 = await run(s.chat, { repairBudgetMs: 0 });
  assert.equal(s.seen.length, 1); assert.equal(none2.report.repair, undefined);
});

test("a blocking question is asked before any retry", async () => {
  const s = script(reply(bracket({ fix: "pinned" }), { questions: [{ ask: "What wall is it on?", blocking: true }] }));
  await run(s.chat);
  assert.equal(s.seen.length, 1);
});

test("the solid stress job carries the frame's own joints, loads and supports", async () => {
  const { solidStressJobs, solidStress } = await import("../lib/conkay/build/solid-stress.js");
  const r = await checkBuild(bracket(), { text: "40 kg 250 mm", plan: {}, settle: false });
  const [job] = solidStressJobs(r.session);
  assert.equal(job.request.parts.length, 3);
  assert.deepEqual(job.request.cases[0].loads, [{ joint: "B", F: [0, 0, -392.4], M: [0, 0, 0] }]);
  assert.deepEqual(job.request.cases[0].supports[0], { joint: "A", fix: ["x", "y", "z", "rx", "ry", "rz"] });
  assert.ok(job.request.parts.every((p) => p.E > 1.9e11 && p.size > 0));
  // nowhere to run it is said, not hidden
  assert.match((await solidStress(r.session, { ready: false })).reason, /CalculiX is not installed/);
  // an engine that refuses or dies leaves a reason and no numbers
  const refused = await solidStress(r.session, { ready: true, run: async () => ({ status: "PASS", outputs: { refused: "the parts do not join into one body: leg" } }) });
  assert.deepEqual([refused.rows.length, refused.frames[0].reason], [0, "the parts do not join into one body: leg"]);
});

test("a stress the frame check misses fails the build and names the part", async () => {
  const { solidStress } = await import("../lib/conkay/build/solid-stress.js");
  const { buildReport } = await import("../lib/conkay/build/report.js");
  const r = await checkBuild(bracket(), { text: "40 kg 250 mm", plan: {}, settle: false });
  const top = (v) => ({ away: { value: v, at: [0, 0, 0] }, peak: { value: 9e8, at: [0, 0, 0] } });
  const deep = await solidStress(r.session, { ready: true, run: async (_e, op, req) => {
    assert.equal(op, "assembly");
    return { status: "PASS", runtimeMs: 1500, outputs: { elements: 10, nodes: 20, ccxVersion: "2.21", cases: [{ id: req.cases[0].id, joints: { B: [0, 0, -1, 0, 0, 0] }, parts: { ARM: top(2e8), LEG: top(1e6), BRACE: top(1e6) } }] } };
  } });
  const rep = buildReport(r.session, { text: "250 mm", plan: {}, deep });
  assert.equal(rep.verdict, "fails");
  assert.equal(rep.partStatus.ARM, "fail");
  assert.notEqual(rep.partStatus.LEG, "fail");
  const notes = rep.deepCheck.frames[0].notes.join("\n");
  assert.match(notes, /joint B moves 1000 mm|joint B moves 1 m/);
  assert.match(notes, /right at a joint, over its .* yield/);
});
