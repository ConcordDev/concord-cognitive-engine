// Final pass pins: durable STATE stores (validated hydrate, tamper
// refusal), inhabit spawn insert/emit/idempotent/update, standards
// domain-rule clauses, OCC sweep/boolean kernel ops.
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import {
  ensureConkayState, serializeConkayState, hydrateConkayState,
  putAssignment, getAssignment, putBranch, putSubmission, putCertificate,
  putBomPlan, getBomPlan, putTwinDesign, getTwinDesign, putToolRecord,
  listToolRecords, putArtifact, getArtifact, putGlb, getGlb,
} from "../lib/conkay/durable/state-store.js";
import { serializeLensState, hydrateLensState } from "../lib/lens-state-persistence.js";
import { createAssignment, createStudentBranch, makeSubmission, autograde, issueCertificate } from "../lib/conkay/education/labs.js";
import { bomRevisionReceipt } from "../lib/conkay/bom/index.js";
import { createToolRegistry } from "../lib/conkay/phase3/toolauthoring.js";
import { createArtifact, spawnArtifact } from "../lib/conkay/inhabit/index.js";
import { evaluatePack, codedClauseCounts } from "../lib/conkay/standards/index.js";
import { computeGeometry } from "../lib/conkay/phase3/occ-geometry.js";

function labFixture() {
  const a = createAssignment({ id: "lab-final", title: "Bracket lab", brief: "size it",
    instructorId: "prof", lockedInputs: { loadN: 2000 },
    requiredChecks: [{ id: "bend" }], criteria: { minMargin: 0.1, maxMassKg: 5 } }).assignment;
  const branch = createStudentBranch(a, { studentId: "s1", branchDesignId: "d1" }).branch;
  const submission = makeSubmission(a, branch, { revision: 1,
    receipt: { signature: { digest: "a".repeat(64) } },
    checks: [{ id: "bend", verdict: "PASS", margin: 0.5 }],
    massKg: 1.2, lockedInputsUsed: { loadN: 2000 } }).submission;
  const grade = autograde(a, submission).grade;
  const certificate = issueCertificate(a, submission, grade).certificate;
  return { a, branch, submission, certificate };
}
function toolRecord() {
  const reg = createToolRegistry({ persistence: "state-snapshot" });
  reg.declare({ id: "custom.final", title: "Final", author: "alice", reference: "fixture",
    inputs: [{ name: "area", dim: "area", unit: "mm2", required: true }],
    outputs: [{ name: "doubled", dim: "area", unit: "mm2" }],
    expressions: { doubled: "area * 2" } });
  reg.submitForReview("custom.final", { by: "alice" });
  reg.approve("custom.final", { approver: "bob" });
  return reg.serialize()[0];
}
const hutArtifact = (revision = 1, heightM = 2.6) => createArtifact({
  designId: "dsg_hut", revision, name: "Timber hut",
  envelopeM: { widthM: 4, depthM: 3, heightM }, envelopeSource: "stated test envelope",
  massKg: 900, verdict: { status: "PASS" }, material: "wood",
  openings: [{ kind: "door", widthM: 0.9, heightM: 2.1 }],
}).artifact;
const glbBytes = () => Buffer.concat([Buffer.from("glTF"), Buffer.alloc(64, 7)]);

function filledState() {
  const STATE = {};
  const store = ensureConkayState(STATE);
  const { a, branch, submission, certificate } = labFixture();
  assert.equal(putAssignment(store, a).ok, true);
  assert.equal(putBranch(store, branch).ok, true);
  assert.equal(putSubmission(store, submission).ok, true);
  assert.equal(putCertificate(store, certificate).ok, true);
  const lines = [{ mpn: "MPN-1", sku: "BRK-1", name: "Bracket", quantity: 2, spec: { uom: "ea" } }];
  const plan = { id: "bom-1", ownerId: "alice", designId: "d1", revision: 1, lines,
    receipt: bomRevisionReceipt(lines, { designId: "d1", revision: 1 }) };
  assert.equal(putBomPlan(store, plan).ok, true);
  assert.equal(putTwinDesign(store, "d1", [
    { sensorId: "temp", unit: "degC", value: 20, ts: 1000, quality: "good" },
    { sensorId: "temp", unit: "degC", value: 21, ts: 2000, quality: "good" },
  ], { ownerId: "alice" }).ok, true);
  assert.equal(putToolRecord(store, toolRecord()).ok, true);
  assert.equal(putArtifact(store, { ...hutArtifact(), ownerId: "alice" }).ok, true);
  const glb = putGlb(store, glbBytes());
  assert.equal(glb.ok, true, JSON.stringify(glb));
  return { STATE, store, a, certificate, glb: glb.glb };
}

test("durable round-trip: serializeLensState -> hydrate -> validated store intact", () => {
  const { STATE, a, glb } = filledState();
  const snapshot = JSON.parse(JSON.stringify(serializeLensState(STATE)));
  assert.ok(snapshot.conkayLens, "conkayLens is on the snapshot allowlist");
  const STATE2 = {};
  hydrateLensState(STATE2, snapshot);
  const store2 = ensureConkayState(STATE2);
  assert.deepEqual(store2._hydrateReport.refused, []);
  assert.equal(getAssignment(store2, a.id).assignmentHash, a.assignmentHash);
  assert.equal(getBomPlan(store2, "bom-1").ownerId, "alice");
  assert.equal(getTwinDesign(store2, "d1").points.length, 2);
  assert.equal(listToolRecords(store2)[0].versions[0].state, "approved");
  assert.equal(getArtifact(store2, hutArtifact().artifactId).revision, 1);
  const got = getGlb(store2, glb.sha256);
  assert.equal(got.ok, true);
  assert.equal(got.bytes.subarray(0, 4).toString(), "glTF");
  // serializeConkayState/hydrateConkayState compose the same way.
  const STATE3 = {};
  const { report } = hydrateConkayState(STATE3,
    JSON.parse(JSON.stringify(serializeConkayState(store2))));
  assert.deepEqual(report.refused, []);
});

test("tamper refusal per kind: forged records quarantined by name, rest survive", () => {
  const { STATE } = filledState();
  const snapshot = JSON.parse(JSON.stringify(serializeLensState(STATE)));
  const lens = snapshot.conkayLens;
  const entries = (section) => lens[section.split(".")[0]][section.split(".")[1]].entries;
  entries("labs.assignments")[0][1].lockedInputs.loadN = 9999; // assignment hash breaks
  entries("labs.certificates")[0][1].score = 42; // cert digest breaks
  entries("bom.plans")[0][1].lines[0].quantity = 99; // receipt digest breaks
  const tool = entries("tools.records")[0][1];
  tool.versions[0].history.at(-1).by = "alice"; // self-approval forged
  entries("twin.designs")[0][1].points[1].unit = "degF"; // unit change mid-series
  entries("inhabit.artifacts")[0][1].manifest.engineeringVerdictStatus = "FAIL"; // verdict flip
  const glbEntry = entries("inhabit.glb")[0][1];
  const bytes = Buffer.from(glbEntry.base64, "base64"); bytes[10] ^= 0xff;
  glbEntry.base64 = bytes.toString("base64"); // byte flip breaks content hash
  lens._validated = true; // crafted flag must not skip validation
  const STATE2 = {};
  hydrateLensState(STATE2, snapshot);
  const store2 = ensureConkayState(STATE2);
  const refusedSections = store2._hydrateReport.refused.map((r) => r.section).sort();
  assert.deepEqual(refusedSections, [
    "bom.plans", "inhabit.artifacts", "inhabit.glb", "labs.assignments",
    "labs.branches", "labs.certificates", "labs.submissions",
    "tools.records", "twin.designs",
  ], JSON.stringify(store2._hydrateReport.refused));
  // Branch/submission refused because their assignment was quarantined.
  assert.equal(store2.labs.assignments.size, 0);
  assert.equal(getGlb(store2, glbEntry.sha256), null);
});

test("write path validates too: tampered record refused at put", () => {
  const store = ensureConkayState({});
  const { a } = labFixture();
  const bad = { ...a, title: "forged" };
  const r = putAssignment(store, bad);
  assert.equal(r.ok, false);
  assert.equal(r.error, "record_refused");
});

function worldDb() {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE dtus (id TEXT PRIMARY KEY, owner_user_id TEXT, title TEXT,
    body_json TEXT, tags_json TEXT, visibility TEXT, tier TEXT, created_at TEXT, updated_at TEXT);
    CREATE TABLE world_buildings (id TEXT PRIMARY KEY, world_id TEXT, building_type TEXT,
    archetype TEXT, feature TEXT, name TEXT, x REAL, y REAL, z REAL, rotation REAL,
    rotation_y REAL, width REAL, height REAL, depth REAL, blueprint_dtu_id TEXT,
    spawned_by_user_id TEXT, owner_type TEXT, owner_id TEXT, state TEXT, is_seed INTEGER,
    updated_at TEXT);`);
  return db;
}

test("spawn: insert + emit, idempotent re-spawn, revision update in place, overlap refused clean", () => {
  const db = worldDb();
  const emitted = [];
  const emit = (room, event, payload) => emitted.push({ room, event, payload });
  const r = spawnArtifact(db, { artifact: hutArtifact(1), ownerId: "alice",
    worldId: "w1", position: { x: 0, y: 0, z: 0 }, emit });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.emitted, true);
  assert.equal(emitted[0].room, "world:w1");
  assert.equal(emitted[0].event, "world:building-spawned");
  assert.equal(emitted[0].payload.conkay.verdictStatus ?? emitted[0].payload.conkay.engineeringVerdictStatus, "PASS");
  const meta = JSON.parse(db.prepare("SELECT body_json FROM dtus").get().body_json).meta;
  assert.equal(meta.kind, "conkay-design");
  assert.deepEqual(meta.license.scopes, ["private"], "no marketplace scope granted by spawn");
  const again = spawnArtifact(db, { artifact: hutArtifact(1), ownerId: "alice",
    worldId: "w1", position: { x: 0, y: 0, z: 0 }, emit });
  assert.equal(again.idempotent, true);
  assert.equal(again.buildingId, r.buildingId);
  const updated = spawnArtifact(db, { artifact: hutArtifact(2, 3.1), ownerId: "alice",
    worldId: "w1", position: { x: 0, y: 0, z: 0 }, emit });
  assert.equal(updated.updated, true);
  assert.equal(updated.buildingId, r.buildingId);
  assert.equal(db.prepare("SELECT height FROM world_buildings").get().height, 3.1);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM world_buildings").get().c, 1);
  const other = createArtifact({ designId: "dsg_other", revision: 1, name: "Other",
    envelopeM: { widthM: 4, depthM: 3, heightM: 2.6 }, massKg: 100,
    verdict: { status: "PASS" } }).artifact;
  const overlap = spawnArtifact(db, { artifact: other, ownerId: "alice",
    worldId: "w1", position: { x: 1, y: 0, z: 0 }, emit });
  assert.equal(overlap.ok, false);
  assert.equal(overlap.error, "overlap");
  assert.equal(db.prepare("SELECT COUNT(*) c FROM world_buildings").get().c, 1, "refused spawn leaves zero rows");
  assert.equal(db.prepare("SELECT COUNT(*) c FROM dtus").get().c, 1);
});

test("spawn refusals: unverified, tampered manifest, missing position/world, anon", () => {
  const db = worldDb();
  const art = hutArtifact(1);
  assert.equal(spawnArtifact(db, { artifact: { ...art, manifest: null }, ownerId: "alice",
    worldId: "w1", position: { x: 0, y: 0, z: 0 } }).error, "design_unverified");
  const tampered = { ...art, manifest: { ...art.manifest, engineeringVerdictStatus: "FAIL" } };
  assert.equal(spawnArtifact(db, { artifact: tampered, ownerId: "alice",
    worldId: "w1", position: { x: 0, y: 0, z: 0 } }).error, "manifest_tampered");
  assert.equal(spawnArtifact(db, { artifact: art, ownerId: "alice", worldId: "w1" }).error, "position_required");
  assert.equal(spawnArtifact(db, { artifact: art, ownerId: "alice",
    position: { x: 0, y: 0, z: 0 } }).error, "world_id_required");
  assert.equal(spawnArtifact(db, { artifact: art, ownerId: "anon",
    worldId: "w1", position: { x: 0, y: 0, z: 0 } }).error, "auth_required");
});

test("standards domain-rules: coded 16, PASS/FAIL from electrical tables, defaults never PASS, citation never PASS", () => {
  assert.deepEqual(codedClauseCounts(),
    { threshold: 8, "domain-rule": 3, "solver-step": 5, "citation-only": 49, packs: 8, coded: 16 });
  const values = { gfciProtected: true, loadAmps: 24, continuous: true, conductorAwg: "10",
    largestAwg: "12", currentCarrying: 4, boxVolumeCubicInches: 30,
    conductors: [{ awg: "12", count: 3 }], conduitSize: "3/4" };
  const pass = evaluatePack("nfpa70-2023-us", { values });
  assert.equal(pass.verdict, "PASS_WITH_CITATION_ONLY", JSON.stringify(pass.clauses));
  assert.equal(pass.clauses.find((c) => c.section === "250.66").status, "CITATION_ONLY");
  const fail = evaluatePack("nfpa70-2023-us", { values: { ...values, conductorAwg: "12" } });
  assert.equal(fail.clauses.find((c) => c.section === "310.16").status, "FAIL",
    "24 A continuous = 30 A design; 12 AWG 75C ampacity 25 A fails");
  const missing = evaluatePack("nfpa70-2023-us", { values: { loadAmps: 24 } });
  for (const c of missing.clauses.filter((x) => x.kind === "domain-rule")) {
    assert.equal(c.status, "NOT_CHECKED", `${c.id}: unstated continuous/conductor must not default to PASS`);
  }
});

test("OCC geometry: absent and fake python are NOT_COMPUTED, invalid refused", async () => {
  const req = { op: "boolean", kind: "cut",
    a: { shape: "box", dx: 20, dy: 10, dz: 5 },
    b: { shape: "cylinder", radius: 3, height: 10, at: [10, 5, -2] } };
  const absent = await computeGeometry(req, { env: {}, exists: () => false });
  assert.equal(absent.status, "NOT_COMPUTED");
  assert.match(absent.reason, /engine_unavailable:occ/);
  const fake = await computeGeometry(req, { python: "/bin/echo" });
  assert.equal(fake.status, "NOT_COMPUTED");
  assert.match(fake.reason, /engine_unverified:occ/);
  const invalid = await computeGeometry({ op: "boolean", kind: "cut",
    a: { shape: "box", dx: -1, dy: 10, dz: 5 }, b: req.b }, { env: {}, exists: () => false });
  assert.equal(invalid.ok, false);
});

test("OCC geometry: real kernel boolean + sweep analytic when provisioned", async (t) => {
  const sweep = await computeGeometry(
    { op: "sweep", profile: [[0, 0], [10, 0], [10, 5], [0, 5]], vector: [2, 0, 30] });
  if (sweep.status === "NOT_COMPUTED") {
    t.skip(`OCC not provisioned on this host: ${sweep.reason}`);
    return;
  }
  assert.equal(sweep.status, "PASS", JSON.stringify(sweep));
  assert.ok(Math.abs(sweep.volumeMm3 - 1500) < 1e-6, `sweep volume ${sweep.volumeMm3} != 1500`);
  assert.equal(sweep.converged, true);
  const cut = await computeGeometry({ op: "boolean", kind: "cut",
    a: { shape: "box", dx: 20, dy: 10, dz: 5 },
    b: { shape: "cylinder", radius: 3, height: 10, at: [10, 5, -2] } });
  assert.equal(cut.status, "PASS", JSON.stringify(cut));
  const expected = 1000 - Math.PI * 9 * 5;
  assert.ok(Math.abs(cut.volumeMm3 - expected) < 0.01,
    `cut volume ${cut.volumeMm3} != analytic ${expected}`);
  const union = await computeGeometry({ op: "boolean", kind: "union",
    a: { shape: "box", dx: 10, dy: 10, dz: 10 },
    b: { shape: "box", dx: 10, dy: 10, dz: 10, at: [5, 0, 0] } });
  assert.equal(union.status, "PASS");
  assert.ok(Math.abs(union.volumeMm3 - 1500) < 1e-6);
});

test("routes: GLB served hash-verified (tamper 422), build turn recorded in ledger", async () => {
  const express = (await import("express")).default;
  const http = await import("node:http");
  const { default: createRouter } = await import("../routes/conkay-design.js");
  const { up: up518 } = await import("../migrations/518_conkay_builds.js");
  const { up: up541 } = await import("../migrations/541_conkay_nextgen_blockers.js");
  const db = new Database(":memory:"); up518(db); up541(db);
  const STATE = {};
  const store = ensureConkayState(STATE);
  const put = putGlb(store, glbBytes());
  const app = express();
  app.use(express.json());
  app.use("/api/conkay", createRouter({
    requireAuth: (req, _res, next) => { req.user = { id: "alice" }; next(); },
    db, state: STATE,
  }));
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  try {
    const glbRes = await fetch(`http://127.0.0.1:${port}/api/conkay/inhabit/glb/${put.glb.sha256}`);
    assert.equal(glbRes.status, 200);
    assert.equal(glbRes.headers.get("content-type"), "model/gltf-binary");
    const served = Buffer.from(await glbRes.arrayBuffer());
    assert.equal(served.subarray(0, 4).toString(), "glTF");
    // Tamper the stored bytes: serve must refuse, never send.
    const entry = store.inhabit.glb.get(put.glb.sha256);
    const bad = Buffer.from(entry.base64, "base64"); bad[10] ^= 0xff;
    entry.base64 = bad.toString("base64");
    const tamperRes = await fetch(`http://127.0.0.1:${port}/api/conkay/inhabit/glb/${put.glb.sha256}`);
    assert.equal(tamperRes.status, 422);
    const buildRes = await fetch(`http://127.0.0.1:${port}/api/conkay/build`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ brief: "ASTM A36 plate 8x4x0.25 in with 4 holes of 0.375 in diameter" }),
    });
    const build = await buildRes.json();
    assert.equal(build.ok, true, JSON.stringify(build).slice(0, 400));
    assert.equal(build.route.kind, "deterministic");
    assert.equal(build.turn.recorded, true, JSON.stringify(build.turn));
    const row = db.prepare("SELECT * FROM conkay_turn_ledger WHERE id = ?").get(build.turn.turnId);
    assert.ok(row);
    assert.equal(JSON.stringify(row).includes("ASTM A36 plate"), false, "prompt not stored");
    const dragRes = await fetch(`http://127.0.0.1:${port}/api/conkay/build/${build.id}/drag`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ parameterId: "PLATE:geometry.length", delta: "2.65 mm",
        snap: "0.5 mm", min: "3 mm", max: "16 mm" }),
    });
    const drag = await dragRes.json();
    assert.equal(drag.ok, true, JSON.stringify(drag).slice(0, 400));
    assert.equal(drag.drag.to, "9 mm");
    assert.equal(drag.turn.recorded, true);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
