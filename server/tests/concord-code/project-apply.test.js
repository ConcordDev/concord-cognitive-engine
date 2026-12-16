// CC-PL-14 pins: an approved (ready) batch applies to a Concord project; a
// partial apply reports ok:false with applied/skipped/failed buckets and writes
// nothing. Applying never claims VERIFIED. The edits must match the hash recorded
// at release (migration 524); `release()` records it the way settleBatch does.
import { test, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { ccDb } from "./_db.js";
import { up as up524 } from "../../migrations/524_concord_code_released_hash.js";
import { applyBatchToProject, patchHashOf, contentHashOf, BATCH_APPLIED } from "../../lib/concord-code/project-apply.js";
import registerCodeActions from "../../domains/code.js";

const ON = { CONCORD_CODE_PIPELINE: "1" };
const U = "u-apply";

async function setup(status = "ready") {
  const db = await ccDb();
  up524(db);
  db.prepare("INSERT INTO cc_batches (id, user_id, status) VALUES (?, ?, ?)").run("b1", U, status);
  db.prepare("INSERT INTO cc_tickets (id, user_id, title, status, batch_id) VALUES ('t1', ?, 'x', 'FIXED_PENDING_VERIFY', 'b1')").run(U);
  const project = { files: new Map([["lib/cart.js", { content: "if (a == b) {}\n", modifiedAt: "old" }]]), modified: new Set() };
  return { db, project };
}
const release = (db, edits) => db.prepare("UPDATE cc_batches SET released_edits_hash = ? WHERE id = 'b1'").run(patchHashOf(edits));
const batchStatus = (db) => db.prepare("SELECT status FROM cc_batches WHERE id = 'b1'").get().status;

describe("project apply (CC-PL-14)", () => {
  test("the owner preview turns apply on for the owner only; half the switch is off", async () => {
    const { db, project } = await setup();
    const edits = [{ path: "lib/cart.js", content: "if (a === b) {}\n" }];
    release(db, edits);
    const PREVIEW = { CONCORD_CODE_OWNER_PREVIEW: "1", FOUNDER_USER_ID: U };
    const half = applyBatchToProject(db, { userId: U, batchId: "b1", patchHash: patchHashOf(edits), edits, project, env: { CONCORD_CODE_OWNER_PREVIEW: "1" } });
    assert.equal(half.reason, "pipeline_off");
    assert.equal(applyBatchToProject(db, { userId: "someone-else", batchId: "b1", patchHash: patchHashOf(edits), edits, project, env: PREVIEW }).reason, "pipeline_off");
    const r = applyBatchToProject(db, { userId: U, batchId: "b1", patchHash: patchHashOf(edits), edits, project, env: PREVIEW });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(batchStatus(db), BATCH_APPLIED);
  });

  test("a ready batch applies every edit, marks the batch applied, and claims nothing verified", async () => {
    const { db, project } = await setup();
    const edits = [
      { path: "lib/cart.js", content: "if (a === b) {}\n", baseHash: contentHashOf("if (a == b) {}\n") },
      { path: "lib/new.js", content: "export const n = 1;\n" },
    ];
    release(db, edits);
    const r = applyBatchToProject(db, { userId: U, batchId: "b1", patchHash: patchHashOf(edits), edits, project, env: ON });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.verified, false);
    assert.deepEqual(r.applied.map((a) => [a.path, a.created]), [["lib/cart.js", false], ["lib/new.js", true]]);
    assert.equal(project.files.get("lib/cart.js").content, "if (a === b) {}\n");
    assert.ok(project.modified.has("lib/new.js"));
    assert.equal(batchStatus(db), BATCH_APPLIED);
    assert.equal(db.prepare("SELECT status FROM cc_tickets WHERE id = 't1'").get().status, "FIXED_PENDING_VERIFY", "apply must not touch ticket status");
  });

  test("one bad edit: ok:false, every edit bucketed, nothing written, batch stays ready", async () => {
    const { db, project } = await setup();
    const edits = [
      { path: "lib/cart.js", content: "changed\n", baseHash: contentHashOf("something else") },
      { path: "lib/ok.js", content: "fine\n" },
      { path: "../etc/passwd", content: "x" },
    ];
    release(db, edits);
    const r = applyBatchToProject(db, { userId: U, batchId: "b1", patchHash: patchHashOf(edits), edits, project, env: ON });
    assert.equal(r.ok, false);
    assert.equal(r.reason, "partial");
    assert.deepEqual(r.applied, []);
    assert.deepEqual(r.failed.map((f) => [f.path, f.reason]), [["lib/cart.js", "stale_base"], ["../etc/passwd", "bad_path"]]);
    assert.deepEqual(r.skipped, [{ path: "lib/ok.js", reason: "not_applied_batch_failed" }]);
    assert.equal(project.files.get("lib/cart.js").content, "if (a == b) {}\n");
    assert.equal(project.files.has("lib/ok.js"), false);
    assert.equal(project.modified.size, 0);
    assert.equal(batchStatus(db), "ready");
  });

  test("a batch that is not ready, or a patch that is not the one that passed, is refused", async () => {
    for (const st of ["held", "returned", BATCH_APPLIED]) {
      const { db, project } = await setup(st);
      const edits = [{ path: "lib/x.js", content: "x" }];
      release(db, edits);
    const r = applyBatchToProject(db, { userId: U, batchId: "b1", patchHash: patchHashOf(edits), edits, project, env: ON });
      assert.equal(r.reason, "batch_not_ready", st);
      assert.equal(project.files.has("lib/x.js"), false);
    }
    const { db, project } = await setup();
    const passed = [{ path: "lib/x.js", content: "x" }];
    const swapped = [{ path: "lib/x.js", content: "something else" }];
    release(db, passed);
    const r = applyBatchToProject(db, { userId: U, batchId: "b1", patchHash: patchHashOf(passed), edits: swapped, project, env: ON });
    assert.equal(r.reason, "patch_mismatch");
    const lying = applyBatchToProject(db, { userId: U, batchId: "b1", patchHash: patchHashOf(swapped), edits: swapped, project, env: ON });
    assert.equal(lying.reason, "patch_mismatch", "a caller's own hash for other edits is not enough");
    assert.equal(batchStatus(db), "ready");
  });

  test("another member's batch, a missing project, the flag off, and an all-unchanged patch are refused", async () => {
    const { db, project } = await setup();
    const edits = [{ path: "lib/cart.js", content: "if (a == b) {}\n" }];
    const h = patchHashOf(edits);
    release(db, edits);
    assert.equal(applyBatchToProject(db, { userId: "u-other", batchId: "b1", patchHash: h, edits, project, env: ON }).reason, "batch_not_found");
    assert.equal(applyBatchToProject(db, { userId: U, batchId: "b1", patchHash: h, edits, project: null, env: ON }).reason, "project_not_found");
    assert.equal(applyBatchToProject(db, { userId: U, batchId: "b1", patchHash: h, edits, project, env: {} }).reason, "pipeline_off");
    const same = applyBatchToProject(db, { userId: U, batchId: "b1", patchHash: h, edits, project, env: ON });
    assert.equal(same.ok, false, "nothing changed is not a success");
    assert.equal(same.reason, "nothing_to_apply");
    assert.deepEqual(same.skipped, [{ path: "lib/cart.js", reason: "unchanged" }]);
    assert.equal(batchStatus(db), "ready");
  });

  test("a write that throws midway rolls back the files written so far and the batch status", async () => {
    const { db, project } = await setup();
    const real = project.files;
    let n = 0;
    project.files = new Map(real);
    const origSet = project.files.set.bind(project.files);
    project.files.set = (k, v) => { if (v?.modifiedAt !== "old" && ++n === 2) throw new Error("disk full"); return origSet(k, v); };
    const edits = [{ path: "a.js", content: "a" }, { path: "b.js", content: "b" }];
    release(db, edits);
    const r = applyBatchToProject(db, { userId: U, batchId: "b1", patchHash: patchHashOf(edits), edits, project, env: ON });
    assert.equal(r.reason, "write_failed");
    assert.deepEqual(r.applied, []);
    assert.deepEqual(r.failed.map((f) => f.path), ["b.js"]);
    assert.deepEqual(r.skipped, [{ path: "a.js", reason: "rolled_back" }]);
    assert.equal(project.files.has("a.js"), false);
    assert.equal(project.modified.size, 0);
    assert.equal(batchStatus(db), "ready");
  });

  test("the code lens action applies only into the caller's own project", async () => {
    const { db } = await setup();
    const actions = new Map();
    registerCodeActions((d, n, fn) => actions.set(`${d}.${n}`, fn));
    const run = (name, ctx, p) => actions.get(`code.${name}`)(ctx, null, p);
    const prev = { state: globalThis._concordSTATE, env: process.env.CONCORD_CODE_PIPELINE };
    globalThis._concordSTATE = { dtus: new Map() };
    process.env.CONCORD_CODE_PIPELINE = "1";
    try {
      const ctx = { userId: U, actor: { userId: U }, db };
      const proj = run("projects-create", ctx, { name: "Shop" }).result.project;
      const other = run("projects-create", { userId: "u-other", actor: { userId: "u-other" }, db }, { name: "Theirs" }).result.project;
      const edits = [{ path: "src/a.js", content: "export const a = 1;\n" }];
      release(db, edits);
      const p = { batchId: "b1", patchHash: patchHashOf(edits), edits };
      const denied = run("concord-code-apply-batch", ctx, { ...p, projectId: other.id });
      assert.equal(denied.ok, false);
      assert.equal(denied.error, "project_not_found");
      assert.equal(run("concord-code-apply-batch", { userId: "anon" }, { ...p, projectId: proj.id }).error, "auth_required", "anon writes are refused by the code domain guard");
      const ok = run("concord-code-apply-batch", ctx, { ...p, projectId: proj.id });
      assert.equal(ok.ok, true, JSON.stringify(ok));
      assert.equal(run("files-read", ctx, { projectId: proj.id, path: "src/a.js" }).result.content, "export const a = 1;\n");
    } finally {
      globalThis._concordSTATE = prev.state;
      if (prev.env === undefined) delete process.env.CONCORD_CODE_PIPELINE; else process.env.CONCORD_CODE_PIPELINE = prev.env;
    }
  });
});
