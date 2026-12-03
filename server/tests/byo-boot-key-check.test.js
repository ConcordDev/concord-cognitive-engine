// Startup warning for saved BYO keys that no longer open (e.g. JWT_SECRET
// changed with no keyring). Every secret and key here is a test dummy.
import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import { up as up170 } from "../migrations/170_byo_brain_overrides.js";
import { encryptKey } from "../lib/byo-crypto.js";
import { warnOnUndecryptableByoKeys } from "../lib/byo-key-rotation.js";

const ORIGINAL_ENV = { ...process.env };
const KEY = "sk-test-boot-check-0000000000000";
afterEach(() => { process.env = { ...ORIGINAL_ENV }; });

function db() {
  const d = new Database(":memory:");
  d.exec("CREATE TABLE dtus (id TEXT PRIMARY KEY, title TEXT, content TEXT);");
  up170(d);
  return d;
}
// Written directly, not through setKey, so the test never depends on the
// save-time provider check.
async function save(d, userId, slot) {
  d.prepare("INSERT INTO user_brain_overrides (user_id, brain_slot, provider, model_id, encrypted_key, active) VALUES (?, ?, 'openai', 'gpt-4o', ?, 1)")
    .run(userId, slot, await encryptKey(userId, KEY));
}
function env(jwt) {
  for (const k of ["CONCORD_BYOK_KEYS", "CONCORD_BYOK_ACTIVE_KEY_ID", "CONCORD_BYOK_LEGACY_JWT_SECRET"]) delete process.env[k];
  process.env.JWT_SECRET = jwt;
}

describe("warnOnUndecryptableByoKeys", () => {
  it("warns once with counts when saved keys no longer open, and never logs key material", async () => {
    const d = db();
    env("test-jwt-secret-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
    await save(d, "alice", "conscious");
    await save(d, "bob", "utility");
    const cipher = d.prepare("SELECT encrypted_key FROM user_brain_overrides LIMIT 1").get().encrypted_key;

    env("test-jwt-secret-BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB");
    const logs = [];
    const r = await warnOnUndecryptableByoKeys(d, (...a) => logs.push(a));
    assert.equal(r.total, 2);
    assert.equal(r.undecryptable, 2);
    assert.equal(logs.length, 1);
    assert.equal(logs[0][0], "warn");
    assert.equal(logs[0][1], "byo_keys_undecryptable");
    const logged = JSON.stringify(logs);
    for (const s of [KEY, cipher, "alice", "bob", process.env.JWT_SECRET]) {
      assert.ok(!logged.includes(s), "the warning must carry counts only");
    }
  });

  it("stays quiet when every saved key opens, and when there are none", async () => {
    const d = db();
    env("test-jwt-secret-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
    const logs = [];
    assert.equal(await warnOnUndecryptableByoKeys(d, (...a) => logs.push(a)), null);
    await save(d, "alice", "conscious");
    const r = await warnOnUndecryptableByoKeys(d, (...a) => logs.push(a));
    assert.equal(r.undecryptable, 0);
    assert.equal(logs.length, 0);
  });

  it("checks at most `limit` rows and returns null without the table", async () => {
    const d = db();
    env("test-jwt-secret-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
    for (const u of ["a", "b", "c"]) await save(d, u, "conscious");
    const r = await warnOnUndecryptableByoKeys(d, () => {}, { limit: 2 });
    assert.equal(r.total, 3);
    assert.equal(r.checked, 2);
    assert.equal(await warnOnUndecryptableByoKeys(new Database(":memory:"), () => {}), null);
  });
});
