// tests/economy/phase2b-audit1-d1-migration568.test.js
// Phase 2b Audit 1 D1 pin: migration 567 rebuilds economy_ledger and
// its DROP TABLE destroys trg_agent_cannot_spend (545) and the 443
// balance covering indexes. Append-only migration 568 recreates them
// (567 is never edited). Fully migrated shape: 002 + users + 443 +
// 545 applied BEFORE 567, then 568.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up002 } from "../../migrations/002_economy_tables.js";
import { up as up443 } from "../../migrations/443_ledger_balance_covering_index.js";
import { up as up545 } from "../../migrations/545_agent_accounts.js";
import { up as up567 } from "../../migrations/567_ledger_refund_type.js";

let up568 = null;
before(async () => {
  up568 = await import("../../migrations/568_ledger_schema_objects_restore.js")
    .then((m) => m.up)
    .catch(() => null);
});

function fullyMigratedDb() {
  const db = new Database(":memory:");
  up002(db);
  db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT)`);
  db.prepare("INSERT INTO users (id, username) VALUES ('human1','human1'),('agent1','agent1')").run();
  up443(db);
  up545(db);
  db.prepare("UPDATE users SET agent_owner_id = 'human1' WHERE id = 'agent1'").run();
  // Pre-567 row must survive the rebuild.
  db.prepare(`INSERT INTO economy_ledger
    (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at)
    VALUES ('pre1','TOKEN_PURCHASE',NULL,'human1',10,0,10,'complete','{}',datetime('now'))`).run();
  up567(db);
  if (up568) up568(db);
  return db;
}

describe("phase2b audit1 D1: 568 restores trigger + covering indexes dropped by 567", () => {
  it("migration 568 exists and trigger + 443 indexes present after full chain", () => {
    assert.equal(typeof up568, "function", "migration 568 missing");
    const db = fullyMigratedDb();
    const objects = db.prepare(
      "SELECT type, name FROM sqlite_master WHERE tbl_name = 'economy_ledger'").all();
    const names = new Set(objects.map((o) => o.name));
    assert.ok(names.has("trg_agent_cannot_spend"), `trigger missing: ${[...names]}`);
    assert.ok(names.has("idx_ledger_credit_sum"), "credit covering index missing");
    assert.ok(names.has("idx_ledger_debit_sum"), "debit covering index missing");
    // 567's own objects still there, REFUND admitted, rows preserved.
    assert.ok(names.has("idx_ledger_ref_id_debit"));
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM economy_ledger WHERE id='pre1'").get().n, 1);
    db.prepare(`INSERT INTO economy_ledger
      (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at)
      VALUES ('rf1','REFUND','human1','human1',1,0,1,'complete','{}',datetime('now'))`).run();
    db.close();
  });

  it("agent-owned payer insert is aborted post-567+568; human payer and FEE leg pass", () => {
    const db = fullyMigratedDb();
    assert.throws(() => db.prepare(`INSERT INTO economy_ledger
      (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at)
      VALUES ('bad1','TRANSFER','agent1','human1',5,0,5,'complete','{}',datetime('now'))`).run(),
      /agent_accounts_cannot_spend/);
    // Human payer fine.
    db.prepare(`INSERT INTO economy_ledger
      (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at)
      VALUES ('ok1','TRANSFER','human1','agent1',5,0,5,'complete','{}',datetime('now'))`).run();
    // FEE rows let through by 545 design (accompany another row).
    db.prepare(`INSERT INTO economy_ledger
      (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at)
      VALUES ('fee1','FEE','agent1','__PLATFORM__',1,0,1,'complete','{}',datetime('now'))`).run();
    db.close();
  });

  it("568 is idempotent and safe when 567 never ran / table absent", () => {
    assert.equal(typeof up568, "function", "migration 568 missing");
    const db = fullyMigratedDb();
    up568(db); up568(db); // re-run no-op, no throw
    const bare = new Database(":memory:");
    up568(bare); // no economy_ledger/users: honest no-op
    bare.close();
    db.close();
  });
});
