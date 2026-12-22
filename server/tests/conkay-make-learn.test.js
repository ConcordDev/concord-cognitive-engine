// From a checked design to the real thing and back: the files to make it, and
// what a measurement of the real one says about the design.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import AdmZip from "adm-zip";
import Database from "better-sqlite3";
import { DesignGraph } from "../lib/conkay/graph/design-graph.js";
import { compileDesignIR } from "../lib/conkay/compiler/design-ir.js";
import { howMade, stlFor, dxfFor, layCuts } from "../lib/conkay/build/make.js";
import { explain, correct, listPredictions } from "../lib/conkay/build/learn.js";
import { solveScaled } from "../lib/conkay/build/uncertainty.js";
import { checkBuild, saveBuild, loadBuild, makePackForBuild, measureBuild, measurementsForBuild, correctBuild } from "../lib/conkay/build/index.js";
import { executeToolCall } from "../lib/chat-agent.js";
import createConkayDesignRouter from "../routes/conkay-design.js";
import { up as migrate518 } from "../migrations/518_conkay_builds.js";
import { up as migrate543 } from "../migrations/543_conkay_build_measurements.js";
import { kart } from "./fixtures/conkay-machines.mjs";

const near = (a, b, rel, msg = "") => assert.ok(Math.abs(a - b) <= rel * Math.abs(b), `${msg} ${a} vs ${b}`);
// A flat bar held at one end with 100 N on the other: δ = F L³ / (3 E I), I = b h³ / 12.
const arm = (h = "10 mm", load = "-100 N") => ({ design: { id: "arm", name: "test arm" },
  nodes: [
    { id: "ARM", kind: "Assembly", name: "arm", props: { frameModel: { nodes: [{ id: "A", x: 0, y: 0, z: 0 }, { id: "B", x: "500 mm", y: 0, z: 0 }], members: [{ id: "M", i: "A", j: "B", part: "BAR" }],
      supports: [{ node: "A", fix: ["x", "y", "z", "rx", "ry", "rz"] }], loadCases: [{ id: "tip", nodal: [{ node: "B", F: [0, 0, load] }] }], factorOfSafety: { value: 1.5, basis: "the person" } } } },
    { id: "BAR", kind: "Part", name: "bar", material: "steel-a36", position: { x: "250 mm", y: 0, z: 0 }, geometry: { shape: "box", length: "500 mm", width: "30 mm", height: h } }],
  edges: [{ from: "ARM", to: "BAR", type: "CONTAINS" }] });
const sag = (h) => (100 * 0.5 ** 3) / (3 * 200e9 * ((0.03 * h ** 3) / 12));
const TIP = "structure.frame|ARM|tip|B";
const node = (geometry, more = {}) => ({ id: "P", kind: "Part", name: "part", geometry, ...more });
const compiled = (n) => { const r = compileDesignIR({ design: { id: "d" }, nodes: [n], edges: [] }); assert.ok(r.ok, JSON.stringify(r.errors)); return new DesignGraph(r.design).node("P"); };

async function saved(ir, userId = "u1") {
  const db = new Database(":memory:"); migrate518(db); migrate543(db);
  const ran = await checkBuild(ir, { text: "in mm", settle: false });
  assert.ok(ran.ok, JSON.stringify(ran.errors));
  return { db, id: saveBuild(db, { userId, brief: "in mm", answers: [], result: { ok: true, summary: "a build", ir, plan: { questions: [], assumptions: [], sources: [] }, report: ran.report } }) };
}

test("STL: closed, facing outwards, and the volume of the part", () => {
  const { stl } = stlFor(compiled(node({ shape: "box", length: "40 mm", width: "20 mm", height: "5 mm" }, { material: "pla-plastic" })));
  const n = stl.readUInt32LE(80), edges = new Map(); let vol = 0, low = Infinity;
  assert.equal(stl.length, 84 + 50 * n);
  for (let t = 0; t < n; t++) {
    const v = [1, 2, 3].map((k) => [0, 1, 2].map((c) => stl.readFloatLE(84 + 50 * t + 12 * k + 4 * c)));
    const [a, b, c] = v;
    vol += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    low = Math.min(low, ...v.map((p) => p[2]));
    for (let k = 0; k < 3; k++) { const e = `${v[k]}|${v[(k + 1) % 3]}`; edges.set(e, (edges.get(e) || 0) + 1); }
  }
  near(vol, 4000, 1e-4, "mm³, positive means outward");
  assert.equal(low, 0, "sits on the bed");
  for (const e of edges.keys()) assert.ok(edges.has(e.split("|").reverse().join("|")), "every edge has its other side");
});

test("DXF: the outline at full size, holes on their own layer", () => {
  const dxf = dxfFor(compiled(node({ shape: "extrude", length: "3 mm", profile: [["0 mm", "0 mm"], ["80 mm", "0 mm"], ["80 mm", "50 mm"], ["0 mm", "50 mm"]], holes: [{ circle: { at: ["20 mm", "25 mm"], diameter: "6 mm" } }] }, { material: "steel-a36" })));
  const xs = [...dxf.matchAll(/VERTEX\r\n8\r\nCUT_OUTSIDE\r\n10\r\n([-\d.]+)/g)].map((m) => Number(m[1]));
  assert.equal(Math.max(...xs) - Math.min(...xs), 80);
  assert.match(dxf, /CUT_INSIDE/);
});

test("cuts go into the fewest bars with room for the saw, and one too long is said", () => {
  const r = layCuts([{ length: 3 }, { length: 3 }, { length: 2 }, { length: 7 }], 6, 0.003);
  assert.equal(r.bars.length, 2); // 3 + 3 + saw cut does not fit in 6
  assert.deepEqual(r.bars[0].cuts.map((c) => c.length), [3, 2]);
  assert.equal(r.tooLong.length, 1);
});

test("a motor is bought, a motor mount is made", () => {
  const steel = { category: "metal" }, g = { shape: "box", length: 0.1, width: 0.08, height: 0.05 };
  assert.equal(howMade({ name: "motor 2", geometry: g }, steel), "buy");
  assert.equal(howMade({ name: "motor mount", geometry: g }, steel), "machine");
  assert.equal(howMade({ name: "seat cross", geometry: { shape: "round-tube", outerDiameter: 0.03, wall: 0.002, length: 1 } }, steel, true), "cut-length");
  assert.equal(howMade({ name: "clip", geometry: g }, { category: "polymer" }), "print");
});

test("the pack for a whole kart: parts, bars, order, files, and movement to expect at each step of the load", async () => {
  const { db, id } = await saved(kart());
  const r = await makePackForBuild(db, { id, userId: "u1" });
  assert.ok(r.ok);
  const total = r.pack.parts.reduce((n, p) => n + p.qty, 0);
  assert.equal(r.pack.steps.length, total, "every part is put on once");
  assert.ok(r.pack.stock.length > 0);
  if (r.pack.ready) { assert.equal(r.pack.test.steps.length, 4); near(r.pack.test.steps[0].move * 4, r.pack.test.expected, 1e-9); }
  assert.deepEqual(r.files.slice(0, 2).map((f) => f.name), ["BUILD.md", "parts.csv"]);
  assert.equal((await makePackForBuild(db, { id, userId: "someone-else" })).error, "not_found");
});

test("a design that fails gets no load test, and the sheet says not to build it", async () => {
  const { db, id } = await saved(arm("3 mm", "-400 N"));
  const r = await makePackForBuild(db, { id, userId: "u1" });
  assert.equal(r.pack.ready, false);
  assert.match(r.pack.test.none, /does not pass/);
  assert.match(String(r.files[0].data), /Do not build it to carry a load/);
});

test("a part name cannot become a spreadsheet formula", async () => {
  const ir = arm(); ir.nodes[1].name = '=HYPERLINK("http://x")';
  const { db, id } = await saved(ir);
  const { files } = await makePackForBuild(db, { id, userId: "u1" });
  assert.match(String(files[1].data), /"'=HYPERLINK/);
});

test("the prediction is the hand calculation, and a reading near it agrees", async () => {
  const r = solveScaled(arm());
  near(listPredictions(r.graph, r.engine.results()).find((p) => p.id === TIP).value, sag(0.01), 1e-3);
  const f = await explain(arm(), { id: TIP, measured: `${sag(0.01) * 1.05 * 1000} mm` });
  assert.equal(f.agrees, true);
  assert.deepEqual(f.causes, []);
});

test("a bar that is really 9 mm thick: the cause found is 9 mm, and correcting it gives the reading", async () => {
  const mm = sag(0.009) * 1000;
  const f = await explain(arm(), { id: TIP, measured: `${mm} mm` });
  assert.equal(f.agrees, false);
  const c = f.causes.find((x) => x.kind === "size" && x.params[0] === "BAR:geometry.height");
  near(c.factor, 0.9, 2e-3, "thickness");
  const soft = f.causes.find((x) => x.kind === "stiffness");
  near(soft.factor, 0.9 ** 3, 2e-3, "stiffness that would do the same");
  for (const cause of [c, soft]) {
    const fixed = correct(arm(), cause, "measured");
    assert.ok(fixed.ok, JSON.stringify(fixed));
    const again = solveScaled(fixed.ir);
    near(listPredictions(again.graph, again.engine.results()).find((p) => p.id === TIP).value * 1000, mm, 2e-3, cause.kind);
  }
  assert.ok(f.causes.every((x) => x.settle), "each says how to tell");
});

test("half the load is compared with half the movement", async () => {
  assert.equal((await explain(arm(), { id: TIP, measured: `${sag(0.01) * 500} mm`, share: 0.5 })).agrees, true);
});

test("a wrong test load or loose joints never change the design", async () => {
  const f = await explain(arm(), { id: TIP, measured: `${sag(0.01) * 2500} mm` });
  assert.match(f.danger, /Take the load off/);
  for (const kind of ["load", "joints"]) assert.equal(correct(arm(), f.causes.find((c) => c.kind === kind), "x").ok, false);
});

test("refuses a reading of the wrong kind, with no unit, or of something not predicted", async () => {
  assert.equal((await explain(arm(), { id: TIP, measured: "4 kg" })).error, "bad_measurement");
  assert.equal((await explain(arm(), { id: TIP, measured: "-3 mm" })).error, "bad_measurement");
  assert.equal((await explain(arm(), { id: TIP, measured: "4 mm", share: 0 })).error, "bad_share");
  assert.equal((await explain(arm(), { id: "nope", measured: "4 mm" })).error, "unknown_quantity");
});

test("a material the design defines keeps its own values even with a library word in its name", () => {
  const ir = arm(); ir.nodes[1].material = "steel-soft";
  ir.materials = { "steel-soft": { category: "metal", source: "test", density: "7850 kg/m^3", youngsModulus: "100 GPa", poisson: 0.3, yield: "250 MPa" } };
  const r = solveScaled(ir);
  near(listPredictions(r.graph, r.engine.results()).find((p) => p.id === TIP).value, 2 * sag(0.01), 1e-3);
});

test("measure, pick the cause, and the saved design is corrected once and checked again", async () => {
  const { db, id } = await saved(arm());
  const m = await measureBuild(db, { id, userId: "u1", quantity: TIP, value: `${sag(0.009) * 1000} mm` });
  assert.ok(m.ok, JSON.stringify(m));
  const cause = m.causes.findIndex((c) => c.kind === "size" && c.params[0] === "BAR:geometry.height");
  assert.equal((await correctBuild(db, { id, userId: "intruder", measurementId: m.measurementId, cause, settle: false })).error, "not_found");
  const r = await correctBuild(db, { id, userId: "u1", measurementId: m.measurementId, cause, settle: false });
  assert.ok(r.ok, JSON.stringify(r));
  near(parseFloat(loadBuild(db, id, "u1").plan.ir.nodes[1].geometry.height), 9, 2e-3, "saved thickness in mm");
  assert.equal((await correctBuild(db, { id, userId: "u1", measurementId: m.measurementId, cause, settle: false })).error, "already_applied");
  const h = (await measurementsForBuild(db, { id, userId: "u1" })).history;
  assert.equal(h.length, 1);
  assert.match(h[0].applied.cause, /height|thick/i);
});

test("over HTTP: signed in only, own builds only, and the zip opens", async () => {
  const { db, id } = await saved(arm());
  const app = express(); app.use(express.json());
  const requireAuth = (req, res, next) => { const u = req.headers["x-user"]; if (!u) return res.status(401).json({ ok: false }); req.user = { id: u }; next(); };
  app.use("/api/conkay", createConkayDesignRouter({ requireAuth, db }));
  const server = http.createServer(app); await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
  const ask = (path, user, body) => fetch(`http://127.0.0.1:${server.address().port}/api/conkay/build/${path}`, { method: body ? "POST" : "GET", headers: { ...(user ? { "x-user": user } : {}), "content-type": "application/json" }, body: body && JSON.stringify(body) });
  try {
    assert.equal((await ask(`${id}/make`)).status, 401);
    assert.equal((await ask(`${id}/make`, "u2")).status, 404);
    assert.equal((await (await ask(`${id}/make`, "u1")).json()).pack.parts.length, 1);
    const z = new AdmZip(Buffer.from(await (await ask(`${id}/make.zip`, "u1")).arrayBuffer()));
    assert.ok(z.getEntry("BUILD.md") && z.getEntry("parts.csv"));
    assert.equal((await ask(`${id}/measurements`, "u2")).status, 404);
    assert.equal((await (await ask(`${id}/measurements`, "u1")).json()).quantities.some((q) => q.id === TIP), true);
    const m = await (await ask(`${id}/measurements`, "u1", { quantity: TIP, value: `${sag(0.009) * 1000} mm` })).json();
    assert.equal((await ask(`${id}/measurements`, "u1", { quantity: TIP, value: "4" })).status, 422);
    const cause = m.causes.findIndex((c) => c.kind === "stiffness");
    assert.equal((await ask(`${id}/correct`, "u1", { measurementId: m.measurementId, cause })).status, 200);
    assert.equal((await ask(`${id}/correct`, "u1", { measurementId: m.measurementId, cause })).status, 409);
  } finally { server.closeAllConnections?.(); await new Promise((r) => { server.close(r); }); }
});

test("Kay's tools: how to make it, what can be measured, what explains it, and the correction", async () => {
  const { db, id } = await saved(arm());
  const run = (tool, params, userId = "u1") => executeToolCall({ db, userId }, null, new Map(), { tool, params: { buildId: id, ...params } });
  assert.equal((await run("conkay_build_make", {})).result.parts.length, 1);
  assert.equal((await run("conkay_build_make", {}, "intruder")).ok, false);
  assert.ok((await run("conkay_build_measured", {})).result.canMeasure.length > 0);
  const m = await run("conkay_build_measured", { quantity: TIP, value: `${sag(0.009) * 1000} mm` });
  assert.ok(m.ok, m.error);
  const pick = m.result.causes.find((c) => /height|thick/i.test(c.text)).cause;
  const done = await run("conkay_build_measured", { measurementId: m.result.measurementId, cause: pick });
  assert.ok(done.ok, done.error);
  assert.equal(done.artifact.buildId, id);
});
