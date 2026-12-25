// The proof run (lib/autonomy-proof-run.js): a step passes only when what it
// made is really in the database, and nothing runs unless an admin asks.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";
import { createRoleGate } from "../lib/role-gate.js";
import * as repairs from "../lib/repair-memory-store.js";

const { runProof, lastProof, mountProofRunRoutes } = await import("../lib/autonomy-proof-run.js").catch(() => {
  const missing = () => assert.fail("no proof run");
  return { runProof: missing, lastProof: missing, mountProofRunRoutes: missing };
});
// Repairs write down their attempts only with the repair fix in place (C4).
const repairsRecord = typeof repairs.recordRepairAttempt === "function";
const EVIDENCE = "ab".repeat(32);
let db, order, srv;
const count = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
const addDtu = (id) => db.prepare("INSERT INTO dtu_store (id, title, tier, scope, created_at, updated_at, data) VALUES (?, 't', 'regular', 'global', 'now', 'now', '{}')").run(id);
function addMedia(id, kind) {
  db.prepare("INSERT INTO media_index (id, owner_id, title, media_type, mime_type, privacy, size_bytes, disk_path, row_json, created_at, updated_at) VALUES (?, 'c', 't', ?, 'x', 'public', 9, '/x', '{}', 'now', 'now')").run(id, kind);
  db.prepare("INSERT INTO creative_artifacts (id, dtu_id, creator_id, type, title, file_path, file_size, file_hash, license_json) VALUES (?, ?, 'c', 'image', 't', '/x', 9, 'h', '{}')").run(`ca_${id}`, id);
  return { status: "done", mediaId: id, artifactId: `ca_${id}`, fileHash: "h" };
}
const good = {
  theory: async () => { order.push("theory"); addDtu("d1"); return { status: "refuted", dtuId: "d1", claimId: "c1", evidenceSha: EVIDENCE, engine: "cantera" }; },
  art: async () => { order.push("art"); return addMedia("img1", "image"); },
  music: async () => { order.push("music"); return { ...addMedia("aud1", "audio"), projectId: "proj1" }; },
  lens: async () => { order.push("lens"); addDtu("d2"); return { status: "done", outputId: "d2", citizenId: "e1", use: "math.solve" }; },
};
const run = (steps = {}, more = {}) => runProof({ db, by: "admin1", steps: { ...good, ...steps }, ...more });
const byStep = (r) => Object.fromEntries(r.steps.map((s) => [s.step, s]));

beforeEach(async () => { process.env.CONCORD_PROOF_RUN = "1"; order = []; db = new Database(":memory:"); await runMigrations(db); });
after(() => { delete process.env.CONCORD_PROOF_RUN; srv?.close(); });

test("a full run makes one of each and one summary with every id", async () => {
  const r = await run(), s = byStep(r);
  assert.deepEqual(order, ["theory", "art", "music"]);
  assert.ok(r.steps.every((x) => x.pass), JSON.stringify(r.steps));
  assert.deepEqual([count("dtu_store"), count("creative_artifacts"), count("autonomy_runs")], [1, 2, 1]);
  assert.deepEqual([s.theory.dtuId, s.theory.evidenceSha256, s.theory.verdict, s.theory.open], ["d1", EVIDENCE, "refuted", "/dtu/d1"]);
  assert.deepEqual([s.art.mediaId, s.art.open, s.music.mediaId, s.music.projectId], ["img1", "/api/media/img1/stream", "aud1", "proj1"]);
  assert.deepEqual(lastProof(db).steps, r.steps);
  assert.equal(r.pass, repairsRecord, "it can only pass as a whole when repairs can be checked");
  assert.deepEqual((await run({ art: good.lens, music: good.lens }, { lens: true })).steps.map((x) => x.step), ["theory", "art", "music", "lens"]);
});

test("a solver that computed nothing is a failed step: no DTU, and the rest still runs", async () => {
  const r = await run({ theory: async () => ({ ok: false, status: "not_computed", claimId: "c1", reason: "engine_unavailable" }) }), s = byStep(r);
  assert.deepEqual([r.pass, s.theory.pass, s.theory.reason, s.art.pass, s.music.pass], [false, false, "engine_unavailable", true, true]);
  assert.equal(count("dtu_store"), 0);
  assert.equal(lastProof(db).pass, false);
});

test("a step that only says it made something fails", async () => {
  const r = await run({
    theory: async () => ({ status: "supported", dtuId: "ghost", evidenceSha: EVIDENCE }),
    art: async () => ({ status: "done", mediaId: "ghost", artifactId: "ca_ghost" }),
    music: async () => addMedia("aud1", "audio"),
  });
  assert.deepEqual(r.steps.map((s) => [s.pass, s.reason]), [[false, "dtu_not_saved"], [false, "file_not_saved"], [false, "project_not_saved"]]);
  const again = await run({ theory: async () => { throw new Error("boom"); }, art: async () => ({ ok: true, skipped: "off" }), music: async () => { const e = new Error("x"); e.code = "ERR_MODULE_NOT_FOUND"; throw e; } });
  assert.deepEqual(again.steps.map((s) => s.reason), ["boom", "skipped_off", "this_part_is_not_installed"]);
});

test("a repair marked as a success without proof fails the run", { skip: !repairsRecord && "needs the repair fix (C4)" }, async () => {
  const claim = async () => { db.prepare("INSERT INTO repair_history (id, issue_type, success, verified, created_at) VALUES ('r1', 'x', 1, 0, ?)").run(new Date().toISOString()); return addMedia("img1", "image"); };
  const r = await run({ art: claim });
  assert.deepEqual([r.pass, r.repairs.unverifiedSuccesses], [false, 1]);
});

test("off by default, admins only, one at a time, and it answers straight away", async () => {
  let release;
  const held = new Promise((r) => { release = r; });
  const app = express().use(express.json(), (req, _res, next) => { const role = req.headers["x-role"]; if (role) req.user = { id: "u1", role }; next(); });
  mountProofRunRoutes(app, { requireRole: createRoleGate(() => "hybrid").requireRole, getDb: () => db, steps: { ...good, theory: async () => { await held; return good.theory(); } } });
  srv = await new Promise((r) => { const s = http.createServer(app).listen(0, "127.0.0.1", () => r(s)); });
  const call = async (method, role) => {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/admin/autonomy-proof-run`, { method, headers: role ? { "x-role": role } : {} });
    return { status: res.status, body: await res.json() };
  };
  delete process.env.CONCORD_PROOF_RUN;
  assert.equal((await call("POST", "admin")).status, 409);
  assert.equal((await run()).reason, "proof_run_is_off");
  process.env.CONCORD_PROOF_RUN = "1";
  assert.deepEqual([(await call("POST")).status, (await call("POST", "member")).status, (await call("GET", "member")).status], [401, 403, 403]);
  assert.deepEqual([order.length, count("autonomy_runs")], [0, 0]);

  assert.equal((await call("POST", "admin")).status, 202);
  assert.equal((await call("POST", "admin")).status, 409);
  assert.equal((await call("GET", "admin")).body.running.by, "u1");
  release();
  let state;
  for (let i = 0; i < 100 && !(state = (await call("GET", "admin")).body).last; i++) await new Promise((r) => { setTimeout(r, 20); });
  assert.equal(state.last.steps.length, 3);
  assert.equal(state.running, null);
});
