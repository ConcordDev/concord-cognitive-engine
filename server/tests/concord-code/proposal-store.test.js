// CC-PL-13 pins: a batch's push proposal survives a store reload; approve still
// creates a NEW branch and re-fetches each file's sha; a double approve is
// refused (concurrent, and from a second connection standing in for a second
// process). Without a store the governance module behaves as before.
import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { ccDb, CC_FALLBACK_DDL } from "./_db.js";
import { createBatchProposalStore } from "../../lib/concord-code/proposal-store.js";
import {
  setProposalStore, createProposal, getProposal, listProposals, approveProposal, rejectProposal, _resetPushProposals,
} from "../../lib/code-push-governance.js";

const edits = [{ filename: "src/a.js", before: "old a\n", after: "new a\n", reason: "fix a" }, { filename: "src/b.js", before: "old b\n", after: "new b\n" }];
const base = { userId: "u1", repo: "dutch/shop", baseRef: "main", branchName: "concord/fix-cart", edits };

function gh({ remote = { "src/a.js": "old a\n", "src/b.js": "old b\n" } } = {}) {
  const calls = [];
  let n = 0;
  const fn = async (domain, name, input) => {
    calls.push({ name, input });
    await new Promise((r) => setImmediate(r));
    if (name === "branch-create") return { ok: true };
    if (name === "file-get") return { ok: true, result: { content: remote[input.path], sha: `sha-${input.path}-${++n}` } };
    if (name === "file-commit") return { ok: true, result: { commitSha: `c${n}` } };
    return { ok: false, error: "unexpected" };
  };
  fn.calls = calls;
  return fn;
}
function batch(db, id = "ccb_1", user = "u1") {
  db.prepare("INSERT INTO cc_batches (id, user_id, root_cause_group) VALUES (?, ?, 'cart-math')").run(id, user);
}
const row = (db, id = "ccb_1") => db.prepare("SELECT proposal_status, proposal_json FROM cc_batches WHERE id = ?").get(id);

describe("durable batch proposals (CC-PL-13)", () => {
  let db;
  beforeEach(async () => {
    _resetPushProposals();
    db = await ccDb();
    batch(db);
    setProposalStore(createBatchProposalStore(db));
  });
  afterEach(() => { setProposalStore(null); _resetPushProposals(); });

  test("a proposal survives a store reload", () => {
    const p = createProposal({ ...base, batchId: "ccb_1" });
    assert.equal(p.durable, true);
    assert.equal(p.batchId, "ccb_1");
    assert.equal(row(db).proposal_status, "pending");
    _resetPushProposals(); // the process forgets everything in memory
    const again = getProposal(p.id, "u1");
    assert.equal(again.id, p.id);
    assert.equal(again.status, "pending");
    assert.deepEqual(again.edits.map((e) => e.filename), ["src/a.js", "src/b.js"]);
    _resetPushProposals();
    assert.deepEqual(listProposals("u1").map((x) => x.id), [p.id]);
  });

  test("approve after a reload creates a new branch, re-fetches every sha, and the result is stored", async () => {
    const p = createProposal({ ...base, batchId: "ccb_1" });
    _resetPushProposals();
    const run = gh();
    const r = await approveProposal(p.id, "u1", run, {});
    assert.equal(r.ok, true);
    assert.deepEqual(run.calls.map((c) => c.name), ["branch-create", "file-get", "file-commit", "file-get", "file-commit"]);
    assert.deepEqual(run.calls[0].input, { repo: "dutch/shop", branchName: "concord/fix-cart", fromRef: "main" });
    for (const c of run.calls.slice(1)) {
      assert.notEqual(c.input.ref ?? c.input.branch, "main", "never the base ref");
    }
    assert.equal(run.calls[2].input.sha, "sha-src/a.js-1", "commit uses the sha fetched just now");
    assert.equal(row(db).proposal_status, "pushed");
    _resetPushProposals();
    assert.equal(getProposal(p.id, "u1").status, "pushed");
    assert.equal(getProposal(p.id, "u1").pushResult.committed.length, 2);
  });

  test("two concurrent approvals: one pushes, the other is refused, one branch is created", async () => {
    const p = createProposal({ ...base, batchId: "ccb_1" });
    const run = gh();
    const [a, b] = await Promise.all([approveProposal(p.id, "u1", run, {}), approveProposal(p.id, "u1", run, {})]);
    assert.deepEqual([a.ok, b.ok].sort(), [false, true]);
    assert.equal((a.ok ? b : a).error, "wrong_state");
    assert.equal(run.calls.filter((c) => c.name === "branch-create").length, 1);
  });

  test("a second process approving first wins; this one is refused and pushes nothing", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-prop-"));
    const file = path.join(dir, "cc.db");
    const one = new Database(file);
    const two = new Database(file);
    try {
      one.exec(CC_FALLBACK_DDL);
      batch(one);
      setProposalStore(createBatchProposalStore(one));
      const p = createProposal({ ...base, batchId: "ccb_1" });
      assert.equal(createBatchProposalStore(two).claimApprove(p.id, "u1", new Date().toISOString()), true, "the other process claims it");
      const run = gh();
      const r = await approveProposal(p.id, "u1", run, {}); // this process still holds a stale "pending" in memory
      assert.equal(r.ok, false);
      assert.equal(r.error, "wrong_state");
      assert.equal(r.status, "approving");
      assert.equal(run.calls.length, 0, "no GitHub call");
    } finally {
      setProposalStore(null);
      one.close(); two.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test("approving a pushed proposal again is refused after a reload", async () => {
    const p = createProposal({ ...base, batchId: "ccb_1" });
    await approveProposal(p.id, "u1", gh(), {});
    _resetPushProposals();
    const run = gh();
    const again = await approveProposal(p.id, "u1", run, {});
    assert.deepEqual([again.ok, again.error, again.status], [false, "wrong_state", "pushed"]);
    assert.equal(run.calls.length, 0);
  });

  test("a conflict is stored as conflict, honestly", async () => {
    const p = createProposal({ ...base, batchId: "ccb_1" });
    const r = await approveProposal(p.id, "u1", gh({ remote: { "src/a.js": "someone changed this\n", "src/b.js": "old b\n" } }), {});
    assert.equal(r.ok, false);
    assert.equal(row(db).proposal_status, "conflict");
    assert.deepEqual(JSON.parse(row(db).proposal_json).pushResult.skipped, ["src/b.js"]);
  });

  test("ownership: another member's batch is not written; another member cannot read or approve", async () => {
    batch(db, "ccb_2", "u2");
    const mine = createProposal({ ...base, batchId: "ccb_2" });
    assert.equal(mine.durable, false, "u1 cannot write into u2's batch");
    assert.equal(row(db, "ccb_2").proposal_json, null);
    const p = createProposal({ ...base, batchId: "ccb_1" });
    _resetPushProposals();
    assert.equal(getProposal(p.id, "u2"), null);
    assert.deepEqual(listProposals("u2"), []);
    assert.equal((await approveProposal(p.id, "u2", gh(), {})).error, "not_found");
    assert.equal(rejectProposal(p.id, "u2").error, "not_found");
  });

  test("one live proposal per batch; a rejected one can be replaced, and the rejection is stored", () => {
    const first = createProposal({ ...base, batchId: "ccb_1" });
    const second = createProposal({ ...base, batchId: "ccb_1" });
    assert.equal(second.durable, false, "the batch already holds a pending proposal");
    assert.equal(JSON.parse(row(db).proposal_json).id, first.id);
    assert.equal(rejectProposal(first.id, "u1", "not now").ok, true);
    assert.equal(row(db).proposal_status, "rejected");
    const third = createProposal({ ...base, batchId: "ccb_1" });
    assert.equal(third.durable, true);
    assert.equal(JSON.parse(row(db).proposal_json).id, third.id);
  });

  test("without migration 531 a proposal with no batch, or with no store, stays in memory only, and says so", () => {
    const p = createProposal(base);
    assert.equal(p.durable, false);
    setProposalStore(null);
    const q = createProposal({ ...base, batchId: "ccb_1" });
    assert.equal(q.durable, false);
    _resetPushProposals();
    assert.equal(getProposal(p.id, "u1"), null);
    assert.equal(getProposal(q.id, "u1"), null);
  });
});
