// Overnight inventions (wild sweep F1). Fixtures are the same hand-checked
// designs as conkay-build-size.test.js: a pine shelf (bending sets the
// thickness) and an aluminum post that starts out failing. Every number
// asserted here comes from the real solvers, not from the test.
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as m518 } from "../migrations/518_conkay_builds.js";
import { up as m553 } from "../migrations/553_autonomy_runs.js";
import { up as m555, down as m555down } from "../migrations/555_conkay_overnight.js";
import { saveBuild, loadBuild } from "../lib/conkay/build/index.js";
import {
  overnightPrepare, startOvernightRun, stepOvernightRun, getOvernightRun,
  listOvernightRuns, pauseOvernightRun, resumeOvernightRun, cancelOvernightRun,
  openOvernightWinner, validateOvernightSettings, planSearchPoints, candidateAt,
  runVersion, pruneVersions, willNotChange, plainCheckName,
  tickOvernightWorker, failOvernightRun, ensureOvernightSchema,
} from "../lib/conkay/build/overnight.js";
import { weakerThan } from "../lib/conkay/build/repair.js";
import { evaluate } from "../lib/conkay/build/size.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { askFirst } from "../lib/ask-first.js";
import registerConkayDesignActions from "../domains/conkay-design.js";

const pine = { "white-pine": { label: "Eastern white pine", density: { value: "350 kg/m3", source: "OpenStax University Physics 1, Table 14.1" }, youngsModulus: { value: "8.5 GPa", source: "USDA Wood Handbook" }, poisson: { value: 0.33, source: "USDA Wood Handbook" }, yield: { value: "33 MPa", source: "USDA Wood Handbook (MOR)" } } };
const shelf = () => ({ design: { id: "shelf", name: "TEST wall shelf" }, materials: pine,
  nodes: [
    { id: "SHELF", kind: "Assembly", name: "wall shelf", props: { frameModel: { nodes: [{ id: "A", x: 0, y: 0, z: 0 }, { id: "B", x: "3 ft", y: 0, z: 0 }], members: [{ id: "M1", i: "A", j: "B", part: "BOARD" }],
      supports: [{ node: "A", fix: ["x", "y", "z", "rx"] }, { node: "B", fix: ["y", "z"] }], loadCases: [{ id: "books", udl: [{ member: "M1", w: [0, 0, "-24.3 lbf/ft"] }] }], factorOfSafety: { value: 2, basis: "the person" } } } },
    { id: "BOARD", kind: "Part", name: "board", material: "white-pine", position: { x: "1.5 ft", y: 0, z: 0 }, geometry: { shape: "box", length: "3 ft", width: "10 in", height: "3/4 in" } }],
  edges: [{ from: "SHELF", to: "BOARD", type: "CONTAINS" }] });
const post = () => ({ design: { id: "p", name: "TEST post" }, edges: [{ from: "A1", to: "P", type: "CONTAINS" }], nodes: [
  { id: "A1", kind: "Assembly", name: "post", props: { frameModel: { nodes: [{ id: "A", x: 0, y: 0, z: 0 }, { id: "B", x: 0, y: 0, z: 0.4 }], members: [{ id: "M1", i: "A", j: "B", part: "P" }], supports: [{ node: "A", fix: "fixed" }], loadCases: [{ id: "tip", nodal: [{ node: "B", F: [500, 0, 0] }] }], factorOfSafety: { value: 3, basis: "t" } } } },
  { id: "P", kind: "Part", name: "post", material: "aluminum-6061-t6", position: { x: 0, y: 0, z: 0.2 }, props: { axis: "z" }, geometry: { shape: "round-tube", length: "400 mm", outerDiameter: "16 mm", wall: "1.5 mm" } }] });

function setup() {
  const db = new Database(":memory:");
  m518(db); m553(db); m555(db);
  const save = (ir, userId = "u1") => saveBuild(db, { userId, brief: `TEST ${ir.design.name}`, answers: [],
    result: { ok: true, summary: "s", ir, plan: { questions: [], assumptions: [], sources: [] }, report: { verdict: "passes_checked", headline: "h" } } });
  return { db, shelfId: save(shelf()), postId: save(post()) };
}
const shelfVars = [{ id: "BOARD:geometry.height", min: "3 mm", max: "25 mm" }, { id: "BOARD:geometry.width", min: "6 in", max: "12 in" }];
const postVars = [{ id: "P:geometry.outerDiameter", min: "16 mm", max: "60 mm" }, { id: "P:geometry.wall", min: "0.8 mm", max: "5 mm" }];
async function finish(db, runId) {
  let view = null;
  for (let i = 0; i < 200; i++) {
    view = await stepOvernightRun(db, runId, { budgetMs: 60_000, ignoreIntensity: true });
    if (view.status !== "running") return view;
  }
  throw new Error("run did not finish");
}

test("migration 555 up/down/up", () => {
  const db = new Database(":memory:");
  m555(db);
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name='conkay_overnight_runs'").get());
  m555down(db);
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='conkay_overnight_runs'").get(), undefined);
  m555(db);
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name='conkay_overnight_versions'").get());
});

test("prepare: only cross-section sizes may change; loads, safety factor and material will not; cheaper needs a cost estimate", () => {
  const { db, shelfId, postId } = setup();
  const p = overnightPrepare(db, { userId: "u1", buildId: shelfId });
  assert.equal(p.ok, true);
  assert.deepEqual(p.variables.map((v) => v.id).sort(), ["BOARD:geometry.height", "BOARD:geometry.width"]);
  const kinds = new Set(p.willNotChange.map((w) => w.kind));
  assert.ok(kinds.has("load") && kinds.has("safety factor") && kinds.has("material"), [...kinds].join(","));
  assert.equal(p.goals.find((g) => g.id === "cheaper").available, false, "pine has no sourced cost");
  assert.match(p.goals.find((g) => g.id === "cheaper").why, /no material cost estimate/);
  const a = overnightPrepare(db, { userId: "u1", buildId: postId });
  assert.equal(a.goals.find((g) => g.id === "cheaper").available, true, "aluminum is priced in the library");
  assert.equal(overnightPrepare(db, { userId: "someone-else", buildId: shelfId }).error, "not_found");
});

test("nonsense ranges and forbidden variables are refused by name", () => {
  const ir = shelf();
  const bad = [
    [{ goal: "lighter", variables: [{ id: "SHELF:props.frameModel.loadCases.0.udl.0.w.2", min: "1 mm", max: "2 mm" }] }, /not a size that may change/],
    [{ goal: "lighter", variables: [{ id: "SHELF:props.frameModel.factorOfSafety.value", min: "1 mm", max: "2 mm" }] }, /not a size that may change/],
    [{ goal: "lighter", variables: [{ id: "BOARD:material", min: "1 mm", max: "2 mm" }] }, /not a size that may change/],
    [{ goal: "lighter", variables: [{ id: "BOARD:geometry.length", min: "1 m", max: "2 m" }] }, /not a size that may change/, "span stays as drawn"],
    [{ goal: "lighter", variables: [{ id: "BOARD:geometry.height", min: "25 mm", max: "3 mm" }] }, /lowest below highest/],
    [{ goal: "lighter", variables: [{ id: "BOARD:geometry.height", min: "0 mm", max: "3 mm" }] }, /more than zero/],
    [{ goal: "lighter", variables: [{ id: "BOARD:geometry.height", min: "1 mm", max: "2 m" }] }, /1000×/],
    [{ goal: "lighter", variables: [shelfVars[0], shelfVars[0]] }, /listed twice/],
    [{ goal: "lighter", variables: [] }, /at least one size/],
    [{ goal: "prettier", variables: shelfVars }, /goal must be/],
    [{ goal: "lighter", cap: 0, variables: shelfVars }, /between 1 and 1000/],
    [{ goal: "lighter", cap: 1001, variables: shelfVars }, /between 1 and 1000/],
  ];
  for (const [input, re] of bad) {
    const v = validateOvernightSettings(ir, input);
    assert.equal(v.ok, false, JSON.stringify(input));
    assert.match(v.errors.join("; "), re);
  }
  assert.equal(validateOvernightSettings(ir, { goal: "lighter", cap: 20, seed: 7, variables: shelfVars }).ok, true);
});

test("finishes and saves: winners ranked by the goal, receipts kept, original untouched, winner opens as a new build", async () => {
  const { db, shelfId } = setup();
  const before = JSON.stringify(loadBuild(db, shelfId, "u1").plan.ir);
  const s = startOvernightRun(db, { userId: "u1", buildId: shelfId, input: { goal: "lighter", cap: 20, seed: 7, variables: shelfVars }, idempotencyKey: "k-finish", startWorker: false });
  assert.equal(s.ok, true, s.message);
  const done = await finish(db, s.run.id);
  assert.equal(done.status, "done");
  assert.equal(done.tried, 20);
  assert.equal(done.passed + done.failed, 20);
  assert.equal(done.failureReasons.reduce((n, r) => n + r.count, 0), done.failed, "every failure has a named reason");
  assert.ok(done.winners.length >= 1 && done.winners.length <= 3);
  const masses = done.winners.map((w) => w.massKg);
  assert.deepEqual(masses, [...masses].sort((a, b) => a - b), "lighter goal ranks lightest first");
  assert.ok(masses[0] < done.original.massKg, "winner is really lighter than the starting shelf");
  assert.equal(done.originalBest, false);
  for (const w of done.winners) {
    assert.ok(w.checks.length >= 1 && w.checks.every((c) => c.utilization <= 1), "winner passed the checks we ran");
    assert.ok(w.why.some((t) => /passed the \d+ checks? we ran/.test(t)), w.why.join("; "));
    assert.ok(w.uncertainty && (w.uncertainty.probabilityAnyNotMet || w.uncertainty.unavailable), "finalist uncertainty recorded or honestly unavailable");
  }
  const receipts = db.prepare("SELECT COUNT(*) AS n FROM conkay_overnight_versions WHERE run_id = ? AND receipt_json IS NOT NULL").get(s.run.id).n;
  assert.equal(receipts, 20, "every tried version keeps its receipt");
  assert.equal(JSON.stringify(loadBuild(db, shelfId, "u1").plan.ir), before, "original design untouched");
  const opened = await openOvernightWinner(db, { userId: "u1", runId: s.run.id, versionId: done.winners[0].versionId });
  assert.equal(opened.ok, true, opened.message);
  assert.notEqual(opened.buildId, shelfId);
  const winnerBuild = loadBuild(db, opened.buildId, "u1");
  assert.match(winnerBuild.plan.ir.design.name, /overnight winner/);
  assert.equal(JSON.stringify(loadBuild(db, shelfId, "u1").plan.ir), before, "original still untouched after opening");
  const again = await openOvernightWinner(db, { userId: "u1", runId: s.run.id, versionId: done.winners[0].versionId });
  assert.equal(again.buildId, opened.buildId, "opening twice opens the same new build");
  assert.equal(again.alreadyOpened, true);
  const audit = db.prepare("SELECT status FROM autonomy_runs WHERE job = 'conkay-overnight' ORDER BY created_at, rowid").all().map((r) => r.status);
  assert.deepEqual(audit, ["started", "done"]);
});

test("survives a restart half way: cursor and centres are saved, resume tries each version once", async () => {
  const { db, shelfId } = setup();
  const s = startOvernightRun(db, { userId: "u1", buildId: shelfId, input: { goal: "lighter", cap: 30, seed: 11, variables: shelfVars }, startWorker: false });
  const part = await stepOvernightRun(db, s.run.id, { maxVersions: 5, ignoreIntensity: true });
  assert.equal(part.tried, 5);
  assert.equal(part.status, "running");
  // "Restart": nothing in memory carries over — a fresh step reads the row.
  const mid = await stepOvernightRun(db, s.run.id, { maxVersions: 14, ignoreIntensity: true });
  assert.equal(mid.tried, 19, "past the phase-1 spread (18), centres saved");
  assert.ok(db.prepare("SELECT centers_json FROM conkay_overnight_runs WHERE id = ?").get(s.run.id).centers_json);
  const done = await finish(db, s.run.id);
  assert.equal(done.tried, 30);
  const idx = db.prepare("SELECT idx FROM conkay_overnight_versions WHERE run_id = ? ORDER BY idx").all(s.run.id).map((r) => r.idx);
  assert.deepEqual(idx, Array.from({ length: 30 }, (_, i) => i), "each version tried exactly once");
});

test("same settings and seed give the same versions; a different seed spreads differently", () => {
  const v = validateOvernightSettings(shelf(), { goal: "lighter", cap: 20, seed: 7, variables: shelfVars });
  assert.deepEqual(planSearchPoints(v.settings), planSearchPoints(v.settings));
  const centers = [[0.01, 0.25]];
  assert.deepEqual(candidateAt(v.settings, centers, 15), candidateAt(v.settings, centers, 15));
  const other = validateOvernightSettings(shelf(), { goal: "lighter", cap: 20, seed: 8, variables: shelfVars });
  assert.notDeepEqual(planSearchPoints(other.settings), planSearchPoints(v.settings));
  for (const point of planSearchPoints(v.settings)) {
    point.forEach((x, i) => assert.ok(x >= v.settings.variables[i].minSi && x <= v.settings.variables[i].maxSi, "inside the ranges"));
  }
});

test("another account cannot see, stop, resume, cancel or open it", async () => {
  const { db, shelfId } = setup();
  const s = startOvernightRun(db, { userId: "u1", buildId: shelfId, input: { goal: "lighter", cap: 20, seed: 7, variables: shelfVars }, startWorker: false });
  const done = await finish(db, s.run.id);
  for (const r of [
    getOvernightRun(db, { userId: "intruder", runId: s.run.id }),
    pauseOvernightRun(db, { userId: "intruder", runId: s.run.id }),
    resumeOvernightRun(db, { userId: "intruder", runId: s.run.id }),
    cancelOvernightRun(db, { userId: "intruder", runId: s.run.id }),
    await openOvernightWinner(db, { userId: "intruder", runId: s.run.id, versionId: done.winners[0].versionId }),
    startOvernightRun(db, { userId: "intruder", buildId: shelfId, input: { goal: "lighter", cap: 5, variables: shelfVars }, startWorker: false }),
  ]) assert.equal(r.ok, false, JSON.stringify(r));
  assert.deepEqual(listOvernightRuns(db, { userId: "intruder" }).runs, []);
  assert.equal(getOvernightRun(db, { userId: "u1", runId: s.run.id }).run.status, "done", "owner's run unaffected");
});

test("pressing Start twice makes one run; one active run per person", async () => {
  const { db, shelfId, postId } = setup();
  const input = { goal: "lighter", cap: 20, seed: 7, variables: shelfVars };
  const a = startOvernightRun(db, { userId: "u1", buildId: shelfId, input, idempotencyKey: "same-press", startWorker: false });
  const b = startOvernightRun(db, { userId: "u1", buildId: shelfId, input, idempotencyKey: "same-press", startWorker: false });
  assert.equal(a.run.id, b.run.id);
  assert.equal(b.alreadyStarted, true);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM conkay_overnight_runs").get().n, 1);
  const second = startOvernightRun(db, { userId: "u1", buildId: postId, input: { goal: "stronger", cap: 20, variables: postVars }, idempotencyKey: "other", startWorker: false });
  assert.equal(second.ok, false);
  assert.equal(second.error, "active_run_exists");
  assert.equal(cancelOvernightRun(db, { userId: "u1", runId: a.run.id }).ok, true);
  const third = startOvernightRun(db, { userId: "u1", buildId: postId, input: { goal: "stronger", cap: 20, variables: postVars }, idempotencyKey: "other", startWorker: false });
  assert.equal(third.ok, true, third.message);
  cancelOvernightRun(db, { userId: "u1", runId: third.run.id });
});

test("pause, resume and cancel follow the run's real status", async () => {
  const { db, shelfId } = setup();
  const s = startOvernightRun(db, { userId: "u1", buildId: shelfId, input: { goal: "lighter", cap: 20, seed: 7, variables: shelfVars }, startWorker: false });
  assert.equal(resumeOvernightRun(db, { userId: "u1", runId: s.run.id }).error, "wrong_status");
  assert.equal(pauseOvernightRun(db, { userId: "u1", runId: s.run.id }).run.status, "paused");
  const stepped = await stepOvernightRun(db, s.run.id, { maxVersions: 5, ignoreIntensity: true });
  assert.equal(stepped.tried, 0, "a paused run does not advance");
  assert.equal(resumeOvernightRun(db, { userId: "u1", runId: s.run.id }).run.status, "running");
  const cancelled = cancelOvernightRun(db, { userId: "u1", runId: s.run.id });
  assert.equal(cancelled.run.status, "cancelled");
  assert.match(cancelled.run.message, /Cancelled after 0 of 20 versions/);
  assert.equal(resumeOvernightRun(db, { userId: "u1", runId: s.run.id }).error, "wrong_status");
  assert.equal(pauseOvernightRun(db, { userId: "u1", runId: s.run.id }).error, "wrong_status");
});

test("paused near the end, resumed, still finishes from the saved versions", async () => {
  const { db, shelfId } = setup();
  const s = startOvernightRun(db, { userId: "u1", buildId: shelfId, input: { goal: "lighter", cap: 6, seed: 7, variables: shelfVars }, startWorker: false });
  await stepOvernightRun(db, s.run.id, { maxVersions: 5, ignoreIntensity: true });
  assert.equal(pauseOvernightRun(db, { userId: "u1", runId: s.run.id }).run.status, "paused");
  assert.equal(resumeOvernightRun(db, { userId: "u1", runId: s.run.id }).run.status, "running");
  const done = await finish(db, s.run.id);
  assert.equal(done.status, "done");
  assert.equal(done.tried, 6);
});

test("a run where nothing passes says so, with the reasons", async () => {
  const { db, shelfId } = setup();
  const s = startOvernightRun(db, { userId: "u1", buildId: shelfId,
    input: { goal: "lighter", cap: 10, seed: 3, variables: [{ id: "BOARD:geometry.height", min: "1 mm", max: "2 mm" }] }, startWorker: false });
  const done = await finish(db, s.run.id);
  assert.equal(done.status, "done");
  assert.equal(done.passed, 0);
  assert.deepEqual(done.winners, []);
  assert.match(done.message, /Nothing passed/);
  assert.ok(done.failureReasons.length >= 1);
  assert.match(done.failureReasons[0].reason, /von Mises/);
});

test("when the original is already the best, it says that", async () => {
  const { db, shelfId } = setup();
  const s = startOvernightRun(db, { userId: "u1", buildId: shelfId,
    input: { goal: "lighter", cap: 10, seed: 5, variables: [{ id: "BOARD:geometry.height", min: "3/4 in", max: "1 in" }] }, startWorker: false });
  const done = await finish(db, s.run.id);
  assert.equal(done.originalBest, true);
  assert.match(done.message, /already the best/);
});

test("cheaper: refused without a cost estimate, ranked by estimate with one", async () => {
  const { db, shelfId, postId } = setup();
  const refused = startOvernightRun(db, { userId: "u1", buildId: shelfId, input: { goal: "cheaper", cap: 10, variables: shelfVars }, startWorker: false });
  assert.equal(refused.ok, false);
  assert.equal(refused.error, "no_cost_estimate");
  const s = startOvernightRun(db, { userId: "u1", buildId: postId, input: { goal: "cheaper", cap: 30, seed: 9, variables: postVars }, startWorker: false });
  assert.equal(s.ok, true, s.message);
  const done = await finish(db, s.run.id);
  assert.ok(done.winners.length >= 1, done.message);
  const costs = done.winners.map((w) => w.costUsd);
  assert.deepEqual(costs, [...costs].sort((a, b) => a - b));
  assert.ok(costs.every((c) => c != null && c > 0));
});

test("stronger: a failing start finds versions whose closest check uses less of its limit", async () => {
  const { db, postId } = setup();
  const prep = overnightPrepare(db, { userId: "u1", buildId: postId });
  assert.equal(prep.original.feasible, false, "the post starts out failing");
  const s = startOvernightRun(db, { userId: "u1", buildId: postId, input: { goal: "stronger", cap: 30, seed: 9, variables: postVars }, startWorker: false });
  const done = await finish(db, s.run.id);
  assert.ok(done.winners.length >= 1, done.message);
  assert.ok(done.winners[0].worstUtilization <= 1);
  assert.ok(done.winners[0].worstUtilization < prep.original.worstUtilization);
});

test("a version that weakened the question is refused, never passed", () => {
  const v = validateOvernightSettings(shelf(), { goal: "lighter", cap: 5, seed: 1, variables: shelfVars });
  // Pretend the starting design carried twice the load: every real version
  // now "carries less than was asked" and must be refused by weakerThan.
  const r = runVersion({ ir: shelf(), settings: v.settings, values: [0.01905, 0.254],
    originalDemands: { total: 100000, factor: 2, limits: [], solvers: ["structure.frame"] } });
  assert.equal(r.passed, false);
  assert.match(r.reason, /refused: it carried less load/);
});

test("autonomy off: start is refused and a running run does not advance", async () => {
  const { db, shelfId } = setup();
  const prior = process.env.CONCORD_AI_INTENSITY;
  try {
    process.env.CONCORD_AI_INTENSITY = "off";
    const refused = startOvernightRun(db, { userId: "u1", buildId: shelfId, input: { goal: "lighter", cap: 5, variables: shelfVars }, startWorker: false });
    assert.equal(refused.error, "autonomy_off");
    delete process.env.CONCORD_AI_INTENSITY;
    const s = startOvernightRun(db, { userId: "u1", buildId: shelfId, input: { goal: "lighter", cap: 5, variables: shelfVars }, startWorker: false });
    process.env.CONCORD_AI_INTENSITY = "off";
    const stepped = await stepOvernightRun(db, s.run.id, { maxVersions: 5 });
    assert.equal(stepped.waiting, "autonomy_off");
    assert.equal(stepped.tried, 0);
    cancelOvernightRun(db, { userId: "u1", runId: s.run.id });
  } finally {
    if (prior == null) delete process.env.CONCORD_AI_INTENSITY; else process.env.CONCORD_AI_INTENSITY = prior;
  }
});

test("pruning keeps every winner and at most 500 others; totals stay true", () => {
  const { db, shelfId } = setup();
  const s = startOvernightRun(db, { userId: "u1", buildId: shelfId, input: { goal: "lighter", cap: 5, variables: shelfVars }, startWorker: false });
  // TEST rows: fabricated version records to prove the prune bound only.
  const ins = db.prepare(`INSERT INTO conkay_overnight_versions (id, run_id, idx, settings_json, values_json, passed, score, is_winner, created_at)
    VALUES (?, ?, ?, '[]', '[]', 1, ?, ?, ?)`);
  db.transaction(() => {
    for (let i = 0; i < 512; i++) ins.run(`test_v${i}`, s.run.id, i, i, i < 2 ? 1 : 0, Date.now());
  })();
  assert.equal(pruneVersions(db, s.run.id), 10);
  const kept = db.prepare("SELECT COUNT(*) AS n, SUM(is_winner) AS w FROM conkay_overnight_versions WHERE run_id = ?").get(s.run.id);
  assert.equal(kept.n, 502);
  assert.equal(kept.w, 2);
  cancelOvernightRun(db, { userId: "u1", runId: s.run.id });
});

test("lens actions: same actions for button and Kay, owner-checked, start is ask-first", async () => {
  const { db, shelfId } = setup();
  const actions = new Map();
  registerConkayDesignActions((domain, name, fn) => actions.set(`${domain}.${name}`, fn));
  const ctx = (userId) => ({ db, userId, actor: { userId } });
  const prep = await actions.get("conkay_design.overnight-prepare")(ctx("u1"), {}, { buildId: shelfId });
  assert.equal(prep.ok, true);
  assert.ok(prep.result.variables.length >= 2);
  const started = await actions.get("conkay_design.overnight-start")(ctx("u1"), {},
    { buildId: shelfId, goal: "lighter", cap: 5, seed: 7, variables: shelfVars, idempotencyKey: "lens-1" });
  assert.equal(started.ok, true, started.message);
  const runId = started.result.run.id;
  const other = await actions.get("conkay_design.overnight-get")(ctx("intruder"), {}, { runId });
  assert.equal(other.ok, false);
  const anon = await actions.get("conkay_design.overnight-list")({ db }, {}, {});
  assert.equal(anon.error, "auth_required");
  assert.ok(askFirst("conkay_design", "overnight-start"), "Kay must ask the person before starting a run");
  await actions.get("conkay_design.overnight-cancel")(ctx("u1"), {}, { runId });
});

// ── pass 2 pins (F1-AUDIT-1 must-fix list) ───────────────────────────────────

test("pass2: six concurrent steps single-flight — reasons reconcile, one done record, cursor exact", async () => {
  const { db, shelfId } = setup();
  const s = startOvernightRun(db, { userId: "u1", buildId: shelfId, input: { goal: "lighter", cap: 30, seed: 7, variables: shelfVars }, startWorker: false });
  const views = await Promise.all(Array.from({ length: 6 }, () =>
    stepOvernightRun(db, s.run.id, { budgetMs: 60_000, ignoreIntensity: true })));
  assert.ok(views.some((v) => v.waiting === "already_running"), "overlapping steps are turned away, not interleaved");
  const done = await finish(db, s.run.id);
  assert.equal(done.status, "done");
  assert.equal(done.tried, 30);
  assert.equal(done.passed + done.failed, 30);
  assert.equal(done.failureReasons.reduce((n, r) => n + r.count, 0), done.failed, "reason counts sum to failed exactly");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM conkay_overnight_versions WHERE run_id = ?").get(s.run.id).n, 30, "rows = tried");
  assert.equal(db.prepare("SELECT next_index FROM conkay_overnight_runs WHERE id = ?").get(s.run.id).next_index, 30, "cursor never regressed");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM autonomy_runs WHERE job = 'conkay-overnight' AND status = 'done'").get().n, 1, "one done record");
});

test("pass2: DB lease blocks a second connection stepping the same run", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ovn-lease-"));
  const file = path.join(dir, "test.db");
  const db1 = new Database(file); m518(db1); m553(db1); m555(db1);
  const shelfId = saveBuild(db1, { userId: "u1", brief: "TEST shelf", answers: [],
    result: { ok: true, summary: "s", ir: shelf(), plan: { questions: [], assumptions: [], sources: [] }, report: { verdict: "passes_checked", headline: "h" } } });
  const s = startOvernightRun(db1, { userId: "u1", buildId: shelfId, input: { goal: "lighter", cap: 20, seed: 7, variables: shelfVars }, startWorker: false });
  const db2 = new Database(file);
  let second = null;
  const view = await stepOvernightRun(db1, s.run.id, { maxVersions: 3, ignoreIntensity: true,
    onVersionComputed: async (index) => {
      if (index === 0) second = await stepOvernightRun(db2, s.run.id, { maxVersions: 3, ignoreIntensity: true });
    } });
  assert.equal(second.waiting, "already_running", "second instance cannot step under the lease");
  assert.equal(view.tried, 3);
  const done = await finish(db1, s.run.id);
  assert.equal(done.tried, 20);
  assert.equal(done.failureReasons.reduce((n, r) => n + r.count, 0), done.failed);
  db2.close(); db1.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("pass2: cancel or pause mid-version — rows, counts and message agree exactly", async () => {
  const { db, shelfId } = setup();
  const s = startOvernightRun(db, { userId: "u1", buildId: shelfId, input: { goal: "lighter", cap: 30, seed: 7, variables: shelfVars }, startWorker: false });
  const view = await stepOvernightRun(db, s.run.id, { budgetMs: 60_000, ignoreIntensity: true,
    onVersionComputed: (index) => { if (index === 5) cancelOvernightRun(db, { userId: "u1", runId: s.run.id }); } });
  assert.equal(view.status, "cancelled");
  const rows = db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(passed),0) AS p FROM conkay_overnight_versions WHERE run_id = ?").get(s.run.id);
  assert.equal(view.tried, rows.n, "tried = version rows, including the one computing at cancel");
  assert.equal(view.passed, rows.p);
  assert.equal(view.passed + view.failed, view.tried);
  assert.match(view.message, new RegExp(`Cancelled after ${view.tried} of 30 versions \\(${view.passed} passed, ${view.failed} failed\\)`));
  assert.equal(view.failureReasons.reduce((n, r) => n + r.count, 0), view.failed);

  const s2 = startOvernightRun(db, { userId: "u1", buildId: shelfId, input: { goal: "lighter", cap: 10, seed: 7, variables: shelfVars }, startWorker: false });
  const paused = await stepOvernightRun(db, s2.run.id, { budgetMs: 60_000, ignoreIntensity: true,
    onVersionComputed: (index) => { if (index === 2) pauseOvernightRun(db, { userId: "u1", runId: s2.run.id }); } });
  assert.equal(paused.status, "paused");
  assert.equal(paused.tried, 3, "the computing version is counted, then the pause holds");
  resumeOvernightRun(db, { userId: "u1", runId: s2.run.id });
  assert.equal((await finish(db, s2.run.id)).tried, 10);
});

test("pass2: cancel during finalist recheck wins; no done record", async () => {
  const { db, shelfId } = setup();
  const s = startOvernightRun(db, { userId: "u1", buildId: shelfId, input: { goal: "lighter", cap: 6, seed: 7, variables: shelfVars }, startWorker: false });
  const view = await stepOvernightRun(db, s.run.id, { budgetMs: 60_000, ignoreIntensity: true,
    onFinalist: () => cancelOvernightRun(db, { userId: "u1", runId: s.run.id }) });
  assert.equal(view.status, "cancelled");
  assert.equal(view.winners, null);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM autonomy_runs WHERE job = 'conkay-overnight' AND status = 'done'").get().n, 0);
});

test("pass2: concurrent open-winner makes one build; sequential reopen returns it; original untouched", async () => {
  const { db, shelfId } = setup();
  const before = JSON.stringify(loadBuild(db, shelfId, "u1").plan.ir);
  const s = startOvernightRun(db, { userId: "u1", buildId: shelfId, input: { goal: "lighter", cap: 20, seed: 7, variables: shelfVars }, startWorker: false });
  const done = await finish(db, s.run.id);
  const buildsBefore = db.prepare("SELECT COUNT(*) AS n FROM conkay_builds").get().n;
  const [a, b] = await Promise.all([
    openOvernightWinner(db, { userId: "u1", runId: s.run.id, versionId: done.winners[0].versionId }),
    openOvernightWinner(db, { userId: "u1", runId: s.run.id, versionId: done.winners[0].versionId }),
  ]);
  assert.equal(a.ok, true, a.message);
  assert.equal(b.ok, true, b.message);
  assert.equal(a.buildId, b.buildId, "both callers get the one new build");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM conkay_builds").get().n, buildsBefore + 1, "exactly one build saved");
  const again = await openOvernightWinner(db, { userId: "u1", runId: s.run.id, versionId: done.winners[0].versionId });
  assert.equal(again.buildId, a.buildId);
  assert.equal(again.alreadyOpened, true);
  assert.equal(JSON.stringify(loadBuild(db, shelfId, "u1").plan.ir), before, "original untouched");
});

test("pass2: will-not-change shows limits and conditions, same source as enforcement", async () => {
  const ir = shelf();
  ir.requirements = [{ id: "REQ-MASS", label: "board mass at most 20 kg", of: { solver: "mass.part", target: "BOARD", output: "mass" }, max: "20 kg" }];
  ir.nodes[1].props = { aero: { speed: "12 m/s" }, cooling: { startTemperature: "80 C" }, tipping: { masses: [{ name: "books on top", mass: "5 kg" }] } };
  const wnc = willNotChange(ir);
  const kinds = new Set(wnc.map((w) => w.kind));
  for (const k of ["load", "safety factor", "material", "condition", "limit"]) assert.ok(kinds.has(k), `kind ${k} shown: ${[...kinds]}`);
  const limit = wnc.find((w) => w.kind === "limit");
  assert.match(limit.label, /board mass at most 20 kg/);
  assert.match(limit.value, /at most 20 kg/);
  assert.ok(wnc.some((w) => w.kind === "condition" && /flight speed/.test(w.label)));
  assert.ok(wnc.some((w) => w.kind === "condition" && /books on top/.test(w.label)), "carried mass is a condition, not a load");
  // A design with a requirement limit can actually win: compiled limits
  // carry { si, dim } and weakerThan must read them, not NaN-refuse all.
  const { db } = setup();
  const irRun = shelf();
  irRun.requirements = ir.requirements;
  const buildId = saveBuild(db, { userId: "u1", brief: "TEST shelf with limit", answers: [],
    result: { ok: true, summary: "s", ir: irRun, plan: { questions: [], assumptions: [], sources: [] }, report: { verdict: "passes_checked", headline: "h" } } });
  const prep = overnightPrepare(db, { userId: "u1", buildId });
  assert.ok(prep.willNotChange.some((w) => w.kind === "limit"), "prepare shows the enforced limit");
  const s = startOvernightRun(db, { userId: "u1", buildId, input: { goal: "lighter", cap: 20, seed: 7, variables: shelfVars }, startWorker: false });
  const done = await finish(db, s.run.id);
  assert.ok(done.passed > 0, `versions pass under a stated limit: ${done.message}`);
  assert.ok(done.winners.length >= 1);
  assert.ok(!done.failureReasons.some((r) => /loosened the limit/.test(r.rawReason)), "no NaN loosened-limit refusals");
});

test("pass2: why-lines lead with the goal that was asked for", async () => {
  const { db, shelfId, postId } = setup();
  const strong = startOvernightRun(db, { userId: "u1", buildId: postId, input: { goal: "stronger", cap: 30, seed: 9, variables: postVars }, startWorker: false });
  const strongDone = await finish(db, strong.run.id);
  assert.match(strongDone.winners[0].why[0], /closest check.*uses 27 % of its limit, against 958 %/, strongDone.winners[0].why.join("; "));
  assert.doesNotMatch(strongDone.winners[0].why.join("; "), /901 %/, "no misleading mass percentage anywhere");
  const cheap = startOvernightRun(db, { userId: "u1", buildId: postId, input: { goal: "cheaper", cap: 30, seed: 9, variables: postVars }, startWorker: false });
  const cheapDone = await finish(db, cheap.run.id);
  assert.match(cheapDone.winners[0].why[0], /material estimate \$/, cheapDone.winners[0].why.join("; "));
  const light = startOvernightRun(db, { userId: "u1", buildId: shelfId, input: { goal: "lighter", cap: 20, seed: 7, variables: shelfVars }, startWorker: false });
  const lightDone = await finish(db, light.run.id);
  assert.match(lightDone.winners[0].why[0], /lighter by .* kg/, lightDone.winners[0].why.join("; "));
  // Per-check plain words ride with the raw names.
  for (const c of strongDone.winners[0].checks) {
    assert.ok(c.plain && c.check, "plain + raw check names");
  }
  assert.match(strongDone.winners[0].checks.map((c) => c.plain).join("; "), /stress in the material/);
});

test("pass2: fresh stored seed per run; explicit seed reproduces the same winners", async () => {
  const { db, shelfId } = setup();
  const a = startOvernightRun(db, { userId: "u1", buildId: shelfId, input: { goal: "lighter", cap: 5, variables: shelfVars }, startWorker: false });
  cancelOvernightRun(db, { userId: "u1", runId: a.run.id });
  const b = startOvernightRun(db, { userId: "u1", buildId: shelfId, input: { goal: "lighter", cap: 5, variables: shelfVars }, startWorker: false });
  assert.ok(Number.isInteger(a.run.seed) && Number.isInteger(b.run.seed));
  assert.notEqual(a.run.seed, b.run.seed, "improve again explores new versions by default");
  assert.equal(b.run.settings.seed, b.run.seed, "the seed used is stored on the run");
  cancelOvernightRun(db, { userId: "u1", runId: b.run.id });
  const runExplicit = async () => {
    const s = startOvernightRun(db, { userId: "u1", buildId: shelfId, input: { goal: "lighter", cap: 20, seed: 424242, variables: shelfVars }, startWorker: false });
    assert.equal(s.run.seed, 424242);
    return finish(db, s.run.id);
  };
  const first = await runExplicit();
  const second = await runExplicit();
  assert.deepEqual(second.winners.map((w) => [w.idx, w.values]), first.winners.map((w) => [w.idx, w.values]),
    "same explicit seed + ranges = same versions and winners");
});

test("pass2: idempotency fingerprint — different payload refused by name, same payload returns the run", async () => {
  const { db, shelfId, postId } = setup();
  const input = { goal: "lighter", cap: 5, variables: shelfVars };
  const a = startOvernightRun(db, { userId: "u1", buildId: shelfId, input, idempotencyKey: "press-1", startWorker: false });
  assert.equal(a.ok, true);
  cancelOvernightRun(db, { userId: "u1", runId: a.run.id });
  const mismatch = startOvernightRun(db, { userId: "u1", buildId: postId, input: { goal: "stronger", cap: 5, variables: postVars }, idempotencyKey: "press-1", startWorker: false });
  assert.equal(mismatch.ok, false, "never silently returns the old cancelled run for a different ask");
  assert.equal(mismatch.error, "idempotency_key_reused");
  const mismatchGoal = startOvernightRun(db, { userId: "u1", buildId: shelfId, input: { goal: "stronger", cap: 5, variables: shelfVars }, idempotencyKey: "press-1", startWorker: false });
  assert.equal(mismatchGoal.error, "idempotency_key_reused");
  const retry = startOvernightRun(db, { userId: "u1", buildId: shelfId, input, idempotencyKey: "press-1", startWorker: false });
  assert.equal(retry.ok, true);
  assert.equal(retry.run.id, a.run.id, "same key + same payload is the same press");
  assert.equal(retry.alreadyStarted, true);
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_conkay_overnight_one_active'").get(),
    "one-active partial unique index exists as the cross-process backstop");
});

test("pass2: prune bound holds on cancel and fail; totals and reasons stay true", () => {
  const { db, shelfId } = setup();
  const fabricate = (runId, n) => {
    // TEST rows: fabricated version records to prove the bound only.
    const ins = db.prepare(`INSERT INTO conkay_overnight_versions (id, run_id, idx, settings_json, values_json, passed, score, worst_utilization, failing_json, reason, is_winner, created_at)
      VALUES (?, ?, ?, '[]', '[]', ?, ?, ?, ?, ?, 0, ?)`);
    db.transaction(() => {
      for (let i = 0; i < n; i++) {
        const passed = i % 2 === 0;
        ins.run(`test_${runId}_${i}`, runId, i, passed ? 1 : 0, passed ? i : null, passed ? 0.5 : 2,
          passed ? "[]" : JSON.stringify([{ check: "books: M1 von Mises ≤ Fy / 2", utilization: 2 }]),
          passed ? null : "books: M1 von Mises ≤ Fy / 2 at 200 % of its limit", Date.now());
      }
      db.prepare("UPDATE conkay_overnight_runs SET tried = ?, passed = ?, failed = ?, next_index = ? WHERE id = ?")
        .run(n, Math.ceil(n / 2), Math.floor(n / 2), n, runId);
    })();
  };
  const a = startOvernightRun(db, { userId: "u1", buildId: shelfId, input: { goal: "lighter", cap: 1000, variables: shelfVars }, startWorker: false });
  fabricate(a.run.id, 600);
  const cancelled = cancelOvernightRun(db, { userId: "u1", runId: a.run.id });
  assert.equal(cancelled.run.keptVersions, 500, "cancel keeps at most 500 others");
  assert.equal(cancelled.run.tried, 600, "true total survives pruning");
  assert.equal(cancelled.run.passed, 300);
  assert.equal(cancelled.run.failureReasons.reduce((n, r) => n + r.count, 0), 300, "reason counts survive pruning via baseline");
  assert.match(cancelled.run.failureReasons[0].reason, /stress in the material/, "plain words lead");
  assert.match(cancelled.run.failureReasons[0].rawReason, /von Mises/, "raw solver name retained");
  assert.equal(cancelled.run.failureReasons[0].closestUtilization, 2, "closest retained");
  assert.ok(!/stress in the material \(von Mises\); stress in the material/.test(cancelled.run.failureReasons[0].reason), "plain reason does not repeat itself per load case");

  const b = startOvernightRun(db, { userId: "u1", buildId: shelfId, input: { goal: "lighter", cap: 1000, variables: shelfVars }, startWorker: false });
  fabricate(b.run.id, 600);
  assert.equal(failOvernightRun(db, b.run.id, new Error("TEST worker boom")), true);
  const failed = getOvernightRun(db, { userId: "u1", runId: b.run.id }).run;
  assert.equal(failed.status, "failed");
  assert.equal(failed.keptVersions, 500, "fail keeps at most 500 others");
  assert.equal(failed.tried, 600);
  const rec = db.prepare("SELECT status, detail_json FROM autonomy_runs WHERE job = 'conkay-overnight' AND status = 'failed' ORDER BY created_at DESC, rowid DESC LIMIT 1").get();
  assert.ok(rec, "failed run records autonomy failed");
  assert.match(rec.detail_json, /TEST worker boom/, "with the reason");
  assert.equal(failOvernightRun(db, b.run.id, new Error("again")), false, "second fail lands nothing, records nothing");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM autonomy_runs WHERE job = 'conkay-overnight' AND status = 'failed'").get().n, 1);
});

test("pass2: worker tick failure marks failed and records autonomy failed with reason", async () => {
  const { db, shelfId } = setup();
  const s = startOvernightRun(db, { userId: "u1", buildId: shelfId, input: { goal: "lighter", cap: 10, variables: shelfVars }, startWorker: false });
  // Corrupt the settings so stepping throws, as a damaged row would.
  db.prepare("UPDATE conkay_overnight_runs SET settings_json = ? WHERE id = ?")
    .run(JSON.stringify({ goal: "lighter", cap: 10, seed: 1 }), s.run.id);
  await tickOvernightWorker(db);
  const view = getOvernightRun(db, { userId: "u1", runId: s.run.id }).run;
  assert.equal(view.status, "failed");
  assert.match(view.message, /stopped on an error/);
  const rec = db.prepare("SELECT detail_json FROM autonomy_runs WHERE job = 'conkay-overnight' AND status = 'failed'").get();
  assert.ok(rec, "autonomy failed record exists");
  assert.ok(JSON.parse(rec.detail_json).reason, "reason recorded");
});

test("pass2: phase-2 centres are the closest to passing when nothing passed", async () => {
  const { db, shelfId } = setup();
  const s = startOvernightRun(db, { userId: "u1", buildId: shelfId,
    input: { goal: "lighter", cap: 10, seed: 3, variables: [{ id: "BOARD:geometry.height", min: "1 mm", max: "2 mm" }] }, startWorker: false });
  await stepOvernightRun(db, s.run.id, { maxVersions: 6, ignoreIntensity: true }); // phase 1 = 6
  await stepOvernightRun(db, s.run.id, { maxVersions: 1, ignoreIntensity: true }); // centres chosen here
  const centers = JSON.parse(db.prepare("SELECT centers_json FROM conkay_overnight_runs WHERE id = ?").get(s.run.id).centers_json);
  const closest = db.prepare(`SELECT values_json FROM conkay_overnight_versions WHERE run_id = ? AND idx < 6
    ORDER BY worst_utilization IS NULL, worst_utilization ASC, idx ASC LIMIT 3`).all(s.run.id)
    .map((r) => JSON.parse(r.values_json));
  assert.deepEqual(centers, closest, "centres = three closest-to-passing phase-1 versions");
  const done = await finish(db, s.run.id);
  assert.equal(done.passed, 0);
  assert.ok(done.failureReasons[0].closestUtilization > 1, "closest failure retained for the morning screen");
  assert.match(done.failureReasons[0].reason, /stress in the material/);
});

test("pass2: evaluate cost/demands are opt-in so sizeBuild's loop does not pay", () => {
  const plain = evaluate(shelf());
  assert.equal(plain.ok, true);
  assert.equal(plain.costUsd, null, "no cost computed unless asked");
  assert.equal(plain.demands, null, "no demands computed unless asked");
  assert.ok(plain.mass > 0 && plain.checks.length >= 1, "mass/checks always real");
  const full = evaluate(shelf(), { cost: true, demands: true });
  assert.ok(full.demands && full.demands.total > 0 && full.demands.factor === 2);
  assert.equal(plainCheckName("books: M1 von Mises ≤ Fy / 2"), "stress in the material (von Mises)");
  assert.equal(plainCheckName("deflection ≤ span/240"), "how much it bends (deflection)");
});

// ── pass 3 pins (F1-AUDIT-2 defects, each reproduced fail-before) ──────────

test("pass3: concurrent opens of different winners — view derives openedBuildId from version rows", async () => {
  const { db, shelfId } = setup();
  const s = startOvernightRun(db, { userId: "u1", buildId: shelfId, input: { goal: "lighter", cap: 20, seed: 7, variables: shelfVars }, startWorker: false });
  const done = await finish(db, s.run.id);
  assert.ok(done.winners.length >= 2, "need two winners");
  const buildsBefore = db.prepare("SELECT COUNT(*) AS n FROM conkay_builds").get().n;
  const [a, b, aAgain] = await Promise.all([
    openOvernightWinner(db, { userId: "u1", runId: s.run.id, versionId: done.winners[0].versionId }),
    openOvernightWinner(db, { userId: "u1", runId: s.run.id, versionId: done.winners[1].versionId }),
    openOvernightWinner(db, { userId: "u1", runId: s.run.id, versionId: done.winners[0].versionId }),
  ]);
  assert.equal(a.ok, true, a.message); assert.equal(b.ok, true, b.message);
  assert.notEqual(a.buildId, b.buildId, "different winners, different builds");
  assert.equal(aAgain.buildId, a.buildId, "same winner concurrently still one build");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM conkay_builds").get().n, buildsBefore + 2, "exactly two builds saved");
  const view = getOvernightRun(db, { userId: "u1", runId: s.run.id }).run;
  assert.equal(view.winners[0].openedBuildId, a.buildId, "winner 1 opened id in view (was lost to stale winners_json)");
  assert.equal(view.winners[1].openedBuildId, b.buildId, "winner 2 opened id in view");
  if (view.winners[2]) assert.equal(view.winners[2].openedBuildId, null, "unopened winner stays null");
  const reopen = await openOvernightWinner(db, { userId: "u1", runId: s.run.id, versionId: done.winners[1].versionId });
  assert.equal(reopen.buildId, b.buildId); assert.equal(reopen.alreadyOpened, true);
});

test("pass3: claim-expiry takeover during slow check saves no duplicate", async () => {
  const { db, shelfId } = setup();
  const s = startOvernightRun(db, { userId: "u1", buildId: shelfId, input: { goal: "lighter", cap: 20, seed: 7, variables: shelfVars }, startWorker: false });
  const done = await finish(db, s.run.id);
  const buildsBefore = db.prepare("SELECT COUNT(*) AS n FROM conkay_builds").get().n;
  // Takeover landed while this caller was checking: claim stolen and the
  // version already opened (to the shelf build, standing in for theirs).
  const landed = await openOvernightWinner(db, { userId: "u1", runId: s.run.id, versionId: done.winners[0].versionId,
    _testHooks: { beforeSave: () => {
      db.prepare("UPDATE conkay_overnight_versions SET opening_claim = 'takeover', opening_claim_until = ?, opened_build_id = ? WHERE id = ?")
        .run(Date.now() + 120_000, shelfId, done.winners[0].versionId);
    } } });
  assert.equal(landed.ok, true, landed.message);
  assert.equal(landed.buildId, shelfId, "returns the takeover's build");
  assert.equal(landed.alreadyOpened, true);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM conkay_builds").get().n, buildsBefore, "loser saved nothing — no orphan duplicate");
  // Takeover claimed but died before landing: wait out its short claim,
  // re-claim, and save exactly one build.
  let stolen = false;
  const retried = await openOvernightWinner(db, { userId: "u1", runId: s.run.id, versionId: done.winners[1].versionId,
    _testHooks: { beforeSave: () => {
      if (stolen) return; stolen = true;
      db.prepare("UPDATE conkay_overnight_versions SET opening_claim = 'takeover', opening_claim_until = ? WHERE id = ?")
        .run(Date.now() + 150, done.winners[1].versionId);
    } } });
  assert.equal(retried.ok, true, retried.message);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM conkay_builds").get().n, buildsBefore + 1, "exactly one build after re-claim");
  const view = getOvernightRun(db, { userId: "u1", runId: s.run.id }).run;
  assert.equal(view.winners[1].openedBuildId, retried.buildId);
});

test("pass3: original failing checks carry plain name with raw retained; nothing-passes is not original-best", async () => {
  const { db, shelfId, postId } = setup();
  const sp = startOvernightRun(db, { userId: "u1", buildId: postId, input: { goal: "stronger", cap: 5, seed: 9, variables: [postVars[0]] }, startWorker: false });
  assert.ok(sp.run.original.failing.length >= 1, "post starts failing");
  assert.match(sp.run.original.failing[0].plain, /stress in the material/, "plain name on starting-design failing line");
  assert.match(sp.run.original.failing[0].check, /von Mises/, "raw solver name retained secondary");
  const strongDone = await finish(db, sp.run.id);
  assert.equal(strongDone.originalBest, false, "failing original with winners is not already-best");
  assert.match(strongDone.original.failing[0].plain, /stress in the material/, "plain survives into morning view");
  const sn = startOvernightRun(db, { userId: "u1", buildId: shelfId,
    input: { goal: "lighter", cap: 10, seed: 3, variables: [{ id: "BOARD:geometry.height", min: "1 mm", max: "2 mm" }] }, startWorker: false });
  const nothing = await finish(db, sn.run.id);
  assert.equal(nothing.passed, 0);
  assert.match(nothing.message, /Nothing passed/);
  assert.equal(nothing.originalBest, false, "nothing passed must not read as already the best");
  assert.deepEqual(nothing.winners, []);
});

test("pass3: legacy terminal run reasons recomputed on ensure-upgrade, baseline unknown named, idempotent", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "f1-legacy-"));
  const file = path.join(dir, "legacy.db");
  let db = new Database(file); m518(db); m553(db); m555(db);
  const buildId = saveBuild(db, { userId: "u1", brief: "TEST legacy", answers: [],
    result: { ok: true, summary: "s", ir: shelf(), plan: { questions: [], assumptions: [], sources: [] }, report: { verdict: "passes_checked", headline: "h" } } });
  // Pass-1 terminal row: plain-object reasons summing 999 against failed 433,
  // 503 kept rows of 650 tried (147 pruned with no baseline kept).
  db.prepare(`INSERT INTO conkay_overnight_runs (id, owner_id, build_id, goal, seed, cap, status, settings_json, base_ir_json, original_json, tried, passed, failed, failure_reasons_json, created_at, updated_at)
    VALUES ('legacy1','u1',?,'lighter',1,650,'done','{}','{}','{}',650,217,433,?,1,1)`)
    .run(buildId, JSON.stringify({ "old reason": 999 }));
  const ins = db.prepare(`INSERT INTO conkay_overnight_versions (id, run_id, idx, settings_json, values_json, passed, failing_json, is_winner, created_at)
    VALUES (?,?,?,?,?,?,?,?,1)`);
  for (let i = 0; i < 503; i++) {
    ins.run(`lv${i}`, "legacy1", i, "[]", "[]", i < 217 ? 1 : 0,
      i < 217 ? "[]" : JSON.stringify([{ check: "tip: M1 von Mises ≤ Fy / 3", utilization: 2 }]), i < 3 ? 1 : 0);
  }
  db.close();
  db = new Database(file);
  ensureOvernightSchema(db);
  const view = getOvernightRun(db, { userId: "u1", runId: "legacy1" }).run;
  assert.equal(view.tried, 650); assert.equal(view.passed, 217); assert.equal(view.failed, 433);
  assert.equal(view.failureReasons.reduce((n, r) => n + r.count, 0), 433, "reasons reconcile with failed, not stale 999");
  const kept = view.failureReasons.find((r) => /stress in the material/.test(r.reason));
  assert.equal(kept.count, 286, "kept-row reasons recomputed from rows");
  assert.match(kept.rawReason, /von Mises/);
  const unknown = view.failureReasons.find((r) => r.rawReason === "legacy pruned baseline unknown");
  assert.ok(unknown, "unrecoverable pruned remainder named, not invented");
  assert.equal(unknown.count, 147);
  const storedOnce = db.prepare("SELECT failure_reasons_json FROM conkay_overnight_runs WHERE id = 'legacy1'").get().failure_reasons_json;
  db.close();
  db = new Database(file);
  ensureOvernightSchema(db);
  const storedTwice = db.prepare("SELECT failure_reasons_json FROM conkay_overnight_runs WHERE id = 'legacy1'").get().failure_reasons_json;
  assert.equal(storedTwice, storedOnce, "second ensure rewrites nothing");
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("pass3: ensure-schema tolerates concurrent ALTER, logs skipped index, throws non-legacy index errors", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "f1-ensure-"));
  const file = path.join(dir, "ensure.db");
  let db = new Database(file); m518(db); m553(db); m555(db);
  // Pass-1 shape: drop the pass-2 columns and the one-active index.
  db.exec("DROP INDEX IF EXISTS idx_conkay_overnight_one_active");
  for (const [t, c] of [["conkay_overnight_runs", "fingerprint"], ["conkay_overnight_runs", "lease_owner"],
    ["conkay_overnight_runs", "lease_until"], ["conkay_overnight_versions", "opening_claim"],
    ["conkay_overnight_versions", "opening_claim_until"]]) {
    try { db.exec(`ALTER TABLE ${t} DROP COLUMN ${c}`); } catch { /* older sqlite: column absent is the point */ }
  }
  // Concurrent upgrader wins the first ALTER; ours then throws duplicate.
  let raced = false;
  const racing = {
    pragma: (...a) => db.pragma(...a),
    prepare: (...a) => db.prepare(...a),
    exec: (sql) => {
      if (!raced && /ADD COLUMN fingerprint/.test(sql)) {
        raced = true;
        db.exec(sql);
        throw new Error("duplicate column name: fingerprint");
      }
      return db.exec(sql);
    },
  };
  ensureOvernightSchema(racing);
  const cols = db.prepare("PRAGMA table_info(conkay_overnight_runs)").all().map((c) => c.name);
  assert.ok(cols.includes("fingerprint") && cols.includes("lease_owner"), "upgrade landed despite ALTER race");
  db.close();
  // Legacy duplicate active runs: index skipped with a named log, no throw.
  db = new Database(file);
  db.exec("DROP INDEX IF EXISTS idx_conkay_overnight_one_active");
  const buildId = saveBuild(db, { userId: "u1", brief: "TEST dup", answers: [],
    result: { ok: true, summary: "s", ir: shelf(), plan: { questions: [], assumptions: [], sources: [] }, report: { verdict: "passes_checked", headline: "h" } } });
  for (const id of ["dup1", "dup2"]) {
    db.prepare(`INSERT INTO conkay_overnight_runs (id, owner_id, build_id, goal, seed, cap, status, settings_json, base_ir_json, original_json, created_at, updated_at)
      VALUES (?,'u1',?,'lighter',1,10,'running','{}','{}','{}',1,1)`).run(id, buildId);
  }
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...a) => warnings.push(a.join(" "));
  try { ensureOvernightSchema(db); } finally { console.warn = origWarn; }
  assert.ok(warnings.some((w) => /one-active index skipped/.test(w)), `skipped index logged by name: ${warnings}`);
  // Non-legacy index failure must throw, never swallow silently.
  const broken = {
    pragma: (...a) => db.pragma(...a),
    prepare: (...a) => db.prepare(...a),
    exec: (sql) => {
      if (/CREATE UNIQUE INDEX/.test(sql)) throw new Error("disk I/O error");
      return db.exec(sql);
    },
  };
  assert.throws(() => ensureOvernightSchema(broken), /disk I\/O error/);
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("pass3: weakerThan refuses dim-mismatch limits; limit display carries the unit word", () => {
  const base = { total: 0, factor: null, solvers: new Set() };
  assert.match(
    weakerThan({ ...base, limits: [{ id: "R", max: { si: 20, dim: "mass" } }] },
               { ...base, limits: [{ id: "R", max: { si: 19, dim: "length" } }] }),
    /changed the limit R from mass to length/, "incomparable dims refused, not waved through on SI numbers");
  assert.equal(
    weakerThan({ ...base, limits: [{ id: "R", max: { si: 20, dim: "mass" } }] },
               { ...base, limits: [{ id: "R", max: "20 kg" }] }),
    null, "compiled vs authored same dim and bound is kept");
  assert.match(
    weakerThan({ ...base, limits: [{ id: "R", max: "20 kg" }] },
               { ...base, limits: [{ id: "R", max: "21 kg" }] }),
    /loosened the limit R/);
  assert.equal(
    weakerThan({ ...base, limits: [{ id: "R", max: 20 }] },
               { ...base, limits: [{ id: "R", max: { si: 19, dim: "mass" } }] }),
    null, "bare number states no dim; numeric comparison as before");
  const ir = shelf();
  ir.requirements = [
    { id: "REQ-MASS", label: "board mass", max: { si: 20, dim: "mass" } },
    { id: "REQ-LEN", label: "board length", min: { si: 0.5, dim: "length" } },
  ];
  const limits = willNotChange(ir).filter((w) => w.kind === "limit");
  assert.equal(limits.find((w) => /mass/.test(w.label)).value, "at most 20 kg");
  assert.equal(limits.find((w) => /length/.test(w.label)).value, "at least 0.5 m");
  assert.ok(!limits.some((w) => /\(SI\)/.test(w.value)), "no (SI) jargon on the sheet");
});

test("the worker steps one run per tick and takes turns between runs", async () => {
  const { db, shelfId } = setup();
  const start = (userId) => startOvernightRun(db, { userId, buildId: saveFor(db, shelfId, userId), input: { goal: "lighter", cap: 1000, variables: shelfVars }, startWorker: false }).run.id;
  const ids = [start("u1"), start("turn-2")];
  const tried = () => ids.map((id) => db.prepare("SELECT tried FROM conkay_overnight_runs WHERE id = ?").get(id).tried);
  const first = await tickOvernightWorker(db);
  assert.equal(first.stepped, 1, "one run at a time, so the site keeps the rest of the core");
  assert.equal(tried().filter((n) => n > 0).length, 1);
  await new Promise((r) => { setTimeout(r, 5); });
  await tickOvernightWorker(db);
  assert.ok(tried().every((n) => n > 0), "the waiting run went next");
});

/** The same design in another person's account. */
function saveFor(db, buildId, userId) {
  const row = db.prepare("SELECT * FROM conkay_builds WHERE id = ?").get(buildId);
  if (row.user_id === userId) return buildId;
  const id = `${buildId}_${userId}`;
  db.prepare("INSERT INTO conkay_builds (id, user_id, brief, answers_json, plan_json, report_json, status) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(id, userId, row.brief, row.answers_json, row.plan_json, row.report_json, row.status);
  return id;
}
