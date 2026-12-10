// Migration 535: Concord Code device jobs get a durable table, so a pin job
// issued before a backend restart can still be redeemed and receipted after it.
// The token itself has no column: only its sha256 is kept.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up } from "../../migrations/535_cc_device_jobs.js";

describe("migration 535 cc_device_jobs", () => {
  it("creates the table with the job, its token hash and the server's issued copy", () => {
    const db = new Database(":memory:");
    up(db);
    const cols = db.prepare("PRAGMA table_info(cc_device_jobs)").all().map((c) => c.name);
    assert.deepEqual(cols, ["id", "user_id", "ticket_id", "blob_hash", "pin_path", "language", "payload_json", "token_hash", "created_at", "expires_at", "redeemed_at", "issued_json", "receipted"]);
    assert.ok(!cols.some((c) => c === "token"), "no plain token column");
    const idx = db.prepare("PRAGMA index_list(cc_device_jobs)").all().map((i) => i.name);
    assert.ok(idx.includes("idx_cc_device_jobs_expires"));
    assert.ok(idx.includes("idx_cc_device_jobs_user"));
    db.close();
  });

  it("is idempotent and keeps rows across a re-run", () => {
    const db = new Database(":memory:");
    up(db);
    db.prepare("INSERT INTO cc_device_jobs (id, user_id, blob_hash, payload_json, token_hash, created_at, expires_at) VALUES ('j', 'u', 'h', '{}', 't', 1, 2)").run();
    up(db);
    assert.equal(db.prepare("SELECT receipted FROM cc_device_jobs WHERE id = 'j'").get().receipted, 0);
    db.close();
  });
});
