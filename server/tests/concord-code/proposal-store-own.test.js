// Migration 531: a push proposal with no batch (Proof's push, the code macros,
// a ticket's push) survives a restart, approve still claims it once, and
// another member can neither read nor approve it. GitHub is a fake runMacro.
import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up523 } from "../../migrations/523_concord_code_ledger.js";
import { up as up531 } from "../../migrations/531_cc_push_proposals.js";
import { createBatchProposalStore } from "../../lib/concord-code/proposal-store.js";
import {
  setProposalStore, createProposal, getProposal, listProposals, approveProposal, rejectProposal, _resetPushProposals,
} from "../../lib/code-push-governance.js";

const edits = [{ filename: "src/a.js", before: "old a\n", after: "new a\n", reason: "fix a" }];
const base = { userId: "u1", repo: "dutch/shop", baseRef: "main", branchName: "concord/fix-a", edits };

function gh() {
  const calls = [];
  const fn = async (_d, name, input) => {
    calls.push({ name, input });
    await new Promise((r) => setImmediate(r));
    if (name === "branch-create") return { ok: true };
    if (name === "file-get") return { ok: true, result: { content: "old a\n", sha: "sha-a" } };
    if (name === "file-commit") return { ok: true, result: { commitSha: "c1" } };
    return { ok: false, error: "unexpected" };
  };
  fn.calls = calls;
  return fn;
}
const row = (db, id) => db.prepare("SELECT user_id, status, proposal_json FROM cc_push_proposals WHERE id = ?").get(id);

describe("push proposals without a batch survive a restart (migration 531)", () => {
  let db;
  beforeEach(() => {
    _resetPushProposals();
    db = new Database(":memory:");
    up523(db);
    up531(db);
    setProposalStore(createBatchProposalStore(db));
  });
  afterEach(() => { setProposalStore(null); _resetPushProposals(); db.close(); });

  test("a created proposal is written to its own row and read back after the process forgets it", () => {
    const p = createProposal(base);
    assert.equal(p.durable, true);
    assert.equal(row(db, p.id).user_id, "u1");
    assert.equal(row(db, p.id).status, "pending");
    _resetPushProposals();
    const again = getProposal(p.id, "u1");
    assert.equal(again.status, "pending");
    assert.equal(again.branchName, "concord/fix-a");
    _resetPushProposals();
    assert.deepEqual(listProposals("u1").map((x) => x.id), [p.id]);
  });

  test("approve after a restart pushes once, stores the result, and a second approve is refused", async () => {
    const p = createProposal(base);
    _resetPushProposals();
    const run = gh();
    const [a, b] = await Promise.all([approveProposal(p.id, "u1", run, {}), approveProposal(p.id, "u1", run, {})]);
    assert.deepEqual([a.ok, b.ok].sort(), [false, true]);
    assert.equal((a.ok ? b : a).error, "wrong_state");
    assert.equal(run.calls.filter((c) => c.name === "branch-create").length, 1);
    assert.equal(row(db, p.id).status, "pushed");
    _resetPushProposals();
    assert.equal(getProposal(p.id, "u1").pushResult.ok, true);
    const again = await approveProposal(p.id, "u1", gh(), {});
    assert.equal(again.error, "wrong_state");
  });

  test("a second process that claimed it first wins; this one pushes nothing", async () => {
    const p = createProposal(base);
    // Another process takes the claim straight in the table.
    assert.equal(createBatchProposalStore(db).claimApprove(p.id, "u1", new Date().toISOString()), true);
    const run = gh();
    const r = await approveProposal(p.id, "u1", run, {});
    assert.equal(r.ok, false);
    assert.equal(r.error, "wrong_state");
    assert.equal(run.calls.length, 0);
  });

  test("a rejection is stored", () => {
    const p = createProposal(base);
    assert.equal(rejectProposal(p.id, "u1", "not now").ok, true);
    _resetPushProposals();
    assert.equal(getProposal(p.id, "u1").status, "rejected");
  });

  test("another member cannot read, list, approve or overwrite it", async () => {
    const p = createProposal(base);
    _resetPushProposals();
    assert.equal(getProposal(p.id, "u2"), null);
    assert.deepEqual(listProposals("u2"), []);
    assert.equal((await approveProposal(p.id, "u2", gh(), {})).error, "not_found");
    const store = createBatchProposalStore(db);
    assert.equal(store.claimApprove(p.id, "u2", "now"), false);
    assert.equal(store.save({ ...JSON.parse(row(db, p.id).proposal_json), userId: "u2", status: "pushed" }), false);
    assert.equal(row(db, p.id).user_id, "u1");
    assert.equal(row(db, p.id).status, "pending");
  });
});
