// ConKay next-gen store (migration 541): chains + versions, sharing ACL,
// branch fork/merge by edit-log replay, comment pins, sign-off digests,
// twin telemetry. In-memory better-sqlite3, migrations 470 + 541 up().
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up470 } from "../migrations/470_conkay_designs.js";
import { up as up541 } from "../migrations/541_conkay_nextgen_blockers.js";
import {
  saveChain, loadChain, updateChain, listChains, chainVersions,
  shareResource, unshareResource, listShares, roleFor, canRead, canEdit,
  designAccess, canReadDesign, canEditDesign, currentRevision,
  forkDesign, mergeBranch, listBranches,
  addCommentPin, listCommentPins, resolveCommentPin,
  addSignoff, listSignoffs, verifySignoff, designDigest,
  ingestTelemetry, queryTelemetry, latestTelemetry, telemetryDrift,
} from "../lib/conkay/nextgen/store.js";

function freshDb() {
  const db = new Database(":memory:");
  up470(db);
  up541(db);
  return db;
}
const TS = "2026-12-20T00:00:00.000Z";
function makeDesign(db, { id = "dsg_1", owner = "alice", name = "Bracket", edits = [] } = {}) {
  db.prepare("INSERT INTO conkay_designs (id, owner_id, name, ir_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(id, owner, name, JSON.stringify({ design: { id, name }, nodes: [{ id: "plate", kind: "Plate" }], edges: [] }), TS, TS);
  edits.forEach((ops, i) => addEdit(db, id, i + 1, ops));
  return id;
}
function addEdit(db, designId, revision, ops, source = "test", text = `edit ${revision}`) {
  db.prepare("INSERT INTO conkay_design_edits (design_id, revision, source, text, ops_json, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(designId, revision, source, text, JSON.stringify(ops), TS);
}
const plateChain = (thickness = "10 mm") => [
  { id: "plate", check: "geometry.plate-mass", material: "steel-a36",
    inputs: { length: "200 mm", width: "100 mm", thickness, holes: 4, holeDiameter: "10 mm" } },
  { id: "cost", check: "cost.material", material: "steel-a36", inputs: { mass: { from: "plate.mass" } } },
];

// ------------------------------------------------------------- chains ---

test("chain save/load/update: version increments, version rows record authors", () => {
  const db = freshDb();
  const saved = saveChain(db, { ownerId: "alice", name: "bracket checks", steps: plateChain() });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.equal(saved.chain.version, 1);
  assert.equal(saved.chain.role, "owner");
  const id = saved.chain.chainId;

  const loaded = loadChain(db, { chainId: id, userId: "alice" });
  assert.equal(loaded.ok, true);
  assert.deepEqual(loaded.chain.steps, plateChain());

  const updated = updateChain(db, { chainId: id, userId: "alice", steps: plateChain("12 mm"), name: "bracket v2" });
  assert.equal(updated.ok, true, JSON.stringify(updated));
  assert.equal(updated.chain.version, 2);
  assert.equal(updated.chain.name, "bracket v2");

  const versions = chainVersions(db, { chainId: id, userId: "alice" });
  assert.deepEqual(versions.versions.map((v) => [v.version, v.authorId]), [[1, "alice"], [2, "alice"]]);
  assert.deepEqual(versions.versions[0].steps, plateChain());
});

test("chain save refuses invalid steps; missing inputs save as draft with questions", () => {
  const db = freshDb();
  const bad = saveChain(db, { ownerId: "alice", name: "bad", steps: [
    { id: "b", check: "structural.plate-bending", material: "steel-a36",
      inputs: { load: 5000, span: "100 mm", width: "100 mm", thickness: "6 mm" } },
  ] });
  assert.equal(bad.ok, false);
  assert.equal(bad.error, "invalid");
  assert.match(bad.message, /bare number/);
  assert.equal(listChains(db, { userId: "alice" }).chains.length, 0);

  const draft = saveChain(db, { ownerId: "alice", name: "draft", steps: [
    { id: "b", check: "structural.plate-bending", material: "steel-a36", inputs: { load: "5 kN" } },
  ] });
  assert.equal(draft.ok, true, JSON.stringify(draft));
  assert.ok(draft.questions.length >= 3);
});

test("chain attached to a design requires read access to that design", () => {
  const db = freshDb();
  makeDesign(db, { owner: "alice" });
  assert.equal(saveChain(db, { ownerId: "alice", name: "c", steps: plateChain(), designId: "dsg_1" }).ok, true);
  const stranger = saveChain(db, { ownerId: "mallory", name: "c", steps: plateChain(), designId: "dsg_1" });
  assert.equal(stranger.error, "not_found");
});

// ---------------------------------------------------------------- ACL ---

test("ACL matrix: viewer reads, editor updates, stranger gets not_found", () => {
  const db = freshDb();
  const { chain } = saveChain(db, { ownerId: "alice", name: "shared", steps: plateChain() });
  const id = chain.chainId;

  assert.equal(roleFor(db, "chain", id, "alice", "alice"), "owner");
  assert.equal(loadChain(db, { chainId: id, userId: "mallory" }).error, "not_found");
  assert.equal(loadChain(db, { chainId: "chn_nope", userId: "mallory" }).error, "not_found",
    "stranger cannot distinguish missing from someone else's");

  assert.equal(shareResource(db, { resourceType: "chain", resourceId: id, grantedBy: "alice", userId: "vera", role: "viewer" }).ok, true);
  assert.equal(shareResource(db, { resourceType: "chain", resourceId: id, grantedBy: "alice", userId: "ed", role: "editor" }).ok, true);
  assert.equal(roleFor(db, "chain", id, "vera", "alice"), "viewer");
  assert.ok(canRead("viewer") && !canEdit("viewer") && canEdit("editor") && canEdit("owner"));

  assert.equal(loadChain(db, { chainId: id, userId: "vera" }).chain.role, "viewer");
  const viewerUpdate = updateChain(db, { chainId: id, userId: "vera", steps: plateChain("12 mm") });
  assert.equal(viewerUpdate.error, "forbidden");
  const editorUpdate = updateChain(db, { chainId: id, userId: "ed", steps: plateChain("12 mm") });
  assert.equal(editorUpdate.ok, true);
  assert.equal(editorUpdate.chain.version, 2);
  assert.equal(chainVersions(db, { chainId: id, userId: "vera" }).versions[1].authorId, "ed");

  // listChains shows owned + shared with roles, nothing for strangers.
  assert.deepEqual(listChains(db, { userId: "vera" }).chains.map((c) => c.role), ["viewer"]);
  assert.equal(listChains(db, { userId: "mallory" }).chains.length, 0);

  // Only the owner shares; owner role cannot be granted; unshare revokes.
  assert.equal(shareResource(db, { resourceType: "chain", resourceId: id, grantedBy: "ed", userId: "x", role: "viewer" }).error, "forbidden");
  assert.equal(shareResource(db, { resourceType: "chain", resourceId: id, grantedBy: "alice", userId: "x", role: "owner" }).error, "invalid");
  assert.equal(listShares(db, { resourceType: "chain", resourceId: id, userId: "vera" }).error, "forbidden");
  assert.deepEqual(listShares(db, { resourceType: "chain", resourceId: id, userId: "ed" }).shares.map((s) => s.userId).sort(), ["ed", "vera"]);
  assert.equal(unshareResource(db, { resourceType: "chain", resourceId: id, grantedBy: "alice", userId: "vera" }).removed, true);
  assert.equal(loadChain(db, { chainId: id, userId: "vera" }).error, "not_found");
});

test("design ACL helpers share the same table with resource_type=design", () => {
  const db = freshDb();
  makeDesign(db, { owner: "alice" });
  assert.equal(canReadDesign(db, "dsg_1", "mallory"), false);
  assert.equal(designAccess(db, "dsg_1", "mallory").error, "not_found");
  shareResource(db, { resourceType: "design", resourceId: "dsg_1", grantedBy: "alice", userId: "vera", role: "viewer" });
  shareResource(db, { resourceType: "design", resourceId: "dsg_1", grantedBy: "alice", userId: "ed", role: "editor" });
  assert.equal(canReadDesign(db, "dsg_1", "vera"), true);
  assert.equal(canEditDesign(db, "dsg_1", "vera"), false);
  assert.equal(canEditDesign(db, "dsg_1", "ed"), true);
  assert.equal(designAccess(db, "dsg_1", "ed").role, "editor");
});

// ----------------------------------------------------------- branches ---

test("fork copies IR + edits up to base; merge replays branch edits onto source", () => {
  const db = freshDb();
  makeDesign(db, { owner: "alice", edits: [[{ op: "set", path: "thickness", value: "10 mm" }],
                                           [{ op: "set", path: "holes", value: 4 }]] });
  shareResource(db, { resourceType: "design", resourceId: "dsg_1", grantedBy: "alice", userId: "ed", role: "editor" });

  const fork = forkDesign(db, { sourceId: "dsg_1", userId: "ed", name: "thicker", baseRevision: 1 });
  assert.equal(fork.ok, true, JSON.stringify(fork));
  const branchId = fork.designId;
  assert.equal(fork.branch.baseRevision, 1);
  assert.equal(currentRevision(db, branchId), 1, "only edits up to base copied");
  assert.equal(designAccess(db, branchId, "ed").role, "owner");
  assert.equal(designAccess(db, branchId, "alice").error, "not_found", "shares do not copy to the branch");

  // Branch work: two more edits on the branch.
  addEdit(db, branchId, 2, [{ op: "set", path: "thickness", value: "12 mm" }], "test", "thicken");
  addEdit(db, branchId, 3, [{ op: "set", path: "material", value: "steel-a572" }], "test", "upgrade");

  const merged = mergeBranch(db, { branchId, userId: "ed" });
  assert.equal(merged.ok, true, JSON.stringify(merged));
  assert.equal(merged.appliedEdits, 2);
  assert.equal(merged.mergedRevision, 4, "source head was 2, two edits appended");
  const sourceEdits = db.prepare("SELECT revision, source, ops_json FROM conkay_design_edits WHERE design_id = 'dsg_1' ORDER BY revision").all();
  assert.deepEqual(sourceEdits.map((e) => e.revision), [1, 2, 3, 4]);
  assert.equal(sourceEdits[2].source, "branch-merge");
  assert.deepEqual(JSON.parse(sourceEdits[2].ops_json), [{ op: "set", path: "thickness", value: "12 mm" }]);
  assert.deepEqual(JSON.parse(sourceEdits[3].ops_json), [{ op: "set", path: "material", value: "steel-a572" }]);

  assert.equal(mergeBranch(db, { branchId, userId: "ed" }).error, "already_merged");
  const branches = listBranches(db, { sourceDesignId: "dsg_1", userId: "alice" });
  assert.equal(branches.branches.length, 1);
  assert.equal(branches.branches[0].mergedRevision, 4);
  assert.equal(listBranches(db, { userId: "ed" }).branches.length, 1);
});

test("merge refuses viewer/stranger; fork refuses stranger and bad base", () => {
  const db = freshDb();
  makeDesign(db, { owner: "alice", edits: [[{ op: "a" }]] });
  shareResource(db, { resourceType: "design", resourceId: "dsg_1", grantedBy: "alice", userId: "vera", role: "viewer" });
  assert.equal(forkDesign(db, { sourceId: "dsg_1", userId: "mallory" }).error, "not_found");
  assert.equal(forkDesign(db, { sourceId: "dsg_1", userId: "alice", baseRevision: 5 }).error, "invalid");

  const fork = forkDesign(db, { sourceId: "dsg_1", userId: "vera" }); // viewer may fork own copy
  assert.equal(fork.ok, true);
  addEdit(db, fork.designId, 2, [{ op: "b" }]);
  assert.equal(mergeBranch(db, { branchId: fork.designId, userId: "vera" }).error, "forbidden",
    "viewer of source cannot merge into it");
  assert.equal(mergeBranch(db, { branchId: fork.designId, userId: "mallory" }).error, "not_found");
  // Source owner may merge a branch they cannot read.
  const merged = mergeBranch(db, { branchId: fork.designId, userId: "alice" });
  assert.equal(merged.ok, true, JSON.stringify(merged));
  assert.equal(merged.appliedEdits, 1);
});

// --------------------------------------------------- pins + sign-offs ---

test("comment pins: viewer comments, author/editor resolves, stranger blind", () => {
  const db = freshDb();
  makeDesign(db, { owner: "alice", edits: [[{ op: "a" }]] });
  shareResource(db, { resourceType: "design", resourceId: "dsg_1", grantedBy: "alice", userId: "vera", role: "viewer" });
  shareResource(db, { resourceType: "design", resourceId: "dsg_1", grantedBy: "alice", userId: "ed", role: "editor" });

  const pin = addCommentPin(db, { designId: "dsg_1", userId: "vera", body: "check hole edge distance", nodeId: "plate" });
  assert.equal(pin.ok, true, JSON.stringify(pin));
  assert.equal(pin.pin.revision, 1);
  assert.equal(pin.pin.nodeId, "plate");
  assert.equal(addCommentPin(db, { designId: "dsg_1", userId: "mallory", body: "hi" }).error, "not_found");
  assert.equal(addCommentPin(db, { designId: "dsg_1", userId: "alice", body: "future", revision: 9 }).error, "invalid");

  assert.equal(listCommentPins(db, { designId: "dsg_1", userId: "alice" }).pins.length, 1);
  assert.equal(resolveCommentPin(db, { pinId: pin.pin.pinId, userId: "mallory" }).error, "not_found");
  const resolved = resolveCommentPin(db, { pinId: pin.pin.pinId, userId: "ed" });
  assert.equal(resolved.ok, true);
  assert.equal(resolved.pin.resolvedBy, "ed");
  assert.equal(resolveCommentPin(db, { pinId: pin.pin.pinId, userId: "vera" }).alreadyResolved, true);
  assert.equal(listCommentPins(db, { designId: "dsg_1", userId: "alice", includeResolved: false }).pins.length, 0);
});

test("sign-off digest binds revision; an edit after sign-off makes it stale", () => {
  const db = freshDb();
  makeDesign(db, { owner: "alice", edits: [[{ op: "a" }]] });
  shareResource(db, { resourceType: "design", resourceId: "dsg_1", grantedBy: "alice", userId: "vera", role: "viewer" });

  const signed = addSignoff(db, { designId: "dsg_1", userId: "vera", note: "reviewed" });
  assert.equal(signed.ok, true, JSON.stringify(signed));
  assert.equal(signed.signoff.revision, 1);
  assert.equal(signed.signoff.status, "valid");
  assert.equal(signed.signoff.digest, designDigest(db, "dsg_1", 1));
  assert.match(signed.signoff.digest, /^[0-9a-f]{64}$/);

  const again = addSignoff(db, { designId: "dsg_1", userId: "vera" });
  assert.equal(again.alreadySigned, true);
  assert.equal(again.signoff.signoffId, signed.signoff.signoffId);
  assert.equal(addSignoff(db, { designId: "dsg_1", userId: "mallory" }).error, "not_found");

  addEdit(db, "dsg_1", 2, [{ op: "b" }]);
  const listed = listSignoffs(db, { designId: "dsg_1", userId: "alice" });
  assert.equal(listed.headRevision, 2);
  assert.equal(listed.signoffs[0].status, "stale");
  const verified = verifySignoff(db, { signoffId: signed.signoff.signoffId, userId: "vera" });
  assert.equal(verified.valid, false);

  const resigned = addSignoff(db, { designId: "dsg_1", userId: "vera" });
  assert.equal(resigned.signoff.revision, 2);
  assert.equal(resigned.signoff.status, "valid");
  assert.notEqual(resigned.signoff.digest, signed.signoff.digest);
});

// ----------------------------------------------------------- telemetry ---

test("telemetry ingest validation: unit, finite value, ts, quality, batch atomicity", () => {
  const db = freshDb();
  makeDesign(db, { owner: "alice" });
  const good = { sensorId: "temp-1", ts: 1_700_000_000_000, value: 21.5, unit: "degC" };
  assert.equal(ingestTelemetry(db, { designId: "dsg_1", userId: "alice", points: [good] }).ingested, 1);

  for (const [label, point] of [
    ["missing unit", { sensorId: "temp-1", ts: 1_700_000_060_000, value: 22 }],
    ["NaN value", { sensorId: "temp-1", ts: 1_700_000_060_000, value: NaN, unit: "degC" }],
    ["string value", { sensorId: "temp-1", ts: 1_700_000_060_000, value: "22", unit: "degC" }],
    ["bad ts", { sensorId: "temp-1", ts: "whenever", value: 22, unit: "degC" }],
    ["bad quality", { sensorId: "temp-1", ts: 1_700_000_060_000, value: 22, unit: "degC", quality: "fine" }],
    ["unit switch", { sensorId: "temp-1", ts: 1_700_000_060_000, value: 72, unit: "degF" }],
  ]) {
    const r = ingestTelemetry(db, { designId: "dsg_1", userId: "alice", points: [point] });
    assert.equal(r.ok, false, label);
    assert.equal(r.error, "invalid", label);
  }
  // All-or-nothing: one bad point refuses the batch, nothing lands.
  const batch = ingestTelemetry(db, { designId: "dsg_1", userId: "alice", points: [
    { sensorId: "temp-1", ts: 1_700_000_120_000, value: 23, unit: "degC" },
    { sensorId: "temp-1", ts: 1_700_000_180_000, value: Infinity, unit: "degC" },
  ] });
  assert.equal(batch.ok, false);
  assert.equal(queryTelemetry(db, { designId: "dsg_1", userId: "alice" }).points.length, 1);

  // ACL: viewer cannot ingest, stranger cannot read; ISO ts accepted.
  shareResource(db, { resourceType: "design", resourceId: "dsg_1", grantedBy: "alice", userId: "vera", role: "viewer" });
  assert.equal(ingestTelemetry(db, { designId: "dsg_1", userId: "vera", points: [good] }).error, "forbidden");
  assert.equal(queryTelemetry(db, { designId: "dsg_1", userId: "mallory" }).error, "not_found");
  assert.equal(ingestTelemetry(db, { designId: "dsg_1", points: [
    { sensorId: "temp-1", ts: "2023-11-14T22:15:20.000Z", value: 22, unit: "degC" },
  ] }).ok, true, "no userId = trusted internal ingest");
});

test("telemetry series, latest, and drift summary", () => {
  const db = freshDb();
  makeDesign(db, { owner: "alice" });
  const t0 = 1_700_000_000_000;
  ingestTelemetry(db, { designId: "dsg_1", userId: "alice", points: [
    { sensorId: "strain-1", ts: t0, value: 100, unit: "microstrain" },
    { sensorId: "strain-1", ts: t0 + 60_000, value: 110, unit: "microstrain" },
    { sensorId: "strain-1", ts: t0 + 120_000, value: 130, unit: "microstrain", quality: "suspect" },
    { sensorId: "temp-1", ts: t0 + 30_000, value: 20, unit: "degC" },
  ] });

  const series = queryTelemetry(db, { designId: "dsg_1", userId: "alice", sensorId: "strain-1", from: t0 + 60_000 });
  assert.deepEqual(series.points.map((p) => p.value), [110, 130]);

  const latest = latestTelemetry(db, { designId: "dsg_1", userId: "alice" });
  assert.deepEqual(latest.latest.map((p) => [p.sensorId, p.value]),
    [["strain-1", 130], ["temp-1", 20]]);

  const drift = telemetryDrift(db, { designId: "dsg_1", userId: "alice", sensorId: "strain-1" }).drift;
  assert.equal(drift.count, 3);
  assert.equal(drift.unit, "microstrain");
  assert.deepEqual([drift.first.value, drift.last.value, drift.delta], [100, 130, 30]);
  assert.equal(drift.deltaPct, 30);
  assert.deepEqual([drift.min, drift.max], [100, 130]);
  assert.equal(drift.spanMs, 120_000);

  const all = telemetryDrift(db, { designId: "dsg_1", userId: "alice" }).drift;
  assert.equal(all.length, 2);
  const empty = telemetryDrift(db, { designId: "dsg_1", userId: "alice", sensorId: "nope" }).drift;
  assert.deepEqual([empty.count, empty.delta], [0, null]);
});
