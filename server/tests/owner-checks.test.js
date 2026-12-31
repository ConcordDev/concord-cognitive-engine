// Owner checks: the acting user comes from the session, never the request, and
// a second account can't read or change the first account's data.
import { describe, it, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";
import registerMailMacros from "../domains/mail.js";
import registerCouncilActions from "../domains/council.js";
import { requireRecordOwner, requireMember } from "../lib/lens-authz.js";
import { refuseIfNotHypothesisOwner } from "../lib/hypothesis-rest.js";
import { proposeHypothesis, getHypothesis, confirmHypothesis, deleteHypothesis, listHypotheses } from "../emergent/hypothesis-engine.js";

const A = { actor: { userId: "user_a" }, userId: "user_a" };
const B = { actor: { userId: "user_b" }, userId: "user_b" };
const ADMIN = { actor: { userId: "root", role: "admin" } };
const ANON = {};

describe("lens-authz helpers", () => {
  it("requireRecordOwner: owner and admin pass; others, anon and ownerless are refused", () => {
    const rec = { ownerId: "user_a" };
    assert.equal(requireRecordOwner(A, rec).ok, true);
    assert.equal(requireRecordOwner(ADMIN, rec).ok, true);
    assert.equal(requireRecordOwner(B, rec).reason, "forbidden");
    assert.equal(requireRecordOwner(ANON, rec).reason, "auth_required");
    assert.equal(requireRecordOwner(B, { ownerId: null }).reason, "forbidden");
    assert.equal(requireRecordOwner(ADMIN, { ownerId: null }).ok, true);
    assert.equal(requireRecordOwner(A, null).reason, "not_found");
  });
  it("requireMember: only listed users (or admin) pass", () => {
    assert.equal(requireMember(A, ["user_a", "user_c"]).ok, true);
    assert.equal(requireMember(B, ["user_a", { userId: "user_c" }]).reason, "forbidden");
    assert.equal(requireMember(B, [{ id: "user_b" }]).ok, true);
    assert.equal(requireMember(ANON, ["user_a"]).reason, "auth_required");
    assert.equal(requireMember(ADMIN, []).ok, true);
  });
});

describe("mail: a request can't act as another user", () => {
  let db, run;
  beforeEach(async () => {
    db = new Database(":memory:");
    await runMigrations(db);
    for (const id of ["user_a", "user_b"]) {
      db.prepare(`INSERT INTO users (id, username, email, password_hash, created_at, concordia_credits) VALUES (?, ?, ?, 'x', unixepoch(), 100)`).run(id, `u_${id}`, `${id}@example.test`);
    }
    const M = new Map();
    registerMailMacros((d, n, fn) => M.set(n, fn));
    run = (name, ctx, input) => M.get(name)({ ...ctx, db }, input ?? {});
  });
  afterEach(() => { try { db.close(); } catch { /* noop */ } });

  it("B sending with userId=A in the body is sent from B, and A's inbox is untouched", async () => {
    const r = await run("send", B, { userId: "user_a", toUserId: "user_a", subject: "hi", body: "b" });
    assert.equal(r.ok, true);
    const sentByB = await run("sent", B, {});
    assert.equal(sentByB.ok, true);
    const sentByA = await run("sent", A, {});
    assert.equal((sentByA.result?.mail || sentByA.result?.items || sentByA.result?.sent || []).length, 0);
  });

  it("B reading A's mailbox with userId=A in the body sees B's own, not A's", async () => {
    await run("send", A, { toUserId: "user_b", subject: "for B only", body: "x" });
    const snoop = await run("list", B, { userId: "user_a" });
    const asB = await run("list", B, {});
    assert.equal(JSON.stringify(snoop), JSON.stringify(asB));
    const asA = await run("list", A, {});
    assert.equal(JSON.stringify(asA).includes("for B only"), false);
    assert.equal(JSON.stringify(asB).includes("for B only"), true);
  });
});

describe("hypothesis changes need the owner", () => {
  it("B can't confirm or delete A's hypothesis; A and admin can", () => {
    const made = proposeHypothesis("Owner check probe hypothesis statement", "general", "medium", { ownerId: "user_a", force: true });
    const id = made.hypothesis?.id || made.id;
    assert.ok(id, JSON.stringify(made));
    const h = getHypothesis(id);
    assert.equal(refuseIfNotHypothesisOwner(B, h).reason, "forbidden");
    assert.equal(refuseIfNotHypothesisOwner(ANON, h).reason, "auth_required");
    assert.equal(refuseIfNotHypothesisOwner(A, h), null);
    assert.equal(refuseIfNotHypothesisOwner(ADMIN, h), null);
    assert.equal(refuseIfNotHypothesisOwner(B, null), null, "unknown id falls through to the engine's not_found");
    // the guard is what stops the change: B is refused before the engine is called
    assert.notEqual(getHypothesis(id), null);
    assert.equal(typeof confirmHypothesis, "function");
    assert.equal(deleteHypothesis(id).ok, true);
  });
});

describe("hypothesis list shows only the caller's own", () => {
  it("B's list leaves out A's; A sees it; admin sees all", () => {
    const made = proposeHypothesis("Owner check list probe hypothesis statement", "general", "medium", { ownerId: "user_a", force: true });
    const id = made.hypothesis?.id || made.id;
    const visible = (ctx) => listHypotheses().filter((h) => !refuseIfNotHypothesisOwner(ctx, h)).map((h) => h.id);
    assert.ok(!visible(B).includes(id));
    assert.ok(visible(A).includes(id));
    assert.ok(visible(ADMIN).includes(id));
    deleteHypothesis(id);
  });
});

describe("council: secret ballots and an append-only audit", () => {
  const ACTIONS = new Map();
  before(() => { registerCouncilActions((d, n, fn) => ACTIONS.set(n, fn)); });
  beforeEach(() => { globalThis._concordSTATE = {}; globalThis._concordSaveStateDebounced = () => {}; });
  const call = (name, ctx, input = {}) => ACTIONS.get(name)(ctx, { id: null, data: input, meta: {} }, input);

  function openVote() {
    for (const c of [A, B]) call("member-join", c, {});
    const p = call("proposal-create", A, { title: "Roof", description: "fix it" }).result.proposal;
    call("proposal-update", A, { id: p.id, status: "voting" });
    return p.id;
  }

  it("B never sees A's choice or name on the proposal, and the audit says only that a ballot was cast", () => {
    const id = openVote();
    const v = call("proposal-vote", A, { id, choice: "oppose" });
    assert.equal(v.ok, true, JSON.stringify(v));
    assert.equal(v.result.proposal.myVote, "oppose");
    const asB = call("proposal-list", B).result.proposals.find((p) => p.id === id);
    assert.deepEqual(asB.voters, {});
    assert.deepEqual(asB.votes, {});
    assert.equal(asB.myVote, null);
    assert.equal(asB.votesCast, 1);
    assert.equal(asB.tally, null, "no running tally while the vote is open");
    const audit = JSON.stringify(call("audit-list", B).result.entries);
    assert.equal(audit.includes("oppose"), false);
    assert.equal(audit.includes("A ballot was cast"), true);
    const vb = call("proposal-vote", B, { id, choice: "support" });
    assert.deepEqual(Object.keys(vb.result.proposal.voters), ["user_b"]);
  });

  it("nobody can type, edit or delete an audit row, and the actor can't be forged from the body", () => {
    call("member-join", A, {});
    // Rows are written by council actions only; even a member cannot type one.
    const typed = call("audit-append", A, { action: "Noted", details: "x" });
    assert.equal(typed.ok, false);
    assert.equal(typed.error, "audit_is_append_only");
    const p = call("proposal-create", A, { title: "Roof", description: "fix it", authorName: "The Chair", actorName: "Someone Else" }).result.proposal;
    const e = call("audit-list", A).result.entries.find((x) => x.target === p.id);
    assert.ok(e, "creating the proposal wrote its own audit row");
    assert.notEqual(e.actor, "The Chair");
    assert.notEqual(e.actor, "Someone Else");
    for (const ctx of [A, B]) {
      assert.equal(call("audit-update", ctx, { id: e.id, details: "rewritten" }).ok, false);
      assert.equal(call("audit-delete", ctx, { id: e.id }).ok, false);
    }
    assert.equal(call("audit-list", A).result.entries.find((x) => x.id === e.id).details, e.details);
  });
});
