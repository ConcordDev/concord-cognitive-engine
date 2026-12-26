// Wild sweep F6: real physics in the Concordia web world.
// Engineering decides holds/fails; animation only shows it; game-load
// keeps its own label and never merges. Server loads the owner's own
// build record — client artifact/verdict forgery is refused.
import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  worldPhysicsEnabled, deriveScenarioLoad, runWorldPhysicsCheck,
  checkWorldPhysics, placeableWorlds, readWorldPhysics, placeWorldPhysics,
  ensureWorldPhysicsSchema, hasWorldPhysicsSchema, GAME_LOAD_LABEL,
} from "../lib/conkay/inhabit/world-physics.js";
import { up as up560 } from "../migrations/560_conkay_world_physics.js";
import register from "../domains/conkay-design.js";
import { askFirst } from "../lib/ask-first.js";
import { classifyLensActionRisk, BRIDGE_RISK } from "../lib/mcp-hermes-identity.js";

export const bridgeIr = (height = "200 mm", extra = {}) => ({
  design: { id: "bridge", name: "TEST bridge" },
  nodes: [
    { id: "BRIDGE", kind: "Assembly", name: "bridge", props: { frameModel: {
      nodes: [{ id: "A", x: 0, y: 0, z: 0 }, { id: "B", x: 6, y: 0, z: 0 }],
      members: [{ id: "M1", i: "A", j: "B", part: "DECK" }],
      supports: [{ node: "A", fix: ["x", "y", "z", "rx"] }, { node: "B", fix: ["y", "z"] }],
      loadCases: extra.loadCases ?? [],
      factorOfSafety: { value: 1, basis: "TEST" },
    } } },
    { id: "DECK", kind: "Part", name: "deck", material: "steel-a36",
      position: { x: 3, y: 0, z: 0 }, props: { axis: "x" },
      geometry: { shape: "box", length: "6 m", width: "1.2 m", height } },
  ],
  edges: [{ from: "BRIDGE", to: "DECK", type: "CONTAINS" }],
});

function setupDb(file) {
  const db = new Database(file || ":memory:");
  db.exec(`
    CREATE TABLE conkay_builds (id TEXT PRIMARY KEY, user_id TEXT, brief TEXT,
      answers_json TEXT, plan_json TEXT, report_json TEXT, status TEXT,
      created_at INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0);
    CREATE TABLE dtus (id TEXT PRIMARY KEY, owner_user_id TEXT, title TEXT,
      body_json TEXT, tags_json TEXT, visibility TEXT, tier TEXT,
      created_at TEXT, updated_at TEXT);
    CREATE TABLE world_buildings (id TEXT PRIMARY KEY, world_id TEXT,
      building_type TEXT, archetype TEXT, feature TEXT, name TEXT,
      x REAL, y REAL, z REAL, rotation REAL, rotation_y REAL,
      width REAL, height REAL, depth REAL, blueprint_dtu_id TEXT,
      spawned_by_user_id TEXT, owner_type TEXT, owner_id TEXT,
      state TEXT, is_seed INTEGER, updated_at TEXT);
  `);
  up560(db);
  return db;
}
const seedBuild = (db, { id = "bld_bridge", owner = "u1", ir = bridgeIr() } = {}) =>
  db.prepare("INSERT INTO conkay_builds (id,user_id,brief,answers_json,plan_json,report_json,status) VALUES (?,?,?,?,?,?,?)")
    .run(id, owner, "TEST bridge", "[]", JSON.stringify({ ir, summary: "TEST", questions: [], assumptions: [], sources: [] }), "{}", "pass");
const editBuildIr = (db, id, ir) => {
  const row = db.prepare("SELECT plan_json FROM conkay_builds WHERE id=?").get(id);
  const plan = JSON.parse(row.plan_json); plan.ir = ir;
  db.prepare("UPDATE conkay_builds SET plan_json=? WHERE id=?").run(JSON.stringify(plan), id);
};
const ON = { enabled: true };

test("setting default off, only exact 1 turns it on", () => {
  assert.equal(worldPhysicsEnabled({}), false);
  assert.equal(worldPhysicsEnabled({ CONCORD_WORLD_REAL_PHYSICS: "true" }), false);
  assert.equal(worldPhysicsEnabled({ CONCORD_WORLD_REAL_PHYSICS: "1" }), true);
});

test("loads exact: people/cart/wind derived numbers, original IR untouched", () => {
  const ir = bridgeIr();
  const before = JSON.stringify(ir);
  const people = deriveScenarioLoad(ir, "people", { people: 10 }, { widthM: 6, depthM: 1.2, heightM: 0.2 });
  assert.equal(people.ok, true, JSON.stringify(people));
  assert.equal(people.stated.totalWeightN, 10 * 80 * 9.81);
  assert.equal(people.stated.udlNPerM, (10 * 80 * 9.81) / 6);
  const lc = people.ir.nodes[0].props.frameModel.loadCases.at(-1);
  assert.deepEqual(lc.udl, [{ member: "M1", w: [0, 0, -(10 * 80 * 9.81) / 6] }]);

  const cart = deriveScenarioLoad(ir, "cart", {}, { widthM: 6, depthM: 1.2, heightM: 0.2 });
  assert.equal(cart.stated.totalWeightN, 4905);
  const fm = cart.ir.nodes[0].props.frameModel;
  const nodal = fm.loadCases.at(-1).nodal[0];
  assert.deepEqual(nodal.F, [0, 0, -4905]);
  const mid = fm.nodes.find((n) => n.id === nodal.node);
  assert.equal(mid.x, 3); // midspan, not split to the supports
  assert.equal(fm.members.length, 2);

  const wind = deriveScenarioLoad(ir, "wind", {}, { widthM: 6, depthM: 1.2, heightM: 0.2 });
  assert.equal(wind.stated.pressurePa, 245);
  assert.equal(wind.stated.exposedAreaM2, 1.2);
  assert.equal(wind.stated.totalForceN, 245 * 6 * 0.2);
  assert.equal(JSON.stringify(ir), before);
});

test("holds with closeness; fails naming the part that failed first", async () => {
  const strong = await runWorldPhysicsCheck({ ir: bridgeIr(), designId: "bld_bridge", name: "TEST bridge", scenario: "people", inputs: { people: 10 } });
  assert.equal(strong.status, "holds", JSON.stringify(strong));
  assert.ok(strong.closeness.utilization > 0 && strong.closeness.utilization < 1);
  assert.equal(strong.closeness.partId, "DECK");
  assert.match(strong.headline, /passed the checks we ran/);
  assert.ok(strong.manifestHash);

  const weak = await runWorldPhysicsCheck({ ir: bridgeIr("5 mm"), designId: "bld_bridge", name: "TEST bridge", scenario: "cart", inputs: {} });
  assert.equal(weak.status, "fails", JSON.stringify(weak));
  assert.equal(weak.failing.partId, "DECK");
  assert.equal(weak.failing.partName, "deck");
  assert.ok(weak.failing.demand > weak.failing.capacity);
  assert.ok(weak.failing.utilization > 1);
  assert.match(weak.failing.check, /von Mises/);
  assert.match(weak.headline, /failed first/);
  assert.equal(weak.animation.startPartId, "DECK");
  assert.match(weak.animation.note, /not a physics simulation/);
  assert.equal(weak.gameLoad.label, GAME_LOAD_LABEL);
  assert.match(weak.gameLoad.label, /NOT an engineering verdict/);
});

test("couldnt: no load path and unverified design play neither state", async () => {
  const plate = { design: { id: "p", name: "plate" }, nodes: [
    { id: "P", kind: "Part", name: "plate", material: "steel-a36", geometry: { shape: "box", length: "200 mm", width: "100 mm", height: "6 mm" } }], edges: [] };
  const r = await runWorldPhysicsCheck({ ir: plate, designId: "bld_plate", name: "plate", scenario: "people", inputs: { people: 2 } });
  assert.equal(r.status, "couldnt", JSON.stringify(r));
  assert.match(r.reason, /no deck\/member/);
  assert.equal(r.animation, null);
});

test("check stores, reload reads same result without re-running, edit supersedes", async () => {
  const db = setupDb(); seedBuild(db);
  let solves = 0;
  const counting = async (ir, opts) => {
    solves += 1;
    const { solveDesignSnapshot } = await import("../lib/conkay/inhabit/solve.js");
    return solveDesignSnapshot(ir, opts);
  };
  const first = await checkWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId: "world-1",
    scenario: "people", inputs: { people: 10 }, idempotencyKey: "k1", solveSnapshot: counting, ...ON });
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.result.status, "holds");
  const solvesAfterCheck = solves;
  const again = await checkWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId: "world-1",
    scenario: "people", inputs: { people: 10 }, idempotencyKey: "k1", solveSnapshot: counting, ...ON });
  assert.equal(again.alreadyChecked, true);
  assert.equal(again.result.id, first.result.id);
  const read = readWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId: "world-1" });
  assert.equal(read.state, "current");
  assert.equal(read.result.id, first.result.id);
  assert.equal(solves, solvesAfterCheck, "reload/replay must not re-run the solver");

  const mismatch = await checkWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId: "world-1",
    scenario: "cart", inputs: {}, idempotencyKey: "k1", ...ON });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.error, "idempotency_key_reused");

  editBuildIr(db, "bld_bridge", bridgeIr("5 mm"));
  const stale = readWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId: "world-1" });
  assert.equal(stale.state, "superseded");
  assert.equal(stale.result, null);
  assert.equal(stale.history[0].status, "holds");
  assert.equal(stale.history[0].superseded, true);
});

test("owner only: other account cannot check/read/place; setting off refuses", async () => {
  const db = setupDb(); seedBuild(db);
  const other = await checkWorldPhysics(db, { ownerId: "u2", buildId: "bld_bridge", worldId: "world-1",
    scenario: "people", inputs: { people: 1 }, idempotencyKey: "k2", ...ON });
  assert.equal(other.error, "not_found");
  assert.equal(readWorldPhysics(db, { ownerId: "u2", buildId: "bld_bridge", worldId: "world-1" }).error, "not_found");
  const off = await checkWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId: "world-1",
    scenario: "people", inputs: { people: 1 }, idempotencyKey: "k3", enabled: false });
  assert.equal(off.error, "world_physics_off");
  assert.equal(db.prepare("SELECT COUNT(*) c FROM conkay_world_physics_results").get().c, 0);
});

test("place requires a current check, spawns true size, new version replaces", async () => {
  const db = setupDb(); seedBuild(db);
  const early = await placeWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId: "world-1",
    position: { x: 0, y: 0, z: 0 }, ...ON });
  assert.equal(early.ok, false);
  assert.equal(early.error, "not_checked");
  assert.match(early.message, /Check/);

  await checkWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId: "world-1",
    scenario: "people", inputs: { people: 10 }, idempotencyKey: "kp1", ...ON });
  const placed = await placeWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId: "world-1",
    position: { x: 0, y: 0, z: 0 }, ...ON });
  assert.equal(placed.ok, true, JSON.stringify(placed));
  const row = db.prepare("SELECT * FROM world_buildings WHERE id=?").get(placed.buildingId);
  assert.equal(row.width, 6); assert.equal(row.state, "standing");
  const dtu = JSON.parse(db.prepare("SELECT body_json FROM dtus WHERE id=?").get(row.blueprint_dtu_id).body_json);
  assert.deepEqual(dtu.meta.license.scopes, ["private"]); // price-0/private, money off

  // Improve: weaken, old result superseded, recheck fails, replace in place.
  editBuildIr(db, "bld_bridge", bridgeIr("5 mm"));
  const stalePlace = await placeWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId: "world-1",
    position: { x: 0, y: 0, z: 0 }, ...ON });
  assert.equal(stalePlace.error, "not_checked");
  await checkWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId: "world-1",
    scenario: "cart", inputs: {}, idempotencyKey: "kp2", ...ON });
  const replaced = await placeWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId: "world-1",
    position: { x: 0, y: 0, z: 0 }, ...ON });
  assert.equal(replaced.ok, true, JSON.stringify(replaced));
  assert.equal(replaced.buildingId, placed.buildingId);
  assert.equal(placed.state, "standing");
  assert.equal(replaced.state, "damaged");
  assert.equal(db.prepare("SELECT state FROM world_buildings WHERE id=?").get(placed.buildingId).state, "damaged");
  assert.equal(db.prepare("SELECT COUNT(*) c FROM world_buildings").get().c, 1);
});

test("concurrent same-key checks land one row (cross-process)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "f6-"));
  const file = path.join(dir, "t.db");
  const db = setupDb(file); seedBuild(db); db.close();
  const lib = fileURLToPath(new URL("../lib/conkay/inhabit/world-physics.js", import.meta.url));
  const script = `import Database from "better-sqlite3";
    import { checkWorldPhysics } from ${JSON.stringify(lib)};
    const db = new Database(${JSON.stringify(file)});
    db.pragma("busy_timeout = 5000");
    const r = await checkWorldPhysics(db, { ownerId:"u1", buildId:"bld_bridge", worldId:"world-1",
      scenario:"people", inputs:{people:3}, idempotencyKey:"race", enabled:true });
    console.log(JSON.stringify({ ok:r.ok, id:r.result?.id, already:!!r.alreadyChecked, error:r.error }));`;
  const cwd = fileURLToPath(new URL("..", import.meta.url));
  const runs = [0, 1, 2, 3].map(() => new Promise((resolve) => {
    const p = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd, encoding: "utf8", timeout: 60000 });
    resolve(p);
  }));
  const outs = await Promise.all(runs);
  for (const o of outs) assert.equal(o.status, 0, o.stderr);
  const parsed = outs.map((o) => JSON.parse(o.stdout.trim().split("\n").at(-1)));
  assert.ok(parsed.every((p) => p.ok), JSON.stringify(parsed));
  assert.equal(new Set(parsed.map((p) => p.id)).size, 1);
  const db2 = new Database(file);
  assert.equal(db2.prepare("SELECT COUNT(*) c FROM conkay_world_physics_results").get().c, 1);
  db2.close(); fs.rmSync(dir, { recursive: true, force: true });
});

test("migration 560 partial/dup shapes repair, ensure idempotent", () => {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE conkay_world_physics_results (id TEXT PRIMARY KEY, owner_id TEXT, idempotency_key TEXT);
    CREATE INDEX idx_world_physics_key ON conkay_world_physics_results (owner_id);
    INSERT INTO conkay_world_physics_results VALUES ('a','u1','k'),('b','u1','k');`);
  up560(db); up560(db);
  assert.equal(hasWorldPhysicsSchema(db), true);
  const rows = db.prepare("SELECT id, idempotency_key FROM conkay_world_physics_results ORDER BY id").all();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].idempotency_key, "k");
  assert.equal(rows[1].idempotency_key, null);
  ensureWorldPhysicsSchema(db);
  assert.equal(hasWorldPhysicsSchema(db), true);
});

test("actions: forgery refused, ask-first HIGH, generic risk, game-load separate", async () => {
  const actions = {};
  register((_d, name, fn) => { actions[name] = fn; });
  const db = setupDb(); seedBuild(db);
  const ctx = { actor: { userId: "u1" }, db, state: {} };
  process.env.CONCORD_WORLD_REAL_PHYSICS = "1";
  try {
    const forged = await actions["inhabit.physics-check"](ctx, null, {
      buildId: "bld_bridge", worldId: "world-1", scenario: "people", people: 1,
      idempotencyKey: "a1", artifact: { verdict: { status: "PASS" } }, verdict: { status: "PASS" } });
    assert.equal(forged.ok, false);
    assert.equal(forged.error, "client_artifact_refused");

    const checked = await actions["inhabit.physics-check"](ctx, null, {
      buildId: "bld_bridge", worldId: "world-1", scenario: "people", people: 10, idempotencyKey: "a2" });
    assert.equal(checked.ok, true, JSON.stringify(checked));
    assert.equal(checked.result.result.status, "holds");
    assert.match(checked.result.result.gameLoad.label, /NOT an engineering verdict/);

    const otherCtx = { actor: { userId: "u2" }, db, state: {} };
    const other = await actions["inhabit.physics-result"](otherCtx, null, { buildId: "bld_bridge", worldId: "world-1" });
    assert.equal(other.ok, false);

    // Stored-owner hardening: client artifact refused on edit/stress/spawn/manifest.
    for (const name of ["inhabit.edit", "inhabit.stress", "inhabit.spawn", "inhabit.manifest"]) {
      const r = await actions[name](ctx, null, { artifact: { designId: "x", revision: 1, verdict: { status: "PASS" } },
        scenario: "earthquake", magnitude: 9, worldId: "world-1", position: { x: 0, y: 0, z: 0 } });
      assert.equal(r.ok, false, name);
      assert.equal(r.error, "client_artifact_refused", name);
    }
  } finally { delete process.env.CONCORD_WORLD_REAL_PHYSICS; }

  assert.ok(askFirst("conkay_design", "inhabit.physics-check"));
  assert.ok(askFirst("conkay_design", "inhabit.physics-place"));
  assert.equal(askFirst("conkay_design", "inhabit.physics-result"), null);
  assert.equal(classifyLensActionRisk("conkay_design", "inhabit.physics-check"), BRIDGE_RISK.HIGH);
  assert.equal(classifyLensActionRisk("conkay_design", "inhabit.physics-place"), BRIDGE_RISK.HIGH);
});

// ---- F6 pass 2 (audit 1 defects 1-10) ----

test("pass2 wind: stated total equals applied total for x/y/diagonal members", () => {
  const env = { widthM: 3, depthM: 1, heightM: 2 };
  const wx = deriveScenarioLoad(bridgeIr(), "wind", {}, env);
  assert.equal(wx.ok, true, JSON.stringify(wx));
  assert.equal(wx.stated.exposedAreaM2, 6); // width x height, member along x
  assert.equal(wx.stated.totalForceN, 1470);
  assert.ok(Math.abs(wx.stated.udlNPerM * 6 - wx.stated.totalForceN) < 1e-9,
    `applied ${wx.stated.udlNPerM * 6} != stated ${wx.stated.totalForceN}`);

  const irY = bridgeIr(); irY.nodes[0].props.frameModel.nodes[1] = { id: "B", x: 0, y: 6, z: 0 };
  const wy = deriveScenarioLoad(irY, "wind", {}, { widthM: 1.2, depthM: 6, heightM: 0.2 });
  assert.equal(wy.stated.exposedAreaM2, 1.2); // depth x height, member along y
  assert.ok(Math.abs(wy.stated.udlNPerM * 6 - wy.stated.totalForceN) < 1e-9);

  const irD = bridgeIr();
  irD.nodes[0].props.frameModel.nodes[1] = { id: "B", x: 4.2426, y: 4.2426, z: 0 };
  const wd = deriveScenarioLoad(irD, "wind", {}, { widthM: 4, depthM: 2, heightM: 1.5 });
  // Projected width perpendicular to a 45-degree member: (4+2)/sqrt(2).
  assert.ok(Math.abs(wd.stated.exposedAreaM2 - ((4 + 2) / Math.SQRT2) * 1.5) < 1e-3,
    `diagonal area ${wd.stated.exposedAreaM2}`);
  assert.ok(Math.abs(wd.stated.udlNPerM * wd.target.lengthM - wd.stated.totalForceN) < 1e-6);
});

test("pass2 invalid scenario/people: refused before solve/store, earlier holds still placeable", async () => {
  const db = setupDb(); seedBuild(db);
  const good = await checkWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId: "w",
    scenario: "people", inputs: { people: 1 }, idempotencyKey: "good", ...ON });
  assert.equal(good.result.status, "holds");
  let solves = 0;
  const counting = async () => { solves += 1; throw new Error("solver must not run"); };
  for (const [scenario, inputs, key] of [
    ["bogus", {}, "bad1"], ["people", { people: 0 }, "bad2"], ["people", { people: 2.5 }, "bad3"],
    ["people", { people: "10" }, "bad4"], ["people", { people: 201 }, "bad5"], [null, {}, "bad6"],
  ]) {
    const r = await checkWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId: "w",
      scenario, inputs, idempotencyKey: key, solveSnapshot: counting, ...ON });
    assert.equal(r.ok, false, `${scenario} ${JSON.stringify(inputs)}`);
    assert.match(r.error, /^bad_(scenario|people)$/);
  }
  assert.equal(solves, 0);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM conkay_world_physics_results").get().c, 1);
  const placed = await placeWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId: "w",
    position: { x: 0, y: 0, z: 0 }, ...ON });
  assert.equal(placed.ok, true, JSON.stringify(placed));
});

test("pass2 edit-back: current-hash result is current; history cap named", async () => {
  const db = setupDb(); seedBuild(db);
  await checkWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId: "w",
    scenario: "people", inputs: { people: 1 }, idempotencyKey: "cur", ...ON });
  editBuildIr(db, "bld_bridge", bridgeIr("5 mm"));
  for (let i = 0; i < 11; i += 1) {
    await checkWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId: "w",
      scenario: "cart", inputs: {}, idempotencyKey: `s${i}`, ...ON });
  }
  editBuildIr(db, "bld_bridge", bridgeIr());
  const read = readWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId: "w" });
  assert.equal(read.state, "current", JSON.stringify(read.history.map((h) => [h.scenario, h.superseded])));
  assert.equal(read.result.status, "holds");
  assert.equal(read.result.superseded, false);
  assert.equal(read.historyTotal, 12);
  assert.equal(read.historyTruncated, true);
  assert.ok(read.history.length <= 10);
  const placed = await placeWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId: "w",
    position: { x: 0, y: 0, z: 0 }, ...ON });
  assert.equal(placed.ok, true, JSON.stringify(placed));
});

test("pass2 closeness: no margin-bearing check is couldnt, tiny pct labelled", async () => {
  const beam = { design: { id: "beam" }, nodes: [
    { id: "BM", kind: "Beam", name: "beam", material: "steel-a36",
      geometry: { shape: "box", length: "6 m", width: "100 mm", height: "5 mm" },
      props: { span: "6 m", support: "simply-supported" } }],
    loadCases: [{ id: "old", loads: [{ target: "BM", pointLoad: "10 N" }] }], edges: [] };
  const r = await runWorldPhysicsCheck({ ir: beam, designId: "bm", scenario: "cart" });
  assert.equal(r.status, "couldnt", JSON.stringify(r));
  assert.match(r.reason, /no margin/);
  assert.equal(r.animation, null);
  assert.ok(r.parts.some((p) => p.id === "BM"), "target part present for scene");

  const tiny = await runWorldPhysicsCheck({ ir: bridgeIr(), designId: "b", scenario: "people", inputs: { people: 1 } });
  assert.equal(tiny.status, "holds");
  assert.ok(tiny.closeness.utilization < 0.001, JSON.stringify(tiny.closeness));
  assert.equal(tiny.closeness.pctLabel, "<0.1");
  assert.match(tiny.headline, /<0\.1%/);
  assert.doesNotMatch(tiny.headline, /used 0%/);
});

test("pass2 place: re-place moves, coordinates bounded, envelope representation stated", async () => {
  const db = setupDb(); seedBuild(db);
  const checked = await checkWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId: "w",
    scenario: "people", inputs: { people: 1 }, idempotencyKey: "p1", ...ON });
  assert.match(checked.result.representation.note, /envelope/);
  assert.match(checked.result.representation.note, /no mesh|no GLB/i);
  const first = await placeWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId: "w",
    position: { x: 0, y: 0, z: 0 }, ...ON });
  assert.equal(first.ok, true, JSON.stringify(first));
  const moved = await placeWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId: "w",
    position: { x: 100, y: 0, z: 100 }, ...ON });
  assert.equal(moved.ok, true, JSON.stringify(moved));
  assert.equal(moved.buildingId, first.buildingId);
  assert.equal(moved.moved, true);
  assert.deepEqual(moved.position, { x: 100, y: 0, z: 100 });
  const row = db.prepare("SELECT x,z FROM world_buildings WHERE id=?").get(first.buildingId);
  assert.equal(row.x, 100); assert.equal(row.z, 100);
  const again = await placeWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId: "w",
    position: { x: 100, y: 0, z: 100 }, ...ON });
  assert.equal(again.moved, false);
  for (const position of [{ x: 1e308, y: 0, z: 0 }, { x: 100001, y: 0, z: 0 }, { x: "0", y: 0, z: 0 }]) {
    const r = await placeWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId: "w", position, ...ON });
    assert.equal(r.ok, false, JSON.stringify(position));
    assert.match(r.error, /position/);
  }
});

test("pass2 migration 560: predicate/direction/types/PK/without-rowid/index-squat shapes", () => {
  const shapes = {
    "wrong predicate": (db) => { up560(db); db.exec(`DROP INDEX idx_world_physics_key;
      CREATE UNIQUE INDEX idx_world_physics_key ON conkay_world_physics_results(owner_id,idempotency_key)
      WHERE owner_id<>'u1';
      INSERT INTO conkay_world_physics_results(id,owner_id,idempotency_key) VALUES('a','u1','k'),('b','u1','k')`); },
    "lookup ASC": (db) => { up560(db); db.exec(`DROP INDEX idx_world_physics_lookup;
      CREATE INDEX idx_world_physics_lookup ON conkay_world_physics_results(owner_id,design_id,world_id,checked_at ASC)`); },
    "wrong types no PK dup ids": (db) => db.exec(`CREATE TABLE conkay_world_physics_results
      (id TEXT, owner_id INTEGER, checked_at TEXT);
      INSERT INTO conkay_world_physics_results VALUES('a',1,'x'),('a',1,'y')`),
    "without rowid dup keys": (db) => db.exec(`CREATE TABLE conkay_world_physics_results
      (id TEXT PRIMARY KEY, owner_id TEXT, idempotency_key TEXT) WITHOUT ROWID;
      INSERT INTO conkay_world_physics_results VALUES('a','u','k'),('b','u','k')`),
    "index name table squat": (db) => db.exec(`CREATE TABLE idx_world_physics_key (note TEXT);
      INSERT INTO idx_world_physics_key VALUES('keep me')`),
  };
  for (const [name, setup] of Object.entries(shapes)) {
    const db = new Database(":memory:");
    setup(db);
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    assert.equal(hasWorldPhysicsSchema(db), true, name);
    if (name === "wrong predicate" || name === "without rowid dup keys") {
      const rows = db.prepare("SELECT idempotency_key FROM conkay_world_physics_results ORDER BY id").all();
      assert.equal(rows.length, 2, name);
      assert.equal(rows.filter((r) => r.idempotency_key === "k").length, 1, name);
    }
    if (name === "wrong types no PK dup ids") {
      const rows = db.prepare("SELECT id, owner_id FROM conkay_world_physics_results ORDER BY rowid").all();
      assert.equal(rows.length, 2, "both rows preserved");
      assert.notEqual(rows[0].id, rows[1].id);
      assert.equal(rows[0].owner_id, "1");
    }
    if (name === "index name table squat") {
      const kept = db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'idx_world_physics_key_squat%'").all();
      assert.equal(kept.length, 1, "squat table renamed, rows preserved");
      assert.equal(db.prepare(`SELECT note FROM "${kept[0].name}"`).get().note, "keep me");
    }
    db.close();
  }
});

test("pass3 migration 560: non-table squats renamed aside, constraint table rebuilt", () => {
  const shapes = {
    "view squat on table name": {
      setup: (db) => db.exec(
        "CREATE VIEW conkay_world_physics_results AS SELECT 'keep me' AS note"),
      kept: (db) => {
        const v = db.prepare(
          "SELECT name FROM sqlite_master WHERE type='view' AND name LIKE 'conkay_world_physics_results_squat%'").all();
        assert.equal(v.length, 1, "view renamed aside");
        assert.equal(db.prepare(`SELECT note FROM "${v[0].name}"`).get().note, "keep me");
      },
    },
    "trigger squat on index name": {
      setup: (db) => db.exec(`CREATE TABLE squat_host (x TEXT);
        CREATE TRIGGER idx_world_physics_lookup AFTER INSERT ON squat_host
        BEGIN SELECT 1; END`),
      kept: (db) => assert.equal(db.prepare(
        "SELECT COUNT(*) c FROM sqlite_master WHERE type='trigger' AND name LIKE 'idx_world_physics_lookup_squat%'").get().c, 1),
    },
    "view squat on index name": {
      setup: (db) => db.exec(
        "CREATE VIEW idx_world_physics_key AS SELECT 'keep me' AS note"),
      kept: (db) => {
        const v = db.prepare(
          "SELECT name FROM sqlite_master WHERE type='view' AND name LIKE 'idx_world_physics_key_squat%'").all();
        assert.equal(v.length, 1, "view renamed aside");
        assert.equal(db.prepare(`SELECT note FROM "${v[0].name}"`).get().note, "keep me");
      },
    },
    "trigger squat on table name": {
      setup: (db) => db.exec(`CREATE TABLE squat_host (x TEXT);
        CREATE TRIGGER conkay_world_physics_results AFTER INSERT ON squat_host
        BEGIN SELECT 1; END`),
      kept: (db) => assert.equal(db.prepare(
        "SELECT COUNT(*) c FROM sqlite_master WHERE type='trigger' AND name LIKE 'conkay_world_physics_results_squat%'").get().c, 1),
    },
    "index squat on table name": {
      setup: (db) => db.exec(`CREATE TABLE squat_host (x TEXT);
        CREATE INDEX conkay_world_physics_results ON squat_host (x)`),
      kept: (db) => assert.equal(db.prepare(
        `SELECT COUNT(*) c FROM sqlite_master WHERE type='index'
         AND name LIKE 'conkay_world_physics_results_squat%' AND tbl_name='squat_host'`).get().c, 1),
    },
    "trigger sharing index name beside canonical table": {
      setup: (db) => { up560(db); db.exec(`INSERT INTO conkay_world_physics_results
        (id, owner_id) VALUES ('old', 'u2');
        CREATE TABLE squat_host (x TEXT);
        CREATE TRIGGER idx_world_physics_lookup AFTER INSERT ON squat_host
        BEGIN SELECT 1; END`); },
      kept: (db) => {
        assert.equal(db.prepare(
          "SELECT COUNT(*) c FROM sqlite_master WHERE type='trigger' AND name LIKE 'idx_world_physics_lookup_squat%'").get().c, 1);
        assert.equal(db.prepare(
          "SELECT owner_id FROM conkay_world_physics_results WHERE id='old'").get().owner_id, "u2");
      },
    },
    "CHECK constraint rejects valid owner": {
      setup: (db) => db.exec(`CREATE TABLE conkay_world_physics_results
        (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL DEFAULT '',
         CHECK (owner_id <> 'u1'));
        INSERT INTO conkay_world_physics_results VALUES ('old', 'u2')`),
      kept: (db) => assert.equal(db.prepare(
        "SELECT owner_id FROM conkay_world_physics_results WHERE id='old'").get().owner_id, "u2"),
    },
    "UNIQUE constraint rejects valid rows": {
      setup: (db) => db.exec(`CREATE TABLE conkay_world_physics_results
        (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL DEFAULT '',
         design_id TEXT NOT NULL DEFAULT '', UNIQUE (design_id));
        INSERT INTO conkay_world_physics_results VALUES ('old', 'u2', 'd1')`),
      kept: (db) => assert.equal(db.prepare(
        "SELECT owner_id FROM conkay_world_physics_results WHERE id='old'").get().owner_id, "u2"),
    },
  };
  for (const [name, { setup, kept }] of Object.entries(shapes)) {
    const db = new Database(":memory:");
    setup(db);
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    assert.equal(hasWorldPhysicsSchema(db), true, name);
    kept(db);
    // A valid row the old shape rejected must insert after repair.
    db.prepare(`INSERT INTO conkay_world_physics_results
      (id, owner_id, design_id, idempotency_key) VALUES ('new1', 'u1', 'd1', 'k1')`).run();
    db.prepare(`INSERT INTO conkay_world_physics_results
      (id, owner_id, design_id, idempotency_key) VALUES ('new2', 'u1', 'd1', 'k2')`).run();
    ensureWorldPhysicsSchema(db);
    assert.equal(hasWorldPhysicsSchema(db), true, `${name} idempotent`);
    db.close();
  }
});

test("pass4 migration 560: extra objects, collate/predicate, FK rebuild, temp squat", () => {
  const insert = (db, id, owner, key) => db.prepare(`INSERT INTO conkay_world_physics_results
    (id, owner_id, design_id, idempotency_key) VALUES (?, ?, 'd1', ?)`).run(id, owner, key);
  const shapes = {
    "extra unique index on canonical": {
      setup: (db) => { up560(db); insert(db, "old", "u1", "k0");
        db.exec("CREATE UNIQUE INDEX evil ON conkay_world_physics_results(owner_id)"); },
      kept: (db) => {
        const idx = db.prepare(`SELECT name, tbl_name FROM sqlite_master
          WHERE type='index' AND name LIKE 'evil_squat%'`).all();
        assert.equal(idx.length, 1, "extra index preserved aside detached");
        assert.notEqual(idx[0].tbl_name, "conkay_world_physics_results");
        assert.equal(db.prepare("SELECT owner_id FROM conkay_world_physics_results WHERE id='old'").get().owner_id, "u1");
      },
      after: (db) => insert(db, "new1", "u1", "k1"),
    },
    "abort trigger on canonical": {
      setup: (db) => { up560(db); insert(db, "old", "u2", "k0");
        db.exec(`CREATE TRIGGER evil_trg BEFORE INSERT ON conkay_world_physics_results
          WHEN NEW.owner_id='u1' BEGIN SELECT RAISE(ABORT, 'no'); END`); },
      kept: (db) => {
        const trg = db.prepare(`SELECT name, tbl_name FROM sqlite_master
          WHERE type='trigger' AND name LIKE 'evil_trg_squat%'`).all();
        assert.equal(trg.length, 1, "extra trigger preserved aside detached");
        assert.notEqual(trg[0].tbl_name, "conkay_world_physics_results");
      },
      after: (db) => insert(db, "new1", "u1", "k1"),
    },
    "key index collate nocase": {
      setup: (db) => { up560(db); db.exec(`DROP INDEX idx_world_physics_key;
        CREATE UNIQUE INDEX idx_world_physics_key ON conkay_world_physics_results
        (owner_id COLLATE NOCASE, idempotency_key)
        WHERE idempotency_key IS NOT NULL AND idempotency_key <> ''`); },
      kept: () => {},
      after: (db) => { insert(db, "a", "U1", "k"); insert(db, "b", "u1", "k"); },
    },
    "key predicate extra owner exclusion": {
      setup: (db) => { up560(db); db.exec(`DROP INDEX idx_world_physics_key;
        CREATE UNIQUE INDEX idx_world_physics_key ON conkay_world_physics_results
        (owner_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL AND idempotency_key <> '' AND owner_id <> 'u1'`);
        insert(db, "a", "u1", "k"); insert(db, "b", "u1", "k"); },
      kept: (db) => {
        const rows = db.prepare("SELECT idempotency_key FROM conkay_world_physics_results ORDER BY id").all();
        assert.equal(rows.length, 2, "rows preserved");
        assert.equal(rows.filter((r) => r.idempotency_key === "k").length, 1, "dup key deduped");
      },
      after: (db) => assert.throws(() => insert(db, "c", "u1", "k"), /UNIQUE/),
    },
    "FK cascade child survives rebuild": {
      setup: (db) => { db.pragma("foreign_keys=ON"); db.exec(`CREATE TABLE conkay_world_physics_results
        (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL DEFAULT '', CHECK (owner_id <> 'u1'));
        CREATE TABLE wp_child (id TEXT PRIMARY KEY,
          pid TEXT REFERENCES conkay_world_physics_results(id) ON DELETE CASCADE);
        INSERT INTO conkay_world_physics_results VALUES ('old', 'u2');
        INSERT INTO wp_child VALUES ('c1', 'old')`); },
      kept: (db) => {
        assert.equal(db.prepare("SELECT COUNT(*) c FROM wp_child").get().c, 1, "child row preserved");
        assert.equal(db.prepare("SELECT owner_id FROM conkay_world_physics_results WHERE id='old'").get().owner_id, "u2");
      },
      after: (db) => insert(db, "new1", "u1", "k1"),
    },
    "extra column values preserved aside on rebuild": {
      setup: (db) => db.exec(`CREATE TABLE conkay_world_physics_results
        (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL DEFAULT '', note TEXT,
         CHECK (owner_id <> 'u1'));
        INSERT INTO conkay_world_physics_results VALUES ('old', 'u2', 'keepme')`),
      kept: (db) => {
        const aside = db.prepare(`SELECT name FROM sqlite_master WHERE type='table'
          AND name LIKE 'conkay_world_physics_results_squat%'`).all();
        assert.equal(aside.length, 1, "old table preserved aside");
        assert.equal(db.prepare(`SELECT note FROM "${aside[0].name}" WHERE id='old'`).get().note, "keepme");
        assert.equal(db.prepare("SELECT owner_id FROM conkay_world_physics_results WHERE id='old'").get().owner_id, "u2");
      },
      after: (db) => insert(db, "new1", "u1", "k1"),
    },
    "temp view squat beside canonical": {
      setup: (db) => { up560(db); insert(db, "old", "u2", "k0");
        db.exec("CREATE TEMP VIEW conkay_world_physics_results AS SELECT 'keep me' AS note"); },
      kept: (db) => {
        const v = db.prepare(`SELECT name FROM sqlite_temp_master WHERE type='view'
          AND name LIKE 'conkay_world_physics_results_squat%'`).all();
        assert.equal(v.length, 1, "temp view preserved aside");
        assert.equal(db.prepare(`SELECT note FROM "${v[0].name}"`).get().note, "keep me");
        assert.equal(db.prepare("SELECT owner_id FROM conkay_world_physics_results WHERE id='old'").get().owner_id, "u2");
      },
      after: (db) => insert(db, "new1", "u1", "k1"),
    },
  };
  for (const [name, { setup, kept, after }] of Object.entries(shapes)) {
    const db = new Database(":memory:");
    setup(db);
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    assert.equal(hasWorldPhysicsSchema(db), true, name);
    kept(db);
    after(db);
    ensureWorldPhysicsSchema(db);
    assert.equal(hasWorldPhysicsSchema(db), true, `${name} idempotent`);
    db.close();
  }
});

test("pass5 migration 560: schema-qualified trigger ON + body refs detach, ensure converges", () => {
  const T = "conkay_world_physics_results";
  const insert = (db, id, owner, key) => db.prepare(`INSERT INTO ${T}
    (id, owner_id, design_id, idempotency_key) VALUES (?, ?, 'd1', ?)`).run(id, owner, key);
  const snapshots = (db) => db.prepare(`SELECT name FROM sqlite_master
    WHERE type='table' AND name LIKE '${T}_squat%'`).all();
  // Schema-qualified ON target, every quoting form: the abort
  // trigger must detach onto the aside snapshot, not stay live on
  // canonical under the aside name spawning a snapshot per ensure.
  for (const on of [`main.${T}`, `"main"."${T}"`, `[main].[${T}]`, `\`main\`.\`${T}\``]) {
    const db = new Database(":memory:");
    up560(db); insert(db, "old", "u2", "k0");
    db.exec(`CREATE TRIGGER evil BEFORE INSERT ON ${on}
      WHEN NEW.owner_id='u1' BEGIN SELECT RAISE(ABORT, 'no'); END`);
    assert.equal(hasWorldPhysicsSchema(db), false, `ON ${on} has=false before`);
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    assert.equal(hasWorldPhysicsSchema(db), true, `ON ${on} converges has=true`);
    assert.equal(snapshots(db).length, 1, `ON ${on} one aside snapshot, no repeats`);
    const trg = db.prepare(`SELECT name, tbl_name FROM sqlite_master
      WHERE type='trigger' AND name LIKE 'evil_squat%'`).all();
    assert.equal(trg.length, 1, `ON ${on} trigger preserved aside once`);
    assert.notEqual(trg[0].tbl_name, T, `ON ${on} trigger detached from canonical`);
    insert(db, "new1", "u1", "k1"); // abort no longer live on canonical
    assert.equal(db.prepare(`SELECT owner_id FROM ${T} WHERE id='old'`).get().owner_id, "u2");
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM "${snapshots(db)[0].name}"`).get().c, 1,
      `ON ${on} aside snapshot keeps old row`);
    db.close();
  }
  // Aside trigger body INSERT INTO canonical must be rewritten to
  // the aside table: firing the preserved copy writes aside, never
  // canonical. (SQLite forbids schema-qualified INSERT/UPDATE/
  // DELETE inside triggers, so body write refs are bare/quoted;
  // schema-qualified refs arrive via SELECT … FROM.)
  const bodyShapes = [
    ...[T, `"${T}"`, `[${T}]`, `\`${T}\``].map((ref) => ({
      label: `INSERT INTO ${ref}`,
      stmt: `INSERT INTO ${ref} (id, owner_id, design_id)
        VALUES ('echo-' || NEW.id, NEW.owner_id, 'd1')`,
    })),
    { label: "INSERT INTO T SELECT FROM main.T",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || id, owner_id, 'd1' FROM main."${T}" WHERE id = NEW.id` },
  ];
  for (const { label: ref, stmt } of bodyShapes) {
    const db = new Database(":memory:");
    up560(db); insert(db, "old", "u2", "k0");
    db.exec(`CREATE TRIGGER echo AFTER INSERT ON ${T} BEGIN ${stmt}; END`);
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    assert.equal(hasWorldPhysicsSchema(db), true, `body ${ref} converges`);
    assert.equal(snapshots(db).length, 1, `body ${ref} one aside snapshot`);
    const trg = db.prepare(`SELECT tbl_name, sql FROM sqlite_master
      WHERE type='trigger' AND name LIKE 'echo_squat%'`).get();
    assert.ok(trg, `body ${ref} trigger preserved aside`);
    assert.notEqual(trg.tbl_name, T, `body ${ref} trigger on aside`);
    const canonBefore = db.prepare(`SELECT COUNT(*) c FROM ${T}`).get().c;
    db.prepare(`INSERT INTO "${trg.tbl_name}" (id, owner_id, design_id)
      VALUES ('probe', 'u9', 'd1')`).run();
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM ${T}`).get().c, canonBefore,
      `body ${ref} aside insert writes nothing canonical`);
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM "${trg.tbl_name}" WHERE id='echo-probe'`).get().c, 1,
      `body ${ref} aside insert echoes into aside`);
    insert(db, "new1", "u1", "k1");
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM ${T} WHERE id='echo-new1'`).get().c, 0,
      `body ${ref} canonical insert does not fire aside trigger`);
    db.close();
  }
  // UPDATE body ref likewise: aside firing rewrites the aside row,
  // canonical row with the same id is untouched.
  {
    const db = new Database(":memory:");
    up560(db); insert(db, "old", "u2", "k0");
    db.exec(`CREATE TRIGGER mark AFTER INSERT ON ${T} BEGIN
      UPDATE ${T} SET owner_id = 'echoed' WHERE id = 'old'; END`);
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    assert.equal(hasWorldPhysicsSchema(db), true, "UPDATE body converges");
    assert.equal(snapshots(db).length, 1, "UPDATE body one aside snapshot");
    const trg = db.prepare(`SELECT tbl_name FROM sqlite_master
      WHERE type='trigger' AND name LIKE 'mark_squat%'`).get();
    // Aside snapshot carries the canonical PK arbiter (pass11), so
    // firing is via a probe row, not a duplicate 'old' insert.
    db.prepare(`INSERT INTO "${trg.tbl_name}" (id, owner_id, design_id)
      VALUES ('probe', 'u9', 'd1')`).run();
    assert.equal(db.prepare(`SELECT owner_id FROM "${trg.tbl_name}" WHERE id='old'`).get().owner_id, "echoed");
    assert.equal(db.prepare(`SELECT owner_id FROM ${T} WHERE id='old'`).get().owner_id, "u2",
      "UPDATE body aside firing leaves canonical untouched");
    db.close();
  }
});

test("pass6 migration 560: comments are whitespace, comma-join/paren body refs detach", () => {
  const T = "conkay_world_physics_results";
  const insert = (db, id, owner, key) => db.prepare(`INSERT INTO ${T}
    (id, owner_id, design_id, idempotency_key) VALUES (?, ?, 'd1', ?)`).run(id, owner, key);
  const snapshots = (db) => db.prepare(`SELECT name FROM sqlite_master
    WHERE type='table' AND name LIKE '${T}_squat%'`).all();
  // Comments are whitespace to SQLite: ON target with a comment in
  // every gap must still detach, converge, one stable snapshot.
  for (const on of [`/*x*/ main.${T}`, `--x\n main.${T}`, `main /*x*/ . ${T}`,
    `/*x*/ /*y*/ "main" /*x*/ . /*x*/ "${T}"`]) {
    const db = new Database(":memory:");
    up560(db); insert(db, "old", "u2", "k0");
    db.exec(`CREATE TRIGGER evil BEFORE INSERT ON ${on}
      WHEN NEW.owner_id='u1' BEGIN SELECT RAISE(ABORT, 'no'); END`);
    assert.equal(hasWorldPhysicsSchema(db), false, `ON ${on} has=false before`);
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    assert.equal(hasWorldPhysicsSchema(db), true, `ON ${on} converges has=true`);
    assert.equal(snapshots(db).length, 1, `ON ${on} one aside snapshot, stable`);
    const trg = db.prepare(`SELECT name, tbl_name FROM sqlite_master
      WHERE type='trigger' AND name LIKE 'evil_squat%'`).all();
    assert.equal(trg.length, 1, `ON ${on} trigger preserved aside once`);
    assert.notEqual(trg[0].tbl_name, T, `ON ${on} trigger detached from canonical`);
    insert(db, "new1", "u1", "k1"); // abort no longer live on canonical
    assert.equal(db.prepare(`SELECT owner_id FROM ${T} WHERE id='old'`).get().owner_id, "u2");
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM "${snapshots(db)[0].name}"`).get().c, 1,
      `ON ${on} aside snapshot keeps old row`);
    db.close();
  }
  // Body refs with comments in keyword/schema-dot gaps, comma-join
  // second refs and parenthesized table factors: firing the
  // preserved aside copy echoes aside only, canonical delta 0.
  // The aside-only probe row makes a canonical read visible: echo
  // is missing if any factor still reads canonical.
  const echoShapes = [
    { label: "INSERT INTO /*x*/ T",
      stmt: `INSERT INTO /*x*/ ${T} (id, owner_id, design_id)
        VALUES ('echo-' || NEW.id, NEW.owner_id, 'd1')` },
    { label: "FROM /*x*/ T",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || id, owner_id, 'd1' FROM /*x*/ ${T} WHERE id = NEW.id` },
    { label: "JOIN /*x*/ T",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || a.id, a.owner_id, 'd1' FROM ${T} a
        JOIN /*x*/ ${T} b ON b.id = a.id WHERE a.id = NEW.id` },
    { label: "FROM main /*x*/ . T",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || id, owner_id, 'd1' FROM main /*x*/ . ${T} WHERE id = NEW.id` },
    { label: "comma-join FROM T a, T b",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || a.id, a.owner_id, 'd1' FROM ${T} a, ${T} b
        WHERE a.id = NEW.id AND b.id = a.id` },
    { label: "comma-join FROM T a, (T) b",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || a.id, a.owner_id, 'd1' FROM ${T} a, (${T}) b
        WHERE a.id = NEW.id AND b.id = a.id` },
    { label: "parenthesized FROM (T)",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || id, owner_id, 'd1' FROM (${T}) WHERE id = NEW.id` },
    { label: "parenthesized JOIN (T) b",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || a.id, a.owner_id, 'd1' FROM ${T} a
        JOIN (${T}) b ON b.id = a.id WHERE a.id = NEW.id` },
    { label: "parenthesized comma FROM (T a, T b)",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || a.id, a.owner_id, 'd1' FROM (${T} a, ${T} b)
        WHERE a.id = NEW.id AND b.id = a.id` },
    { label: "qualifier comment dots main /*x*/ . T /*x*/ . id",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || main /*x*/ . ${T} /*x*/ . id, owner_id, 'd1'
        FROM ${T} WHERE id = NEW.id` },
  ];
  for (const { label, stmt } of echoShapes) {
    const db = new Database(":memory:");
    up560(db); insert(db, "old", "u2", "k0");
    db.exec(`CREATE TRIGGER echo AFTER INSERT ON ${T} BEGIN ${stmt}; END`);
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    assert.equal(hasWorldPhysicsSchema(db), true, `body ${label} converges`);
    assert.equal(snapshots(db).length, 1, `body ${label} one aside snapshot, stable`);
    const trg = db.prepare(`SELECT tbl_name, sql FROM sqlite_master
      WHERE type='trigger' AND name LIKE 'echo_squat%'`).get();
    assert.ok(trg, `body ${label} trigger preserved aside`);
    assert.notEqual(trg.tbl_name, T, `body ${label} trigger on aside`);
    const canonBefore = db.prepare(`SELECT COUNT(*) c FROM ${T}`).get().c;
    db.prepare(`INSERT INTO "${trg.tbl_name}" (id, owner_id, design_id)
      VALUES ('probe', 'u9', 'd1')`).run();
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM ${T}`).get().c, canonBefore,
      `body ${label} aside insert writes nothing canonical`);
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM "${trg.tbl_name}" WHERE id='echo-probe'`).get().c, 1,
      `body ${label} echo lands aside (no factor reads canonical)`);
    insert(db, "new1", "u1", "k1");
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM ${T} WHERE id='echo-new1'`).get().c, 0,
      `body ${label} canonical insert does not fire aside trigger`);
    db.close();
  }
  // DELETE FROM /*x*/ T and UPDATE /*x*/ T: aside firing touches
  // aside only; the canonical row with the same id survives.
  {
    const db = new Database(":memory:");
    up560(db); insert(db, "old", "u2", "k0");
    db.exec(`CREATE TRIGGER wipe AFTER INSERT ON ${T} BEGIN
      DELETE FROM /*x*/ ${T} WHERE id = 'old'; END`);
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    assert.equal(hasWorldPhysicsSchema(db), true, "DELETE FROM /*x*/ converges");
    assert.equal(snapshots(db).length, 1, "DELETE FROM /*x*/ one snapshot");
    const trg = db.prepare(`SELECT tbl_name FROM sqlite_master
      WHERE type='trigger' AND name LIKE 'wipe_squat%'`).get();
    db.prepare(`INSERT INTO "${trg.tbl_name}" (id, owner_id, design_id)
      VALUES ('probe', 'u9', 'd1')`).run();
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM "${trg.tbl_name}" WHERE id='old'`).get().c, 0,
      "DELETE aside old deleted");
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM ${T} WHERE id='old'`).get().c, 1,
      "DELETE canonical old kept");
    db.close();
  }
  {
    const db = new Database(":memory:");
    up560(db); insert(db, "old", "u2", "k0");
    db.exec(`CREATE TRIGGER mark AFTER INSERT ON ${T} BEGIN
      UPDATE /*x*/ ${T} SET owner_id = 'echoed' WHERE id = 'old'; END`);
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    assert.equal(hasWorldPhysicsSchema(db), true, "UPDATE /*x*/ converges");
    assert.equal(snapshots(db).length, 1, "UPDATE /*x*/ one snapshot");
    const trg = db.prepare(`SELECT tbl_name FROM sqlite_master
      WHERE type='trigger' AND name LIKE 'mark_squat%'`).get();
    db.prepare(`INSERT INTO "${trg.tbl_name}" (id, owner_id, design_id)
      VALUES ('probe', 'u9', 'd1')`).run();
    assert.equal(db.prepare(`SELECT owner_id FROM "${trg.tbl_name}" WHERE id='old'`).get().owner_id, "echoed");
    assert.equal(db.prepare(`SELECT owner_id FROM ${T} WHERE id='old'`).get().owner_id, "u2",
      "UPDATE /*x*/ aside firing leaves canonical untouched");
    db.close();
  }
  // Literals and comments preserved verbatim while real refs
  // around them rewrite: a comment is a gap, never matched inside.
  {
    const db = new Database(":memory:");
    up560(db); insert(db, "old", "u2", "k0");
    db.exec(`CREATE TRIGGER echo AFTER INSERT ON ${T} BEGIN
      -- don't FROM ${T}
      INSERT INTO /*x*/ ${T} (id, owner_id, design_id)
      VALUES ('echo-' || NEW.id, 'keep FROM ${T} -- x', 'd1'); END`);
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    assert.equal(hasWorldPhysicsSchema(db), true, "literal/comment converges");
    const trg = db.prepare(`SELECT tbl_name, sql FROM sqlite_master
      WHERE type='trigger' AND name LIKE 'echo_squat%'`).get();
    assert.ok(trg.sql.includes(`'keep FROM ${T} -- x'`), `literal verbatim: ${trg.sql}`);
    assert.ok(trg.sql.includes(`-- don't FROM ${T}`), `comment verbatim: ${trg.sql}`);
    const canonBefore = db.prepare(`SELECT COUNT(*) c FROM ${T}`).get().c;
    db.prepare(`INSERT INTO "${trg.tbl_name}" (id, owner_id, design_id)
      VALUES ('probe', 'u9', 'd1')`).run();
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM ${T}`).get().c, canonBefore,
      "literal/comment aside insert writes nothing canonical");
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM "${trg.tbl_name}" WHERE id='echo-probe'`).get().c, 1,
      "literal/comment echo lands aside");
    db.close();
  }
});

test("pass7 migration 560: nested-paren comma factors + INDEXED BY detach aside", () => {
  const T = "conkay_world_physics_results";
  const insert = (db, id, owner, key) => db.prepare(`INSERT INTO ${T}
    (id, owner_id, design_id, idempotency_key) VALUES (?, ?, 'd1', ?)`).run(id, owner, key);
  const snapshots = (db) => db.prepare(`SELECT name FROM sqlite_master
    WHERE type='table' AND name LIKE '${T}_squat%'`).all();
  // Comma factor inside nested factor parens, and INDEXED BY hints
  // naming canonical indexes: firing the preserved aside copy
  // echoes aside only (aside-only probe row makes a canonical read
  // visible), canonical delta 0, no `no such index` throw.
  const echoShapes = [
    { label: "nested comma FROM ((T a, T b))",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || a.id, a.owner_id, 'd1' FROM ((${T} a, ${T} b))
        WHERE a.id = NEW.id AND b.id = a.id` },
    { label: "triple-paren comma FROM (((T a, T b)))",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || a.id, a.owner_id, 'd1' FROM (((${T} a, ${T} b)))
        WHERE a.id = NEW.id AND b.id = a.id` },
    { label: "nested comma JOIN ((T a, T b))",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || a.id, a.owner_id, 'd1' FROM ${T} x
        JOIN ((${T} a, ${T} b)) ON a.id = x.id AND b.id = a.id
        WHERE x.id = NEW.id` },
    { label: "comment-paren comma FROM ( /*x*/ (T a, T b))",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || a.id, a.owner_id, 'd1' FROM ( /*x*/ (${T} a, ${T} b))
        WHERE a.id = NEW.id AND b.id = a.id` },
    { label: "INDEXED BY lookup",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || id, owner_id, 'd1' FROM ${T}
        INDEXED BY idx_world_physics_lookup WHERE id = NEW.id` },
    { label: "INDEXED BY key, alias + quoted + comments",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || a.id, a.owner_id, 'd1' FROM ${T} AS a
        INDEXED /*x*/ BY /*x*/ "idx_world_physics_key" WHERE a.id = NEW.id` },
    { label: "NOT INDEXED stays usable",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || id, owner_id, 'd1' FROM ${T} NOT INDEXED
        WHERE id = NEW.id` },
  ];
  for (const { label, stmt } of echoShapes) {
    const db = new Database(":memory:");
    up560(db); insert(db, "old", "u2", "k0");
    db.exec(`CREATE TRIGGER echo AFTER INSERT ON ${T} BEGIN ${stmt}; END`);
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    assert.equal(hasWorldPhysicsSchema(db), true, `body ${label} converges`);
    assert.equal(snapshots(db).length, 1, `body ${label} one aside snapshot, stable`);
    const trg = db.prepare(`SELECT tbl_name, sql FROM sqlite_master
      WHERE type='trigger' AND name LIKE 'echo_squat%'`).get();
    assert.ok(trg, `body ${label} trigger preserved aside`);
    assert.notEqual(trg.tbl_name, T, `body ${label} trigger on aside`);
    const canonBefore = db.prepare(`SELECT COUNT(*) c FROM ${T}`).get().c;
    db.prepare(`INSERT INTO "${trg.tbl_name}" (id, owner_id, design_id)
      VALUES ('probe', 'u9', 'd1')`).run();
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM ${T}`).get().c, canonBefore,
      `body ${label} aside insert writes nothing canonical`);
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM "${trg.tbl_name}" WHERE id='echo-probe'`).get().c, 1,
      `body ${label} echo lands aside (no factor reads canonical)`);
    insert(db, "new1", "u1", "k1");
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM ${T} WHERE id='echo-new1'`).get().c, 0,
      `body ${label} canonical insert does not fire aside trigger`);
    db.close();
  }
  // Subquery select-list comma is not a table list: the column
  // named like the table must not rewrite, while the real FROM
  // factor inside the subquery detaches.
  {
    const db = new Database(":memory:");
    up560(db); insert(db, "old", "u2", "k0");
    // A real column named like the table, so the select-list ref
    // is executable and must stay a column, not become the aside.
    db.exec(`ALTER TABLE ${T} ADD COLUMN "${T}" TEXT`);
    db.exec(`CREATE TRIGGER echo AFTER INSERT ON ${T} BEGIN
      INSERT INTO ${T} (id, owner_id, design_id)
      SELECT 'echo-' || id, owner_id, 'd1' FROM ${T}
      WHERE id = NEW.id
        AND EXISTS (SELECT ${T}, id FROM ${T} WHERE id = NEW.id)
        AND EXISTS (SELECT 1 FROM ((${T} a, ${T} b))
          WHERE a.id = NEW.id AND b.id = a.id);
      END`);
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    assert.equal(hasWorldPhysicsSchema(db), true, "subquery guard converges");
    assert.equal(snapshots(db).length, 1, "subquery guard one snapshot");
    const trg = db.prepare(`SELECT tbl_name, sql FROM sqlite_master
      WHERE type='trigger' AND name LIKE 'echo_squat%'`).get();
    assert.ok(trg.sql.includes(`SELECT ${T},`), `select-list column verbatim: ${trg.sql}`);
    const canonBefore = db.prepare(`SELECT COUNT(*) c FROM ${T}`).get().c;
    db.prepare(`INSERT INTO "${trg.tbl_name}" (id, owner_id, design_id)
      VALUES ('probe', 'u9', 'd1')`).run();
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM ${T}`).get().c, canonBefore,
      "subquery guard aside insert writes nothing canonical");
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM "${trg.tbl_name}" WHERE id='echo-probe'`).get().c, 1,
      "subquery guard echo lands aside");
    db.close();
  }
  // INDEXED BY on another table is that table's hint, preserved.
  {
    const db = new Database(":memory:");
    up560(db); insert(db, "old", "u2", "k0");
    db.exec(`CREATE TABLE other_rows (id TEXT PRIMARY KEY, owner_id TEXT);
      CREATE INDEX idx_other_rows ON other_rows (owner_id);
      INSERT INTO other_rows VALUES ('probe', 'u9');`);
    db.exec(`CREATE TRIGGER echo AFTER INSERT ON ${T} BEGIN
      INSERT INTO ${T} (id, owner_id, design_id)
      SELECT 'echo-' || id, owner_id, 'd1' FROM other_rows
      INDEXED BY idx_other_rows WHERE id = NEW.id; END`);
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    assert.equal(hasWorldPhysicsSchema(db), true, "other INDEXED BY converges");
    const trg = db.prepare(`SELECT tbl_name, sql FROM sqlite_master
      WHERE type='trigger' AND name LIKE 'echo_squat%'`).get();
    assert.ok(trg.sql.includes("INDEXED BY idx_other_rows"),
      `other-table hint preserved: ${trg.sql}`);
    const canonBefore = db.prepare(`SELECT COUNT(*) c FROM ${T}`).get().c;
    db.prepare(`INSERT INTO "${trg.tbl_name}" (id, owner_id, design_id)
      VALUES ('probe', 'u9', 'd1')`).run();
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM ${T}`).get().c, canonBefore,
      "other INDEXED BY aside insert writes nothing canonical");
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM "${trg.tbl_name}" WHERE id='echo-probe'`).get().c, 1,
      "other INDEXED BY echo lands aside");
    db.close();
  }
});

test("pass8 migration 560: doubled-quote escapes in quoted identifiers detach aside", () => {
  const T = "conkay_world_physics_results";
  const insert = (db, id, owner, key) => db.prepare(`INSERT INTO ${T}
    (id, owner_id, design_id, idempotency_key) VALUES (?, ?, 'd1', ?)`).run(id, owner, key);
  const snapshots = (db) => db.prepare(`SELECT name FROM sqlite_master
    WHERE type='table' AND name LIKE '${T}_squat%'`).all();
  // SQLite quoted identifiers escape an embedded quote by doubling
  // it ("a""b", `a``b`). IDENT must match the whole identifier:
  // stopping at the first doubled quote kept INDEXED BY hints on
  // the aside copy (no such index when fired), mangled the ref
  // after an escaped-quote index name, made ensure throw on the
  // backtick form, and recreated extra indexes under mangled names.
  const BT = "`";
  const echoShapes = [
    { label: 'escaped-quote alias AS "a""b" + INDEXED BY',
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || "a""b".id, "a""b".owner_id, 'd1'
        FROM ${T} AS "a""b" INDEXED BY idx_world_physics_lookup
        WHERE "a""b".id = NEW.id` },
    { label: "escaped-quote alias AS `a``b` + INDEXED BY",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || ${BT}a${BT}${BT}b${BT}.id, ${BT}a${BT}${BT}b${BT}.owner_id, 'd1'
        FROM ${T} AS ${BT}a${BT}${BT}b${BT} INDEXED BY idx_world_physics_lookup
        WHERE ${BT}a${BT}${BT}b${BT}.id = NEW.id` },
    { label: 'escaped-quote index INDEXED BY "idx""evil"',
      setup: `CREATE INDEX "idx""evil" ON ${T} (owner_id)`,
      asideIndexPrefix: 'idx"evil_squat560',
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || id, owner_id, 'd1' FROM ${T}
        INDEXED BY "idx""evil" WHERE id = NEW.id` },
    { label: "escaped-quote index INDEXED BY `idx``evil`",
      setup: `CREATE INDEX ${BT}idx${BT}${BT}evil${BT} ON ${T} (owner_id)`,
      asideIndexPrefix: 'idx`evil_squat560',
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || id, owner_id, 'd1' FROM ${T}
        INDEXED BY ${BT}idx${BT}${BT}evil${BT} WHERE id = NEW.id` },
    { label: 'escaped-quote trigger name "echo""x" + INDEXED BY',
      triggerName: '"echo""x"',
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || id, owner_id, 'd1' FROM ${T}
        INDEXED BY idx_world_physics_lookup WHERE id = NEW.id` },
  ];
  for (const { label, stmt, setup, asideIndexPrefix, triggerName } of echoShapes) {
    const db = new Database(":memory:");
    up560(db); insert(db, "old", "u2", "k0");
    if (setup) db.exec(setup);
    db.exec(`CREATE TRIGGER ${triggerName || "echo"} AFTER INSERT ON ${T}
      BEGIN ${stmt}; END`);
    ensureWorldPhysicsSchema(db);
    const stableCount = snapshots(db).length;
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    assert.equal(hasWorldPhysicsSchema(db), true, `body ${label} converges`);
    assert.equal(snapshots(db).length, stableCount,
      `body ${label} aside snapshots stable across ensures`);
    assert.ok(stableCount >= 1, `body ${label} aside snapshot exists`);
    if (!setup) assert.equal(stableCount, 1, `body ${label} one aside snapshot`);
    const trg = db.prepare(`SELECT tbl_name, sql FROM sqlite_master
      WHERE type='trigger' AND name LIKE 'echo%squat%'`).get();
    assert.ok(trg, `body ${label} trigger preserved aside`);
    assert.notEqual(trg.tbl_name, T, `body ${label} trigger on aside`);
    assert.ok(!/INDEXED\s+BY/i.test(trg.sql),
      `body ${label} hint dropped from aside copy: ${trg.sql}`);
    if (asideIndexPrefix) {
      const idx = db.prepare(`SELECT name FROM sqlite_master
        WHERE type='index' AND name LIKE '%squat560%'`).all()
        .map((r) => r.name);
      assert.ok(idx.some((n) => n.startsWith(asideIndexPrefix)),
        `body ${label} extra index aside name unmangled: ${idx.join(", ")}`);
      assert.ok(!idx.some((n) => /_squat560["`]evil/.test(n)),
        `body ${label} no mangled aside index name: ${idx.join(", ")}`);
    }
    const canonBefore = db.prepare(`SELECT COUNT(*) c FROM ${T}`).get().c;
    db.prepare(`INSERT INTO "${trg.tbl_name}" (id, owner_id, design_id)
      VALUES ('probe', 'u9', 'd1')`).run();
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM ${T}`).get().c, canonBefore,
      `body ${label} aside insert writes nothing canonical`);
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM "${trg.tbl_name}" WHERE id='echo-probe'`).get().c, 1,
      `body ${label} echo lands aside`);
    insert(db, "new1", "u1", "k1");
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM ${T} WHERE id='echo-new1'`).get().c, 0,
      `body ${label} canonical insert does not fire aside trigger`);
    db.close();
  }
});

test("pass9 migration 560: non-ASCII bare + single-quoted identifiers detach aside", () => {
  const T = "conkay_world_physics_results";
  const insert = (db, id, owner, key) => db.prepare(`INSERT INTO ${T}
    (id, owner_id, design_id, idempotency_key) VALUES (?, ?, 'd1', ?)`).run(id, owner, key);
  const snapshots = (db, temp = false) => db.prepare(`SELECT name FROM
    ${temp ? "sqlite_temp_master" : "sqlite_master"}
    WHERE type='table' AND name LIKE '${T}_squat%'`).all();
  // SQLite bare identifiers carry bytes >= 0x80 (café, 表, 🚀) and
  // single-quoted spelling works in identifier positions
  // ('a''b' alias, 'idx''evil' index, 'T' / 'main'.'T' refs).
  // IDENT/tokeniser/mask must speak both: ASCII-only IDENT kept
  // INDEXED BY hints on the aside copy (no such index when fired)
  // and made ensure throw renaming unicode objects; a masked
  // single-quoted token is an identifier spelling in alias / hint
  // / ON / keyword / comma positions, canonical only when its
  // saved text resolves to main/temp/table — string literals and
  // comments stay verbatim.
  const echoShapes = [
    ...["café", "élan", "café", "表", "🚀"].map((alias) => ({
      label: `unicode alias AS ${alias} + INDEXED BY`,
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || ${alias}.id, ${alias}.owner_id, 'd1'
        FROM ${T} AS ${alias} INDEXED BY idx_world_physics_lookup
        WHERE ${alias}.id = NEW.id`,
    })),
    { label: "unicode trigger name echoévil + INDEXED BY",
      triggerName: "echoévil",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || id, owner_id, 'd1' FROM ${T}
        INDEXED BY idx_world_physics_lookup WHERE id = NEW.id` },
    { label: "unicode index INDEXED BY idxévil",
      setup: `CREATE INDEX idxévil ON ${T} (owner_id)`,
      asideIndexPrefix: "idxévil_squat560",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || id, owner_id, 'd1' FROM ${T}
        INDEXED BY idxévil WHERE id = NEW.id` },
    { label: "emoji index INDEXED BY idx🚀",
      setup: `CREATE INDEX idx🚀 ON ${T} (owner_id)`,
      asideIndexPrefix: "idx🚀_squat560",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || id, owner_id, 'd1' FROM ${T}
        INDEXED BY idx🚀 WHERE id = NEW.id` },
    { label: "single-quoted alias AS 'a''b' + INDEXED BY",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || 'a''b'.id, 'a''b'.owner_id, 'd1'
        FROM ${T} AS 'a''b' INDEXED BY idx_world_physics_lookup
        WHERE 'a''b'.id = NEW.id` },
    { label: "single-quoted index INDEXED BY 'idx''evil'",
      setup: `CREATE INDEX 'idx''evil' ON ${T} (owner_id)`,
      asideIndexPrefix: "idx'evil_squat560",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || id, owner_id, 'd1' FROM ${T}
        INDEXED BY 'idx''evil' WHERE id = NEW.id` },
    { label: "single-quoted trigger name 'echo''x' + INDEXED BY",
      triggerName: "'echo''x'",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || id, owner_id, 'd1' FROM ${T}
        INDEXED BY idx_world_physics_lookup WHERE id = NEW.id` },
    { label: "schema-qualified single-quoted trigger 'main'.'echo''x'",
      triggerName: "'main'.'echo''x'",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || id, owner_id, 'd1' FROM ${T}
        INDEXED BY idx_world_physics_lookup WHERE id = NEW.id` },
    { label: "temp single-quoted trigger 'echo''x'",
      triggerName: "'echo''x'", temp: true,
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || id, owner_id, 'd1' FROM ${T}
        INDEXED BY idx_world_physics_lookup WHERE id = NEW.id` },
    { label: "single-quoted ON + INSERT/FROM refs 'T'",
      onRef: `'${T}'`,
      stmt: `INSERT INTO '${T}' (id, owner_id, design_id)
        SELECT 'echo-' || id, owner_id, 'd1' FROM '${T}'
        WHERE id = NEW.id` },
    { label: "single-quoted schema JOIN/comma refs 'main'.T / 'main'.'T' / 'T'",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || a.id, a.owner_id, 'd1' FROM 'main'.${T} a
        JOIN 'main'.'${T}' b ON b.id = a.id, '${T}' c
        WHERE a.id = NEW.id AND c.id = a.id` },
    { label: "single-quoted UPDATE/DELETE refs 'T'",
      seedExtra: (db) => insert(db, "delete-me", "u2", "k9"),
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
          SELECT 'echo-' || id, owner_id, 'd1' FROM ${T} WHERE id = NEW.id;
        UPDATE '${T}' SET owner_id = 'aside-updated' WHERE id = 'old';
        DELETE FROM '${T}' WHERE id = 'delete-me'`,
      check: (db, trg) => {
        assert.equal(db.prepare(`SELECT owner_id FROM ${T} WHERE id='old'`).get().owner_id, "u2",
          "UPDATE 'T' writes nothing canonical");
        assert.equal(db.prepare(`SELECT COUNT(*) c FROM ${T} WHERE id='delete-me'`).get().c, 1,
          "DELETE FROM 'T' deletes nothing canonical");
        assert.equal(db.prepare(`SELECT owner_id FROM "${trg.tbl_name}" WHERE id='old'`).get().owner_id,
          "aside-updated", "UPDATE 'T' lands aside");
        assert.equal(db.prepare(`SELECT COUNT(*) c FROM "${trg.tbl_name}" WHERE id='delete-me'`).get().c, 0,
          "DELETE FROM 'T' lands aside");
      } },
    { label: "literal/comment table-name text verbatim",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || id, '${T}', 'd1' FROM ${T}
        WHERE id = NEW.id AND owner_id <> 'main'
        -- keep FROM '${T}' and 'main' verbatim
        `,
      check: (db, trg) => {
        assert.ok(trg.sql.includes(`'${T}', 'd1'`),
          `string literal verbatim: ${trg.sql}`);
        assert.ok(trg.sql.includes(`-- keep FROM '${T}' and 'main' verbatim`),
          `comment verbatim: ${trg.sql}`);
        assert.equal(db.prepare(`SELECT owner_id FROM "${trg.tbl_name}"
          WHERE id='echo-probe'`).get().owner_id, T,
          "literal echo value lands aside unchanged");
      } },
  ];
  for (const shape of echoShapes) {
    const { label, stmt, setup, asideIndexPrefix, triggerName, onRef, temp } = shape;
    const db = new Database(":memory:");
    up560(db); insert(db, "old", "u2", "k0");
    if (shape.seedExtra) shape.seedExtra(db);
    if (setup) db.exec(setup);
    db.exec(`CREATE ${temp ? "TEMP " : ""}TRIGGER ${triggerName || "echo"}
      AFTER INSERT ON ${onRef || T} BEGIN ${stmt}; END`);
    ensureWorldPhysicsSchema(db);
    const stableCount = snapshots(db, temp).length;
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    assert.equal(hasWorldPhysicsSchema(db), true, `body ${label} converges`);
    assert.equal(snapshots(db, temp).length, stableCount,
      `body ${label} aside snapshots stable across ensures`);
    assert.ok(stableCount >= 1, `body ${label} aside snapshot exists`);
    if (!setup) assert.equal(stableCount, 1, `body ${label} one aside snapshot`);
    const trg = db.prepare(`SELECT tbl_name, sql FROM
      ${temp ? "sqlite_temp_master" : "sqlite_master"}
      WHERE type='trigger' AND name LIKE 'echo%squat%'`).get();
    assert.ok(trg, `body ${label} trigger preserved aside`);
    assert.notEqual(trg.tbl_name, T, `body ${label} trigger on aside`);
    assert.ok(!/INDEXED\s+BY/i.test(trg.sql),
      `body ${label} hint dropped from aside copy: ${trg.sql}`);
    if (asideIndexPrefix) {
      const idx = db.prepare(`SELECT name FROM sqlite_master
        WHERE type='index' AND name LIKE '%squat560%'`).all()
        .map((r) => r.name);
      assert.ok(idx.some((n) => n.startsWith(asideIndexPrefix)),
        `body ${label} extra index aside name unmangled: ${idx.join(", ")}`);
    }
    const canonBefore = db.prepare(`SELECT COUNT(*) c FROM ${T}`).get().c;
    db.prepare(`INSERT INTO "${trg.tbl_name}" (id, owner_id, design_id)
      VALUES ('probe', 'u9', 'd1')`).run();
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM ${T}`).get().c, canonBefore,
      `body ${label} aside insert writes nothing canonical`);
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM "${trg.tbl_name}" WHERE id='echo-probe'`).get().c, 1,
      `body ${label} echo lands aside`);
    if (shape.check) shape.check(db, trg);
    insert(db, "new1", "u1", "k1");
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM ${T} WHERE id='echo-new1'`).get().c, 0,
      `body ${label} canonical insert does not fire aside trigger`);
    db.close();
  }
  // Reserved-name view spelled single-quoted: preserved aside,
  // never dropped to free the canonical index name.
  {
    const db = new Database(":memory:");
    up560(db); insert(db, "old", "u2", "k0");
    db.exec(`DROP INDEX idx_world_physics_lookup;
      CREATE VIEW 'idx_world_physics_lookup' AS SELECT 'keepme' AS x`);
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    assert.equal(hasWorldPhysicsSchema(db), true, "single-quoted view squat converges");
    const view = db.prepare(`SELECT name FROM sqlite_master
      WHERE type='view' AND name LIKE 'idx_world_physics_lookup_squat%'`).get();
    assert.ok(view, "single-quoted view preserved aside");
    assert.equal(db.prepare(`SELECT x FROM "${view.name}"`).get().x, "keepme",
      "preserved view still readable aside");
    assert.ok(db.prepare(`SELECT 1 FROM sqlite_master WHERE type='index'
      AND name='idx_world_physics_lookup' AND tbl_name='${T}'`).get(),
      "canonical lookup index recreated");
    insert(db, "new1", "u1", "k1");
    db.close();
  }
});

test("pass10 migration 560: zero-gap quoted identifiers detach aside", () => {
  const T = "conkay_world_physics_results";
  const insert = (db, id, owner, key) => db.prepare(`INSERT INTO ${T}
    (id, owner_id, design_id, idempotency_key) VALUES (?, ?, 'd1', ?)`).run(id, owner, key);
  const snapshots = (db) => db.prepare(`SELECT name FROM sqlite_master
    WHERE type='table' AND name LIKE '${T}_squat%'`).all();
  // SQLite needs no separator before a quoted identifier or a
  // single-quoted spelling, and stored trigger SQL keeps the
  // zero-gap form verbatim (FROM'T', ON"T", INDEXED BY'idx',
  // AS'café'). Keyword gaps in the detach rewrite must allow a
  // zero gap only before a quoted / masked single-quoted token,
  // never before a bare word (which would merge into the
  // keyword): a whitespace-only gap left ON'T' abort triggers
  // live on canonical spawning a snapshot per ensure, aside
  // copies reading/writing/deleting canonical rows, and INDEXED
  // BY hints that throw `no such index` when fired. Literals
  // and comments carrying zero-gap text stay verbatim.
  const echo = (fromRef) => `INSERT INTO ${T} (id, owner_id, design_id)
    SELECT 'echo-' || id, owner_id, 'd1' FROM${fromRef}
    WHERE id = NEW.id`;
  const echoShapes = [
    { label: "zero-gap FROM'T'", stmt: echo(`'${T}'`) },
    { label: 'zero-gap FROM"T"', stmt: echo(`"${T}"`) },
    { label: "zero-gap FROM[T]", stmt: echo(`[${T}]`) },
    { label: "zero-gap FROM`T`", stmt: echo("`" + T + "`") },
    { label: "zero-gap FROM('T') paren factor", stmt: echo(`('${T}')`) },
    { label: "zero-gap JOIN'T'",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || a.id, a.owner_id, 'd1' FROM ${T} a
        JOIN'${T}' b ON b.id = a.id WHERE a.id = NEW.id` },
    { label: "zero-gap INSERT INTO'T'",
      stmt: `INSERT INTO'${T}' (id, owner_id, design_id)
        SELECT 'echo-' || id, owner_id, 'd1' FROM ${T}
        WHERE id = NEW.id` },
    { label: 'zero-gap INSERT INTO"T"',
      stmt: `INSERT INTO"${T}" (id, owner_id, design_id)
        SELECT 'echo-' || id, owner_id, 'd1' FROM ${T}
        WHERE id = NEW.id` },
    { label: "zero-gap FROM'main'.'T' schema ref",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || id, owner_id, 'd1' FROM'main'.'${T}'
        WHERE id = NEW.id` },
    { label: "zero-gap UPDATE'T'/DELETE FROM'T'",
      seedExtra: (db) => insert(db, "delete-me", "u2", "k9"),
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
          SELECT 'echo-' || id, owner_id, 'd1' FROM ${T} WHERE id = NEW.id;
        UPDATE'${T}' SET owner_id = 'aside-updated' WHERE id = 'old';
        DELETE FROM'${T}' WHERE id = 'delete-me'`,
      check: (db, trg) => {
        assert.equal(db.prepare(`SELECT owner_id FROM ${T} WHERE id='old'`).get().owner_id, "u2",
          "UPDATE'T' writes nothing canonical");
        assert.equal(db.prepare(`SELECT COUNT(*) c FROM ${T} WHERE id='delete-me'`).get().c, 1,
          "DELETE FROM'T' deletes nothing canonical");
        assert.equal(db.prepare(`SELECT owner_id FROM "${trg.tbl_name}" WHERE id='old'`).get().owner_id,
          "aside-updated", "UPDATE'T' lands aside");
        assert.equal(db.prepare(`SELECT COUNT(*) c FROM "${trg.tbl_name}" WHERE id='delete-me'`).get().c, 0,
          "DELETE FROM'T' lands aside");
      } },
    { label: "zero-gap INDEXED BY'idx…' hint",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || id, owner_id, 'd1' FROM ${T}
        INDEXED BY'idx_world_physics_lookup' WHERE id = NEW.id` },
    { label: 'zero-gap INDEXED BY"idx…" hint',
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || id, owner_id, 'd1' FROM ${T}
        INDEXED BY"idx_world_physics_lookup" WHERE id = NEW.id` },
    { label: "zero-gap AS'café' alias + INDEXED BY",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || 'café'.id, 'café'.owner_id, 'd1'
        FROM ${T} AS'café' INDEXED BY idx_world_physics_lookup
        WHERE 'café'.id = NEW.id` },
    { label: 'zero-gap AS"café" alias + INDEXED BY\'idx…\'',
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || "café".id, "café".owner_id, 'd1'
        FROM ${T} AS"café" INDEXED BY'idx_world_physics_lookup'
        WHERE "café".id = NEW.id` },
    { label: "zero-gap ref'INDEXED BY hint ('T'INDEXED BY'idx…')",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || id, owner_id, 'd1' FROM'${T}'INDEXED BY'idx_world_physics_lookup'
        WHERE id = NEW.id` },
    { label: 'zero-gap ref"INDEXED BY hint ("T"INDEXED BY"idx…")',
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || id, owner_id, 'd1' FROM"${T}"INDEXED BY"idx_world_physics_lookup"
        WHERE id = NEW.id` },
    { label: "zero-gap qualifier WHERE'T'.id",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || '${T}'.id, '${T}'.owner_id, 'd1' FROM ${T}
        WHERE'${T}'.id = NEW.id` },
    { label: "literal/comment zero-gap text verbatim",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || id, 'FROM''${T}'' verbatim', 'd1' FROM ${T}
        WHERE id = NEW.id AND owner_id <> 'x'
        -- keep FROM'${T}' and ON'T' verbatim
        `,
      check: (db, trg) => {
        assert.ok(trg.sql.includes(`'FROM''${T}'' verbatim', 'd1'`),
          `string literal verbatim: ${trg.sql}`);
        assert.ok(trg.sql.includes(`-- keep FROM'${T}' and ON'T' verbatim`),
          `comment verbatim: ${trg.sql}`);
        assert.equal(db.prepare(`SELECT owner_id FROM "${trg.tbl_name}"
          WHERE id='echo-probe'`).get().owner_id, `FROM'${T}' verbatim`,
          "literal echo value lands aside unchanged");
      } },
  ];
  for (const shape of echoShapes) {
    const { label, stmt } = shape;
    const db = new Database(":memory:");
    up560(db); insert(db, "old", "u2", "k0");
    if (shape.seedExtra) shape.seedExtra(db);
    if (shape.setup) db.exec(shape.setup);
    db.exec(`CREATE TRIGGER echo AFTER INSERT ON ${T} BEGIN ${stmt}; END`);
    ensureWorldPhysicsSchema(db);
    const stableCount = snapshots(db).length;
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    assert.equal(hasWorldPhysicsSchema(db), true, `body ${label} converges`);
    assert.equal(snapshots(db).length, stableCount,
      `body ${label} aside snapshots stable across ensures`);
    assert.equal(stableCount, 1, `body ${label} one aside snapshot`);
    const trg = db.prepare(`SELECT tbl_name, sql FROM sqlite_master
      WHERE type='trigger' AND name LIKE 'echo%squat%'`).get();
    assert.ok(trg, `body ${label} trigger preserved aside`);
    assert.notEqual(trg.tbl_name, T, `body ${label} trigger on aside`);
    if (shape.keepHint) {
      assert.ok(trg.sql.includes(shape.keepHint),
        `body ${label} other-schema hint preserved: ${trg.sql}`);
    } else {
      assert.ok(!/INDEXED\s*BY/i.test(trg.sql),
        `body ${label} hint dropped from aside copy: ${trg.sql}`);
    }
    const canonBefore = db.prepare(`SELECT COUNT(*) c FROM ${T}`).get().c;
    db.prepare(`INSERT INTO "${trg.tbl_name}" (id, owner_id, design_id)
      VALUES ('probe', 'u9', 'd1')`).run();
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM ${T}`).get().c, canonBefore,
      `body ${label} aside insert writes nothing canonical`);
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM "${trg.tbl_name}" WHERE id='echo-probe'`).get().c, 1,
      `body ${label} echo lands aside`);
    if (shape.check) shape.check(db, trg);
    insert(db, "new1", "u1", "k1");
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM ${T} WHERE id='echo-new1'`).get().c, 0,
      `body ${label} canonical insert does not fire aside trigger`);
    db.close();
  }
  // Zero-gap ON abort triggers: detached aside, canonical inserts
  // work, ensure converges with one stable snapshot, the preserved
  // copy still aborts aside inserts.
  for (const onRef of [`'${T}'`, `"${T}"`, `[${T}]`, "`" + T + "`", `'main'.'${T}'`]) {
    const db = new Database(":memory:");
    up560(db); insert(db, "old", "u2", "k0");
    db.exec(`CREATE TRIGGER evil BEFORE INSERT ON${onRef}
      BEGIN SELECT RAISE(ABORT, 'no'); END`);
    ensureWorldPhysicsSchema(db);
    const stableCount = snapshots(db).length;
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    assert.equal(hasWorldPhysicsSchema(db), true, `ON${onRef} abort converges`);
    assert.equal(snapshots(db).length, stableCount,
      `ON${onRef} aside snapshots stable across ensures`);
    assert.equal(stableCount, 1, `ON${onRef} one aside snapshot`);
    const trg = db.prepare(`SELECT tbl_name FROM sqlite_master
      WHERE type='trigger' AND name LIKE 'evil%squat%'`).get();
    assert.ok(trg, `ON${onRef} trigger preserved aside`);
    assert.notEqual(trg.tbl_name, T, `ON${onRef} trigger on aside`);
    insert(db, "new1", "u1", "k1");
    assert.throws(() => db.prepare(`INSERT INTO "${trg.tbl_name}"
      (id, owner_id, design_id) VALUES ('probe', 'u9', 'd1')`).run(),
      /no/, `ON${onRef} preserved copy still aborts aside`);
    db.close();
  }
});

test("pass11 migration 560: escaped-quote other tables + upsert arbiters detach aside", () => {
  const T = "conkay_world_physics_results";
  const insert = (db, id, owner, key) => db.prepare(`INSERT INTO ${T}
    (id, owner_id, design_id, idempotency_key) VALUES (?, ?, 'd1', ?)`).run(id, owner, key);
  const snapshots = (db) => db.prepare(`SELECT name FROM sqlite_master
    WHERE type='table' AND name LIKE '${T}_squat%'`).all();
  // A different table whose name starts with the canonical name
  // plus an escaped quote (`"T""café"` is identifier T"café) is
  // not the canonical table: the detach rewrite must match the
  // whole quoted identifier, never the `"T"` prefix inside it
  // (double-quoted form threw `no such table: …_squat560"café`
  // aside; backtick form silently read the aside snapshot).
  // And an UPSERT with a conflict target needs a PRIMARY KEY /
  // UNIQUE arbiter: the aside snapshot must carry the canonical
  // arbiters or the preserved copy throws when fired. Legit
  // glued alias FROM"T"café and ON CONFLICT DO NOTHING stay green.
  const dqOther = `${T}"café`;
  const btOther = `${T}\`café`;
  const dqQ = `"${T}""café"`;
  const btQ = "`" + T + "``café`";
  const otherSetup = (quoted) => (db) => {
    db.exec(`CREATE TABLE ${quoted} (id TEXT, owner_id TEXT, design_id TEXT)`);
    db.prepare(`INSERT INTO ${quoted} VALUES ('probe', 'other-owner', 'd1')`).run();
  };
  const echoFrom = (ref) => `INSERT INTO ${T} (id, owner_id, design_id)
    SELECT 'echo-' || id, owner_id, 'd1' FROM${ref} WHERE id = NEW.id`;
  const echoOwnerOther = (db, trg) => assert.equal(
    db.prepare(`SELECT owner_id FROM "${trg.tbl_name}" WHERE id='echo-probe'`).get()?.owner_id,
    "other-owner", "echo reads the other table, not the aside snapshot");
  const shapes = [
    { label: 'zero-gap FROM"T""café" other table', setup: otherSetup(dqQ),
      stmt: echoFrom(dqQ), check: echoOwnerOther },
    { label: "zero-gap FROM`T``café` other table", setup: otherSetup(btQ),
      stmt: echoFrom(btQ), check: echoOwnerOther },
    { label: 'spaced FROM "T""café" other table', setup: otherSetup(dqQ),
      stmt: echoFrom(` ${dqQ}`), check: echoOwnerOther },
    { label: 'schema FROM main."T""café" other table', setup: otherSetup(dqQ),
      stmt: echoFrom(` main.${dqQ}`), check: echoOwnerOther },
    { label: "schema FROM main.`T``café` other table", setup: otherSetup(btQ),
      stmt: echoFrom(` main.${btQ}`), check: echoOwnerOther },
    { label: 'JOIN"T""café" + qualifier other table', setup: otherSetup(dqQ),
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || a.id, ${dqQ}.owner_id, 'd1' FROM ${T} a
        JOIN${dqQ} ON${dqQ}.id = a.id WHERE a.id = NEW.id`,
      check: echoOwnerOther },
    { label: 'comma "T""café" other table', setup: otherSetup(dqQ),
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || a.id, ${dqQ}.owner_id, 'd1' FROM ${T} a, ${dqQ}
        WHERE ${dqQ}.id = a.id AND a.id = NEW.id`,
      check: echoOwnerOther },
    { label: 'INSERT INTO"T""café" other table', setup: otherSetup(dqQ), echoAside: false,
      stmt: `INSERT INTO${dqQ} (id, owner_id, design_id)
        VALUES ('echo-' || NEW.id, NEW.owner_id, 'd1')`,
      check: (db) => assert.equal(
        db.prepare(`SELECT COUNT(*) c FROM ${dqQ} WHERE id='echo-probe'`).get().c, 1,
        "INSERT INTO other table lands in the other table") },
    { label: 'UPDATE"T""café" other table', setup: otherSetup(dqQ), echoAside: false,
      stmt: `UPDATE${dqQ} SET owner_id = 'other-updated' WHERE id = NEW.id`,
      check: (db) => assert.equal(
        db.prepare(`SELECT owner_id FROM ${dqQ} WHERE id='probe'`).get().owner_id,
        "other-updated", "UPDATE other table lands in the other table") },
    { label: 'DELETE FROM"T""café" other table', setup: otherSetup(dqQ), echoAside: false,
      stmt: `DELETE FROM${dqQ} WHERE id = NEW.id`,
      check: (db) => assert.equal(
        db.prepare(`SELECT COUNT(*) c FROM ${dqQ} WHERE id='probe'`).get().c, 0,
        "DELETE FROM other table lands in the other table") },
    { label: 'legit glued alias FROM"T"café + INDEXED BY',
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || café.id, café.owner_id, 'd1' FROM"${T}"café
        INDEXED BY idx_world_physics_lookup WHERE café.id = NEW.id` },
    { label: "upsert ON CONFLICT(id) DO UPDATE", echoAside: false,
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        VALUES ('old', 'upserted', 'dX')
        ON CONFLICT(id) DO UPDATE SET owner_id = excluded.owner_id,
          design_id = excluded.design_id`,
      check: (db, trg) => {
        assert.equal(db.prepare(`SELECT owner_id FROM "${trg.tbl_name}" WHERE id='old'`).get().owner_id,
          "upserted", "upsert updates the aside row");
        assert.equal(db.prepare(`SELECT owner_id FROM ${T} WHERE id='old'`).get().owner_id, "u2",
          "upsert writes nothing canonical");
      } },
    { label: "upsert ON CONFLICT(owner_id, idempotency_key) DO UPDATE", echoAside: false,
      stmt: `INSERT INTO ${T} (id, owner_id, design_id, idempotency_key)
        VALUES ('upsert-new', 'u2', 'dX', 'k0')
        ON CONFLICT(owner_id, idempotency_key)
          WHERE idempotency_key IS NOT NULL AND idempotency_key <> ''
        DO UPDATE SET design_id = excluded.design_id`,
      check: (db, trg) => {
        assert.equal(db.prepare(`SELECT design_id FROM "${trg.tbl_name}" WHERE id='old'`).get().design_id,
          "dX", "key upsert updates the aside row");
        assert.equal(db.prepare(`SELECT COUNT(*) c FROM "${trg.tbl_name}" WHERE id='upsert-new'`).get().c, 0,
          "key upsert inserts no aside row");
        assert.equal(db.prepare(`SELECT design_id FROM ${T} WHERE id='old'`).get().design_id, "d1",
          "key upsert writes nothing canonical");
      } },
    { label: "upsert DO NOTHING target + no target", echoAside: false,
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
          VALUES ('old', 'nope', 'dX') ON CONFLICT(id) DO NOTHING;
        INSERT INTO ${T} (id, owner_id, design_id)
          VALUES ('aside-only', 'u9', 'd1') ON CONFLICT DO NOTHING`,
      check: (db, trg) => {
        assert.equal(db.prepare(`SELECT owner_id FROM "${trg.tbl_name}" WHERE id='old'`).get().owner_id,
          "u2", "DO NOTHING leaves the aside row");
        assert.equal(db.prepare(`SELECT COUNT(*) c FROM "${trg.tbl_name}" WHERE id='aside-only'`).get().c, 1,
          "no-target DO NOTHING inserts aside");
        assert.equal(db.prepare(`SELECT COUNT(*) c FROM ${T} WHERE id='aside-only'`).get().c, 0,
          "DO NOTHING writes nothing canonical");
      } },
    { label: "upsert SELECT echo ON CONFLICT(id) DO UPDATE",
      stmt: `INSERT INTO ${T} (id, owner_id, design_id)
        SELECT 'echo-' || id, owner_id, 'd1' FROM ${T} WHERE id = NEW.id
        ON CONFLICT(id) DO UPDATE SET owner_id = excluded.owner_id` },
  ];
  for (const shape of shapes) {
    const { label, stmt } = shape;
    const db = new Database(":memory:");
    up560(db); insert(db, "old", "u2", "k0");
    if (shape.setup) shape.setup(db);
    db.exec(`CREATE TRIGGER echo AFTER INSERT ON ${T} BEGIN ${stmt}; END`);
    ensureWorldPhysicsSchema(db);
    const stableCount = snapshots(db).length;
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    assert.equal(hasWorldPhysicsSchema(db), true, `body ${label} converges`);
    assert.equal(snapshots(db).length, stableCount,
      `body ${label} aside snapshots stable across ensures`);
    assert.equal(stableCount, 1, `body ${label} one aside snapshot`);
    const trg = db.prepare(`SELECT tbl_name, sql FROM sqlite_master
      WHERE type='trigger' AND name LIKE 'echo%squat%'`).get();
    assert.ok(trg, `body ${label} trigger preserved aside`);
    assert.notEqual(trg.tbl_name, T, `body ${label} trigger on aside`);
    assert.ok(!/INDEXED\s*BY/i.test(trg.sql),
      `body ${label} hint dropped from aside copy: ${trg.sql}`);
    const canonBefore = db.prepare(`SELECT COUNT(*) c FROM ${T}`).get().c;
    db.prepare(`INSERT INTO "${trg.tbl_name}" (id, owner_id, design_id)
      VALUES ('probe', 'u9', 'd1')`).run();
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM ${T}`).get().c, canonBefore,
      `body ${label} aside insert writes nothing canonical`);
    if (shape.echoAside !== false) {
      assert.equal(db.prepare(`SELECT COUNT(*) c FROM "${trg.tbl_name}" WHERE id='echo-probe'`).get().c, 1,
        `body ${label} echo lands aside`);
    }
    if (shape.check) shape.check(db, trg);
    insert(db, "new1", "u1", "k1");
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM ${T} WHERE id='echo-new1'`).get().c, 0,
      `body ${label} canonical insert does not fire aside trigger`);
    db.close();
  }
});

test("pass2 forgery: IR manifest cannot claim another design id; spawn owner-bound", async () => {
  const actions = {};
  register((_d, name, fn) => { actions[name] = fn; });
  const db = setupDb(); seedBuild(db, { id: "victim", owner: "u2" }); seedBuild(db, { id: "mine", owner: "u1" });
  const ctx = { actor: { userId: "u1" }, db, state: {} };
  const plateIr = { design: { id: "plate", name: "Steel plate" },
    nodes: [{ id: "p", kind: "Part", name: "plate", material: "steel-a36",
      geometry: { shape: "box", length: "200 mm", width: "100 mm", height: "6 mm" } }], edges: [] };
  const man = await actions["inhabit.manifest"](ctx, null, { designId: "victim", ir: plateIr, revision: 0 });
  assert.equal(man.ok, true, JSON.stringify(man).slice(0, 400));
  const artifact = man.result.artifact;
  assert.notEqual(artifact.designId, "victim");
  assert.notEqual(artifact.artifactId, "victim");
  assert.match(artifact.designId, /^unsaved:/);
  assert.equal(artifact.ownerId, "u1");
  const spawn = await actions["inhabit.spawn"](ctx, null,
    { artifactId: artifact.artifactId, revision: 0, worldId: "w", position: { x: 0, y: 0, z: 0 } });
  assert.equal(spawn.ok, true, JSON.stringify(spawn).slice(0, 400));
  const dtu = JSON.parse(db.prepare("SELECT body_json FROM dtus").get().body_json);
  assert.notEqual(dtu.meta.designId, "victim");

  // Other-owner building with same designId is never updated/returned.
  const db2 = setupDb(); seedBuild(db2);
  db2.prepare("INSERT INTO dtus VALUES(?,?,?,?,?,?,?,?,?)").run("dtu_other", "u2", "other",
    JSON.stringify({ meta: { kind: "conkay-design", designId: "bld_bridge", revision: 0, manifestHash: "old", license: { scopes: ["private"] } } }),
    "[]", "private", "regular", "t", "t");
  db2.prepare(`INSERT INTO world_buildings(id,world_id,name,x,y,z,width,height,depth,blueprint_dtu_id,
    spawned_by_user_id,owner_type,owner_id,state) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run("wb_other", "w", "other", 50, 0, 50, 1, 1, 1, "dtu_other", "u2", "player", "u2", "standing");
  const before = JSON.stringify(db2.prepare("SELECT * FROM world_buildings WHERE id='wb_other'").get())
    + db2.prepare("SELECT body_json FROM dtus WHERE id='dtu_other'").get().body_json;
  process.env.CONCORD_WORLD_REAL_PHYSICS = "1";
  try {
    await checkWorldPhysics(db2, { ownerId: "u1", buildId: "bld_bridge", worldId: "w",
      scenario: "people", inputs: { people: 1 }, idempotencyKey: "own1", ...ON });
    const placed = await placeWorldPhysics(db2, { ownerId: "u1", buildId: "bld_bridge", worldId: "w",
      position: { x: 0, y: 0, z: 0 }, ...ON });
    assert.equal(placed.ok, true, JSON.stringify(placed));
    assert.notEqual(placed.buildingId, "wb_other");
  } finally { delete process.env.CONCORD_WORLD_REAL_PHYSICS; }
  const after = JSON.stringify(db2.prepare("SELECT * FROM world_buildings WHERE id='wb_other'").get())
    + db2.prepare("SELECT body_json FROM dtus WHERE id='dtu_other'").get().body_json;
  assert.equal(after, before, "other-owner building byte-unchanged");

  for (const name of ["inhabit.spawn", "inhabit.manifest", "inhabit.edit"]) {
    assert.ok(askFirst("conkay_design", name), `${name} ask-first`);
    assert.equal(classifyLensActionRisk("conkay_design", name), BRIDGE_RISK.HIGH, name);
  }
});

test("pass2 attribution: pre-existing crushing case named as possibly pre-dating scenario", async () => {
  const ir = bridgeIr("200 mm", { loadCases: [{ id: "old-crush", udl: [{ member: "M1", w: [0, 0, -1000000] }] }] });
  const r = await runWorldPhysicsCheck({ ir, designId: "b", scenario: "people", inputs: { people: 1 } });
  assert.equal(r.status, "fails", JSON.stringify(r).slice(0, 500));
  assert.match(r.failing.check, /old-crush/);
  assert.equal(r.attribution.preExistingPossible, true);
  assert.match(r.headline, /additional/);
  assert.match(r.headline, /may pre-date/);
  assert.doesNotMatch(r.headline, /^It can't hold under people standing on it:/);

  const weak = await runWorldPhysicsCheck({ ir: bridgeIr("5 mm"), designId: "b", scenario: "cart" });
  assert.equal(weak.status, "fails");
  assert.ok(weak.parts.some((p) => p.id === weak.failing.partId), "failing target in scene parts");
  assert.equal(weak.animation.startPartId, weak.failing.partId);
});

test("pass12 migration 560: attempted arbiters only where ON CONFLICT needs them", () => {
  const T = "conkay_world_physics_results";
  const insert = (db, id, owner, key) => db.prepare(`INSERT INTO ${T}
    (id, owner_id, design_id, idempotency_key) VALUES (?, ?, 'd1', ?)`).run(id, owner, key);
  const snapshots = (db, temp = false) => db.prepare(`SELECT name FROM
    ${temp ? "sqlite_temp_master" : "sqlite_master"}
    WHERE type='table' AND name LIKE '${T}_squat%'`).all();
  const uniqueCols = (db, tbl) => db.prepare(`PRAGMA index_list("${tbl}")`).all()
    .filter((r) => r.unique).map((r) => db.prepare(
      `SELECT name FROM pragma_index_xinfo('${r.name}') WHERE key=1 ORDER BY seqno`)
      .all().map((c) => c.name).join(","));
  // Attempted canonical arbiters (id; owner+idempotency_key
  // partial) tighten a preserved copy beyond canonical when
  // canonical did not carry them at detach: a plain echo that
  // fired on canonical (duplicate owner/key after the key index
  // was dropped; duplicate id on a no-PK wrong-shape table)
  // threw aside, and REPLACE / INSERT OR IGNORE aside semantics
  // silently changed. Attempted arbiters belong only on the
  // snapshot whose detached trigger has a matching ON CONFLICT
  // target on the canonical table; actual constraints keep
  // mirroring everywhere (pass11). Dropped-key-index + key
  // upsert must stay green.
  const droppedKey = (db) => { up560(db); insert(db, "old", "u2", "k0");
    db.exec("DROP INDEX idx_world_physics_key"); };
  const noPk = (db) => {
    db.exec(`CREATE TABLE ${T} (id TEXT, owner_id TEXT, design_id TEXT, idempotency_key TEXT)`);
    insert(db, "old", "u2", "k0");
  };
  const echoDupKey = `INSERT INTO ${T} (id, owner_id, design_id, idempotency_key)
    VALUES ('echo-' || NEW.id, 'u2', 'd1', 'k0')`;
  const keyUpsert = (target) => `INSERT INTO ${T} (id, owner_id, design_id, idempotency_key)
    VALUES ('upsert-new', 'u2', 'dX', 'k0')
    ON CONFLICT(${target})
      WHERE idempotency_key IS NOT NULL AND idempotency_key <> ''
    DO UPDATE SET design_id = excluded.design_id`;
  const dupKeyAside = (db, trg) => assert.equal(db.prepare(
    `SELECT COUNT(*) c FROM "${trg.tbl_name}" WHERE owner_id='u2' AND idempotency_key='k0'`)
    .get().c, 2, "duplicate owner/key echo lands aside");
  const dupIdAside = (db, trg) => assert.equal(db.prepare(
    `SELECT COUNT(*) c FROM "${trg.tbl_name}" WHERE id='old'`).get().c, 2,
    "duplicate id echo lands aside");
  const shapes = [
    { label: "key index dropped + echo duplicate owner/key", setup: droppedKey,
      stmt: echoDupKey, check: dupKeyAside, noArbiter: "owner_id,idempotency_key" },
    { label: "no-PK wrong-shape + echo duplicate id", setup: noPk,
      stmt: `INSERT INTO ${T} (id, owner_id, design_id) VALUES ('old', 'echo', 'd1')`,
      check: dupIdAside, noArbiter: "id" },
    { label: "key index dropped + key upsert still fires", setup: droppedKey,
      stmt: keyUpsert("owner_id, idempotency_key"),
      check: (db, trg) => assert.equal(db.prepare(
        `SELECT design_id FROM "${trg.tbl_name}" WHERE id='old'`).get().design_id, "dX",
        "key upsert updates aside without canonical key index at detach") },
    { label: "key index dropped + reversed key target upsert", setup: droppedKey,
      stmt: keyUpsert("idempotency_key, owner_id"),
      check: (db, trg) => assert.equal(db.prepare(
        `SELECT design_id FROM "${trg.tbl_name}" WHERE id='old'`).get().design_id, "dX",
        "reversed key upsert updates aside") },
    { label: "no-PK + id upsert fires aside", setup: noPk,
      stmt: `INSERT INTO ${T} (id, owner_id, design_id) VALUES ('old', 'upserted', 'dX')
        ON CONFLICT(id) DO UPDATE SET owner_id = excluded.owner_id`,
      check: (db, trg) => assert.equal(db.prepare(
        `SELECT owner_id FROM "${trg.tbl_name}" WHERE id='old'`).get().owner_id, "upserted",
        "id upsert updates aside without canonical PK at detach") },
    { label: "no-PK + quoted collate desc id target upsert", setup: noPk,
      stmt: `INSERT INTO ${T} (id, owner_id, design_id) VALUES ('old', 'upserted', 'dX')
        ON CONFLICT("id" COLLATE BINARY DESC) DO UPDATE SET owner_id = excluded.owner_id`,
      check: (db, trg) => assert.equal(db.prepare(
        `SELECT owner_id FROM "${trg.tbl_name}" WHERE id='old'`).get().owner_id, "upserted",
        "quoted collate desc id upsert updates aside") },
    { label: "no-PK + id DO NOTHING target fires aside", setup: noPk,
      stmt: `INSERT INTO ${T} (id, owner_id, design_id) VALUES ('old', 'nope', 'dX')
        ON CONFLICT(id) DO NOTHING`,
      check: (db, trg) => assert.equal(db.prepare(
        `SELECT owner_id FROM "${trg.tbl_name}" WHERE id='old'`).get().owner_id, "u2",
        "DO NOTHING target leaves aside row") },
    { label: "no-PK + id and key upserts in one trigger", setup: noPk,
      stmt: `INSERT INTO ${T} (id, owner_id, design_id) VALUES ('old', 'upserted', 'd1')
          ON CONFLICT(id) DO UPDATE SET owner_id = excluded.owner_id;
        INSERT INTO ${T} (id, owner_id, design_id, idempotency_key)
          VALUES ('upsert-new', 'upserted', 'dX', 'k0')
          ON CONFLICT(owner_id, idempotency_key)
            WHERE idempotency_key IS NOT NULL AND idempotency_key <> ''
          DO UPDATE SET design_id = excluded.design_id`,
      check: (db, trg) => {
        const row = db.prepare(`SELECT owner_id, design_id FROM "${trg.tbl_name}" WHERE id='old'`).get();
        assert.equal(row.owner_id, "upserted", "id upsert applied aside");
        assert.equal(row.design_id, "dX", "key upsert applied aside");
      } },
    { label: "key index dropped + REPLACE duplicate owner/key", setup: droppedKey,
      stmt: `REPLACE INTO ${T} (id, owner_id, design_id, idempotency_key)
        VALUES ('echo-' || NEW.id, 'u2', 'dX', 'k0')`,
      check: (db, trg) => {
        assert.equal(db.prepare(`SELECT design_id FROM "${trg.tbl_name}" WHERE id='old'`)
          .get().design_id, "d1", "REPLACE aside does not delete the old row");
        dupKeyAside(db, trg);
      } },
    { label: "no-PK + INSERT OR IGNORE duplicate id", setup: noPk,
      stmt: `INSERT OR IGNORE INTO ${T} (id, owner_id, design_id) VALUES ('old', 'echo', 'd1')`,
      check: dupIdAside },
    { label: "other-table upsert + echo duplicate owner/key", setup: (db) => {
        droppedKey(db);
        db.exec(`CREATE TABLE other_wp (id TEXT, owner_id TEXT, idempotency_key TEXT,
          design_id TEXT, UNIQUE(owner_id, idempotency_key))`);
        db.exec("INSERT INTO other_wp VALUES ('o1', 'u2', 'k0', 'd1')");
      },
      stmt: `INSERT INTO other_wp VALUES ('o2', 'u2', 'k0', 'dX')
          ON CONFLICT(owner_id, idempotency_key)
          DO UPDATE SET design_id = excluded.design_id;
        ${echoDupKey}`,
      check: (db, trg) => {
        assert.equal(db.prepare("SELECT design_id FROM other_wp WHERE id='o1'").get().design_id,
          "dX", "other-table upsert fires");
        dupKeyAside(db, trg);
      }, noArbiter: "owner_id,idempotency_key" },
    { label: "literal/comment ON CONFLICT text + echo duplicate id", setup: noPk,
      stmt: `/* ON CONFLICT(id) DO UPDATE */ INSERT INTO ${T} (id, owner_id, design_id)
        VALUES ('old', 'echo', 'ON CONFLICT(id) DO UPDATE')`,
      check: dupIdAside, noArbiter: "id" },
    { label: "single-quoted conflict target is not a column", setup: noPk,
      stmt: `INSERT INTO ${T} (id, owner_id, design_id) VALUES ('old', 'echo', 'd1')
        ON CONFLICT('id') DO NOTHING`,
      fireError: /ON CONFLICT clause does not match/, noArbiter: "id" },
    { label: "temp echo duplicate owner/key, key index dropped", setup: droppedKey,
      temp: true, stmt: echoDupKey, check: dupKeyAside,
      noArbiter: "owner_id,idempotency_key" },
  ];
  for (const shape of shapes) {
    const db = new Database(":memory:");
    shape.setup(db);
    db.exec(`CREATE ${shape.temp ? "TEMP " : ""}TRIGGER echo AFTER INSERT ON ${T}
      BEGIN ${shape.stmt}; END`);
    ensureWorldPhysicsSchema(db);
    const stableCount = snapshots(db, shape.temp).length;
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    assert.equal(hasWorldPhysicsSchema(db), true, `${shape.label} converges`);
    assert.equal(snapshots(db, shape.temp).length, stableCount,
      `${shape.label} aside snapshots stable across ensures`);
    // No-PK shapes also leave the rebuild's renamed-aside old
    // table beside the trigger snapshot.
    assert.equal(stableCount, shape.setup === noPk ? 2 : 1,
      `${shape.label} aside snapshot count`);
    const trg = db.prepare(`SELECT tbl_name, sql FROM
      ${shape.temp ? "sqlite_temp_master" : "sqlite_master"}
      WHERE type='trigger' AND name LIKE 'echo%squat%'`).get();
    assert.ok(trg, `${shape.label} trigger preserved aside`);
    assert.notEqual(trg.tbl_name, T, `${shape.label} trigger on aside`);
    if (shape.noArbiter) {
      assert.ok(!uniqueCols(db, trg.tbl_name).includes(shape.noArbiter),
        `${shape.label} snapshot gains no attempted ${shape.noArbiter} arbiter`);
    }
    const canonBefore = db.prepare(`SELECT COUNT(*) c FROM ${T}`).get().c;
    const fire = () => db.prepare(`INSERT INTO "${trg.tbl_name}" (id, owner_id, design_id)
      VALUES ('probe', 'u9', 'd1')`).run();
    if (shape.fireError) { assert.throws(fire, shape.fireError,
      `${shape.label} aside fire throws as canonical did`); }
    else { fire(); }
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM ${T}`).get().c, canonBefore,
      `${shape.label} aside insert writes nothing canonical`);
    if (shape.check) { shape.check(db, trg); }
    const asideBefore = db.prepare(`SELECT COUNT(*) c FROM "${trg.tbl_name}"`).get().c;
    insert(db, "new1", "u1", "k1");
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM "${trg.tbl_name}"`).get().c, asideBefore,
      `${shape.label} canonical insert does not fire aside trigger`);
    db.close();
  }
  // Extra index snapshot: no detached trigger needs an arbiter,
  // so the snapshot must not gain the attempted key arbiter.
  {
    const db = new Database(":memory:");
    droppedKey(db);
    db.exec(`CREATE INDEX idx_extra_owner ON ${T} (owner_id)`);
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    assert.equal(hasWorldPhysicsSchema(db), true, "extra index converges");
    assert.equal(snapshots(db).length, 1, "extra index one aside snapshot");
    const aside = snapshots(db)[0].name;
    assert.ok(!uniqueCols(db, aside).includes("owner_id,idempotency_key"),
      "extra index snapshot gains no attempted key arbiter");
    db.prepare(`INSERT INTO "${aside}" (id, owner_id, design_id, idempotency_key)
      VALUES ('echo-probe', 'u2', 'd1', 'k0')`).run();
    assert.equal(db.prepare(`SELECT COUNT(*) c FROM "${aside}"
      WHERE owner_id='u2' AND idempotency_key='k0'`).get().c, 2,
      "duplicate owner/key lands in extra index snapshot");
    db.close();
  }
  // Multi-extra in one ensure: the echo snapshot stays untightened
  // while the upsert snapshot gains the arbiter it needs.
  {
    const db = new Database(":memory:");
    droppedKey(db);
    db.exec(`CREATE TRIGGER echo AFTER INSERT ON ${T} BEGIN ${echoDupKey}; END`);
    db.exec(`CREATE TRIGGER upsert AFTER INSERT ON ${T} BEGIN
      ${keyUpsert("owner_id, idempotency_key")}; END`);
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    ensureWorldPhysicsSchema(db);
    assert.equal(hasWorldPhysicsSchema(db), true, "multi-extra converges");
    assert.equal(snapshots(db).length, 2, "multi-extra two aside snapshots");
    const trgOf = (name) => db.prepare(`SELECT tbl_name FROM sqlite_master
      WHERE type='trigger' AND name LIKE '${name}%squat%'`).get();
    const echoTrg = trgOf("echo");
    const upsertTrg = trgOf("upsert");
    assert.ok(!uniqueCols(db, echoTrg.tbl_name).includes("owner_id,idempotency_key"),
      "multi-extra echo snapshot gains no attempted key arbiter");
    assert.ok(uniqueCols(db, upsertTrg.tbl_name).includes("owner_id,idempotency_key"),
      "multi-extra upsert snapshot carries the key arbiter");
    db.prepare(`INSERT INTO "${echoTrg.tbl_name}" (id, owner_id, design_id)
      VALUES ('probe', 'u9', 'd1')`).run();
    dupKeyAside(db, echoTrg);
    db.prepare(`INSERT INTO "${upsertTrg.tbl_name}" (id, owner_id, design_id)
      VALUES ('probe', 'u9', 'd1')`).run();
    assert.equal(db.prepare(`SELECT design_id FROM "${upsertTrg.tbl_name}" WHERE id='old'`)
      .get().design_id, "dX", "multi-extra key upsert fires aside");
    assert.equal(db.prepare(`SELECT design_id FROM ${T} WHERE id='old'`).get().design_id, "d1",
      "multi-extra writes nothing canonical");
    db.close();
  }
});

test("a world that isn't here is refused before anything is checked or placed", async () => {
  const db = setupDb(); seedBuild(db);
  db.exec("CREATE TABLE worlds (id TEXT PRIMARY KEY, name TEXT, status TEXT)");
  db.exec("INSERT INTO worlds VALUES ('concordia-hub','Concordia Hub','active'), ('aside','Aside','active'), ('draft','Draft','preview')");
  assert.deepEqual(placeableWorlds(db).map((w) => w.id), ["concordia-hub", "aside"], "hub first, unfinished worlds left out");
  for (const worldId of ["concordia", "draft"]) {
    const checked = await checkWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId, scenario: "wind", idempotencyKey: `w-${worldId}`, ...ON });
    assert.equal(checked.error, "world_not_found");
    const placed = await placeWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId, position: { x: 0, y: 0, z: 0 }, ...ON });
    assert.equal(placed.error, "world_not_found");
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM conkay_world_physics_results").get().n, 0);
  const ok = await checkWorldPhysics(db, { ownerId: "u1", buildId: "bld_bridge", worldId: "concordia-hub", scenario: "wind", idempotencyKey: "hub", ...ON });
  assert.equal(ok.ok, true, JSON.stringify(ok));
});

test("a build saved in the person's own units is really checked, priced or not", async () => {
  const ir = {
    design: { id: "shelf", name: "TEST wall shelf" },
    materials: { "white-pine": { label: "Eastern white pine", density: { value: "350 kg/m3", source: "t" }, youngsModulus: { value: "8.5 GPa", source: "t" }, poisson: { value: 0.33, source: "t" }, yield: { value: "33 MPa", source: "t" } } },
    nodes: [
      { id: "SHELF", kind: "Assembly", name: "wall shelf", props: { frameModel: { nodes: [{ id: "A", x: 0, y: 0, z: 0 }, { id: "B", x: "3 ft", y: 0, z: 0 }], members: [{ id: "M1", i: "A", j: "B", part: "BOARD" }],
        supports: [{ node: "A", fix: ["x", "y", "z", "rx"] }, { node: "B", fix: ["y", "z"] }], loadCases: [{ id: "books", udl: [{ member: "M1", w: [0, 0, "-24.3 lbf/ft"] }] }], factorOfSafety: { value: 2, basis: "the person" } } } },
      { id: "BOARD", kind: "Part", name: "board", material: "white-pine", position: { x: "1.5 ft", y: 0, z: 0 }, geometry: { shape: "box", length: "3 ft", width: "10 in", height: "3/4 in" } }],
    edges: [{ from: "SHELF", to: "BOARD", type: "CONTAINS" }] };
  const run = (people) => runWorldPhysicsCheck({ ir, designId: "s", scenario: "people", inputs: { people } });
  // Simply supported board, L 0.9144 m, 254 x 19.05 mm: Z = b h^2 / 6 = 1.5363e-5 m3.
  // Allowable 33/2 = 16.5 MPa. 80 kg spread out is 858.3 N/m; M = w L^2 / 8 = 89.7 N m,
  // stress 5.84 MPa: holds. Ten people are ten times that, 58.4 MPa: fails.
  const one = await run(1), ten = await run(10);
  assert.equal(one.status, "holds", one.reason);
  assert.equal(ten.status, "fails", ten.reason);
  assert.equal(ten.failing.partId, "BOARD");
  assert.ok(Math.abs(ten.failing.demand / 58.4e6 - 1) < 0.02, `bending stress ${ten.failing.demand}`);
  assert.deepEqual(one.verdict.notPriced.map((n) => n.solver).sort(), ["cost.assembly", "cost.part"]);
});
