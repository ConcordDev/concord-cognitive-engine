import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up, down } from "../migrations/529_byo_slot_limits.js";

describe("migration 529: BYO slot limits + monthly usage", () => {
  it("creates both tables, is idempotent, and reverses", () => {
    const db = new Database(":memory:");
    up(db);
    up(db);
    const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
    assert.deepEqual(cols("byo_slot_limits"),
      ["user_id", "brain_slot", "monthly_usd_cap", "monthly_token_cap", "max_per_minute", "updated_at"]);
    assert.deepEqual(cols("byo_usage_monthly"),
      ["user_id", "brain_slot", "month", "tokens_in", "tokens_out", "cost_usd", "calls", "updated_at"]);
    db.prepare("INSERT INTO byo_slot_limits (user_id, brain_slot, monthly_usd_cap) VALUES ('u','conscious',5)").run();
    assert.throws(() => db.prepare("INSERT INTO byo_slot_limits (user_id, brain_slot) VALUES ('u','conscious')").run(), /UNIQUE/);
    down(db);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE 'byo_%'").get().n, 0);
  });
});
