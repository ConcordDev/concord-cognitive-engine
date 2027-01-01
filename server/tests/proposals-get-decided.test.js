// 145 auto-proposals sat open for two months: the expiry was worked out and
// thrown away, duplicates were filed, and nothing could decide one (PR-C1).
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";
import * as gov from "../lib/governance/auto-proposal.js";

const DAY = 86_400_000;
const saved = process.env.CONCORD_AUTO_GOVERNANCE;
let db;
before(async () => { delete process.env.CONCORD_AUTO_GOVERNANCE; db = new Database(":memory:"); await runMigrations(db); });
beforeEach(() => db.exec("DELETE FROM council_proposals; DELETE FROM dtus WHERE type = 'auto_proposal'"));
after(() => { if (saved !== undefined) process.env.CONCORD_AUTO_GOVERNANCE = saved; db.close(); });

const post = (title = "[reflex] New dependency left-pad without ADR") => gov.postAutoProposal({ db, kind: "dependency_entropy", title, body: "b" });
const rows = () => db.prepare("SELECT * FROM council_proposals ORDER BY rowid").all();

test("posting the same finding twice leaves one open row", () => {
  const first = post();
  const second = post();
  assert.equal(rows().length, 1);
  assert.equal(second.duplicate, true);
  assert.equal(second.proposalId, first.proposalId);
  post("[reflex] New dependency is-odd without ADR");
  assert.equal(rows().length, 2);
});

test("a proposal past its expiry becomes expired after the sweep", () => {
  post();
  assert.ok(Date.parse(rows()[0].expires_at) > Date.now() + 4 * DAY);
  assert.equal(gov.expireProposals(db).expired, 0);
  assert.equal(gov.expireProposals(db, Date.now() + 6 * DAY).expired, 1);
  assert.equal(rows()[0].status, "expired");
  assert.equal(post().duplicate, undefined, "it may be raised again");
});

test("a person's decision is recorded once, and a rejected finding isn't raised again", () => {
  const { proposalId: id } = post();
  assert.equal(gov.decideProposal(db, { id, decision: "deploy", by: "u1" }).reason, "invalid_decision");
  assert.deepEqual(gov.decideProposal(db, { id, decision: "rejected", note: "We use it on purpose", by: "u1" }), { ok: true, id, status: "rejected" });
  const r = rows()[0];
  assert.deepEqual([r.status, r.decided_by, r.decision_note, !!r.decided_at], ["rejected", "u1", "We use it on purpose", true]);
  assert.equal(gov.decideProposal(db, { id, decision: "approved", by: "u2" }).reason, "already_rejected");
  assert.equal(post().reason, "already_rejected");
  assert.equal(rows().length, 1);
});

test("the old backlog gets an expiry, whichever way its date was stored", async () => {
  const old = new Database(":memory:");
  old.exec("CREATE TABLE council_proposals (id TEXT PRIMARY KEY, title TEXT, body TEXT, status TEXT NOT NULL DEFAULT 'open', created_at INTEGER NOT NULL DEFAULT (unixepoch()))");
  const add = old.prepare("INSERT INTO council_proposals (id, title, created_at) VALUES (?, 't', ?)");
  add.run("text", "2026-10-03T10:00:00.000Z"); add.run("unix", 1_791_000_000); add.run("odd", "yesterday");
  const { up } = await import("../migrations/550_council_proposal_decisions.js");
  up(old); up(old);
  assert.equal(old.prepare("SELECT expires_at FROM council_proposals WHERE id = 'text'").get().expires_at, "2026-10-08T10:00:00.000Z");
  // "odd" has no readable date, so it gets five days from the day the migration runs.
  assert.equal(gov.expireProposals(old, Date.now() + 6 * DAY).expired, 3);
  old.close();
});
