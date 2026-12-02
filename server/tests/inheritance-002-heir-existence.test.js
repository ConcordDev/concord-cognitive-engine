// FIX-inheritance-002 — a beneficiary's heir user ID must resolve to a
// real account when a user store is reachable. Before the fix,
// add_beneficiary checked only the id's FORMAT, so a designation for a
// nonexistent user ('not-a-real-user-…') was stored and shown. The pin
// drives the real domain module with a fake registerLensAction and an
// in-memory users table (node:sqlite stands in for better-sqlite3; the
// lookup under test uses the same prepare/get surface).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import registerInheritanceActions from "../domains/inheritance.js";

const db = new DatabaseSync(":memory:");
db.exec("CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT)");
db.prepare("INSERT INTO users (id, username) VALUES (?, ?)").run("heir-1", "heirone");

globalThis._concordSTATE = { db };

const handlers = new Map();
registerInheritanceActions((domain, action, handler) => {
  handlers.set(`${domain}:${action}`, handler);
});
const add = handlers.get("inheritance:add_beneficiary");
const ctx = { actor: { userId: "owner-1" }, db };

test("a well-formed but nonexistent heir id is refused and nothing is stored", () => {
  const r = add(ctx, null, { name: "Probe A", sharePct: 10, heirUserId: "not-a-real-user-xyz" });
  assert.equal(r.ok, false);
  assert.equal(r.error, "user_not_found");
  assert.match(r.message, /No account found for that heir user ID/);
});

test("an heir id that resolves to an account is accepted", () => {
  const r = add(ctx, null, { name: "Probe B", sharePct: 10, heirUserId: "heir-1" });
  assert.equal(r.ok, true);
  assert.equal(r.result.beneficiary.heirUserId, "heir-1");
});

test("a beneficiary without an heir id still adds", () => {
  const r = add(ctx, null, { name: "Probe C", sharePct: 5 });
  assert.equal(r.ok, true);
  assert.equal(r.result.beneficiary.heirUserId, null);
});

test("a malformed heir id keeps the existing format refusal", () => {
  const r = add(ctx, null, { name: "Probe D", sharePct: 5, heirUserId: "bad id!!" });
  assert.equal(r.ok, false);
  assert.equal(r.error, "invalid_heir_user_id");
});

test("only the two accepted probes were stored", () => {
  const r = add(ctx, null, { name: "Probe E", sharePct: 5, heirUserId: "heir-1" });
  assert.equal(r.ok, true);
  assert.equal(r.result.beneficiaries.length, 3);
});
