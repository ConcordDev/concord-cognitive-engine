// CC-PL-01 pin: migration 523 creates the Concord Code ledger tables, is
// idempotent, and puts no CHECK constraint on any status column.
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up } from "../../migrations/523_concord_code_ledger.js";

const TABLES = ["cc_requests", "cc_tickets", "cc_ticket_events", "cc_claims", "cc_batches", "cc_patterns", "cc_device_usage"];

test("migrate up on a mem DB creates every cc_* table, twice without error", () => {
  const db = new Database(":memory:");
  up(db);
  up(db);
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'cc_%' ORDER BY name").all().map((r) => r.name);
  assert.deepEqual(names, [...TABLES].sort());
});

test("no CHECK constraint anywhere: allowed values live in code", () => {
  const db = new Database(":memory:");
  up(db);
  for (const t of TABLES) {
    const sql = db.prepare("SELECT sql FROM sqlite_master WHERE name = ?").get(t).sql;
    assert.doesNotMatch(sql, /\bCHECK\b/i, t);
  }
  db.prepare("INSERT INTO cc_tickets (id, user_id, title, status) VALUES ('t', 'u', 'x', 'SOME_FUTURE_STATE')").run();
  assert.equal(db.prepare("SELECT status FROM cc_tickets WHERE id='t'").get().status, "SOME_FUTURE_STATE");
});

test("one claim per ticket (primary key) and events keep their order", () => {
  const db = new Database(":memory:");
  up(db);
  const claim = db.prepare("INSERT INTO cc_claims (ticket_id, user_id, worker_id, claimed_at, heartbeat_at, expires_at) VALUES (?,?,?,?,?,?)");
  claim.run("t1", "u", "w1", 1, 1, 121);
  assert.throws(() => claim.run("t1", "u", "w2", 2, 2, 122), /UNIQUE|PRIMARY/);
  const ev = db.prepare("INSERT INTO cc_ticket_events (ticket_id, user_id, kind) VALUES (?,?,?)");
  ev.run("t1", "u", "opened"); ev.run("t1", "u", "claimed");
  assert.deepEqual(db.prepare("SELECT kind FROM cc_ticket_events ORDER BY seq").all().map((r) => r.kind), ["opened", "claimed"]);
});
