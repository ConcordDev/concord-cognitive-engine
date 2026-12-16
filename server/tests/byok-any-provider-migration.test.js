// Migration 527 widens user_brain_overrides.provider to every provider
// lib/byo-providers.js can call and adds base_url. It rebuilds the table, so
// these tests pin that every existing row and column (including a key_id
// column from migration 526, when present) survives byte for byte.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import { up as up170 } from "../migrations/170_byo_brain_overrides.js";
import { up as up527, BYO_PROVIDER_IDS } from "../migrations/527_byok_any_provider.js";
import { runMigrations } from "../migrate.js";

function fresh({ withKeyId = false } = {}) {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE dtus (id TEXT PRIMARY KEY)");
  up170(db);
  if (withKeyId) db.exec("ALTER TABLE user_brain_overrides ADD COLUMN key_id TEXT NOT NULL DEFAULT 'jwt'");
  return db;
}
const insert = (db, user, slot, provider, blob = null) => db.prepare(
  "INSERT INTO user_brain_overrides (user_id, brain_slot, provider, model_id, encrypted_key, key_preview) VALUES (?, ?, ?, ?, ?, ?)",
).run(user, slot, provider, "m-1", blob, "sk-a…wxyz");

describe("migration 527: BYOK for any provider", () => {
  it("before 527 a new provider cannot be saved; after it, every listed provider can", () => {
    const db = fresh();
    assert.throws(() => insert(db, "u1", "conscious", "deepseek"), /CHECK constraint failed/);
    up527(db);
    let i = 0;
    for (const p of BYO_PROVIDER_IDS) insert(db, `u${i++}`, "utility", p);
    assert.throws(() => insert(db, "uX", "utility", "not_a_provider"), /CHECK constraint failed/);
  });

  it("keeps every row and column exactly, including key_id and the encrypted blob", () => {
    const db = fresh({ withKeyId: true });
    const blob = Buffer.from([0x42, 0x59, 0x4f, 0x76, 0x33, 0x00, 0xff, 0x10]);
    insert(db, "u1", "conscious", "anthropic", blob);
    insert(db, "u2", "vision", "openai", blob);
    db.prepare("UPDATE user_brain_overrides SET key_id = 'k2026a', active = 0, last_used_at = 99 WHERE user_id = 'u2'").run();
    const before = db.prepare("SELECT * FROM user_brain_overrides ORDER BY user_id").all();
    up527(db);
    const after = db.prepare("SELECT * FROM user_brain_overrides ORDER BY user_id").all();
    assert.equal(after.length, 2);
    for (let i = 0; i < before.length; i++) {
      assert.deepEqual({ ...after[i], base_url: undefined }, { ...before[i], base_url: undefined });
      assert.equal(after[i].base_url, null);
      assert.ok(Buffer.compare(after[i].encrypted_key, blob) === 0);
    }
    const idx = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='user_brain_overrides'").all().map((r) => r.name);
    assert.ok(idx.includes("idx_byo_user") && idx.includes("idx_byo_provider"), "indexes recreated");
    assert.throws(() => insert(db, "u1", "conscious", "openai"), /UNIQUE|PRIMARY KEY/, "primary key kept");
  });

  it("is idempotent and a no-op when migration 170 never ran", () => {
    const db = fresh();
    insert(db, "u1", "conscious", "google");
    up527(db); up527(db);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM user_brain_overrides").get().n, 1);
    const empty = new Database(":memory:");
    up527(empty);
    assert.equal(empty.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name='user_brain_overrides'").get().n, 0);
  });

  it("applies cleanly in the full migration chain", async () => {
    const db = new Database(":memory:");
    await runMigrations(db);
    const cols = db.prepare("PRAGMA table_info(user_brain_overrides)").all().map((c) => c.name);
    assert.ok(cols.includes("base_url"));
    insert(db, "u1", "conscious", "custom_openai");
  });
});
