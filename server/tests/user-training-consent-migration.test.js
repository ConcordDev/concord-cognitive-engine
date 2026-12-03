// Migration 528: the consent table exists, and no existing brain_interactions
// row stays marked consented (migration 109's DEFAULT 1 was never a user's answer).
import { it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up109 } from "../migrations/109_brain_interactions.js";
import { up as up528 } from "../migrations/528_user_training_consent.js";
import { runMigrations } from "../migrate.js";

it("creates the table and clears the old default consent, idempotently", () => {
  const db = new Database(":memory:");
  up109(db);
  db.prepare("INSERT INTO brain_interactions (id, brain_id, prompt_hash, prompt_json) VALUES ('a','repair','h','{}')").run();
  assert.equal(db.prepare("SELECT train_consented c FROM brain_interactions").get().c, 1);
  up528(db); up528(db);
  assert.equal(db.prepare("SELECT train_consented c FROM brain_interactions").get().c, 0);
  db.prepare("INSERT INTO user_training_consent (user_id, choice, policy_version) VALUES ('u','yes',1)").run();
  assert.throws(() => db.prepare("INSERT INTO user_training_consent (user_id, choice, policy_version) VALUES ('v','maybe',1)").run(), /CHECK/);
});

it("applies in the full chain", async () => {
  const db = new Database(":memory:");
  await runMigrations(db);
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name='user_training_consent'").get());
});
