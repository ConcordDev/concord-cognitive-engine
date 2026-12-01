// social-follow-account-021.test.js
// FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
// read-only to the fixer; this file is offered as the ticket's gate
// evidence, not as a suite edit).
//
// FIX-social-021 — Who to follow suggested a real account (builder02)
// whose Follow returned 400 "User not found", while a long-standing
// account (Tester) followed fine. followUser treated existence as
// "has a social profile", but profiles materialise lazily; the
// suggestion fallback (peopleToFollow) ranks accounts from their
// posts, profile or not. followUser now also resolves the followed
// user through the accounts table attached to STATE (server.js sets
// STATE.db). On the pristine layer the first case fails. The other
// two pin the boundaries: a bogus id with a database attached still
// refuses, and with no database attached the profile-only semantics
// the in-tree suites pin are unchanged.
//
// Run: node --test server/tests/social-follow-account-021.test.js

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { upsertProfile, followUser, getFollowing } from "../emergent/social-layer.js";

function stateWithUsers(ids) {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE users (id TEXT PRIMARY KEY, is_active INTEGER DEFAULT 1)");
  const ins = db.prepare("INSERT INTO users (id, is_active) VALUES (?, 1)");
  for (const id of ids) ins.run(id);
  return { dtus: new Map(), db };
}

describe("FIX-social-021 — a suggested real account can be followed", () => {
  it("an active account with no social profile follows successfully", () => {
    const STATE = stateWithUsers(["u1", "builder02"]);
    upsertProfile(STATE, "u1", {});
    const r = followUser(STATE, "u1", "builder02");
    assert.equal(r.ok, true);
    assert.equal(r.isNew, true);
    assert.deepEqual(getFollowing(STATE, "u1").following.map((f) => f.userId), ["builder02"]);
  });

  it("a bogus id still refuses when a database is attached", () => {
    const STATE = stateWithUsers(["u1"]);
    upsertProfile(STATE, "u1", {});
    const r = followUser(STATE, "u1", "not-a-real-user-zzz");
    assert.equal(r.ok, false);
    assert.equal(r.error, "User not found");
  });

  it("with no database attached, a profile-less id still refuses", () => {
    const STATE = { dtus: new Map() };
    upsertProfile(STATE, "u1", {});
    const r = followUser(STATE, "u1", "u2");
    assert.equal(r.ok, false);
  });
});
