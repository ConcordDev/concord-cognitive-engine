// BYOK versioned master keys (2026-12-03). Rotating the master secret must
// never silently destroy saved provider keys: each blob carries its key id,
// old keys still decrypt, new writes use the active key, a re-wrap moves old
// rows onto the active key, and a lost key is reported, not hidden. Also:
// one user's ciphertext never opens (or is used) as another user's key.
// Every "secret" and "API key" here is a test dummy.
import { describe, it, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

import { up as up170 } from "../migrations/170_byo_brain_overrides.js";
import { up as up397 } from "../migrations/397_brain_mode.js";
import { up as up526 } from "../migrations/526_byok_key_id.js";
import { up as up527 } from "../migrations/527_byok_any_provider.js";
import { encryptKey, decryptKey, encryptKeySync, decryptKeySync, keyIdOf, ciphertextVersion, byoKeyring, byoUndecryptableCounts } from "../lib/byo-crypto.js";
import { setKey, __setByoKeyValidatorForTests } from "../lib/byo-keys.js";
// These tests are about key storage and rotation, not key validation, so saving
// skips the provider call (validation is pinned in tests/byok-any-provider.test.js).
__setByoKeyValidatorForTests(async () => ({ ok: true }));
import { checkByoKeys, rewrapByoKeys } from "../lib/byo-key-rotation.js";
import { brainChat } from "../lib/byo-router.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const ORIGINAL_ENV = { ...process.env };
const ORIGINAL_FETCH = globalThis.fetch;
const JWT_A = "test-jwt-secret-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const JWT_B = "test-jwt-secret-BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
const K1 = "test-byok-master-111111111111111111111111111111";
const K2 = "test-byok-master-222222222222222222222222222222";
const ALICE_KEY = "sk-test-alice-0000000000000000";
const BOB_KEY = "sk-test-bob-1111111111111111111";
const tmp = [];

function env({ jwt = JWT_A, keys = null, active = null, legacy = null } = {}) {
  for (const k of ["CONCORD_BYOK_KEYS", "CONCORD_BYOK_ACTIVE_KEY_ID", "CONCORD_BYOK_LEGACY_JWT_SECRET"]) delete process.env[k];
  process.env.JWT_SECRET = jwt;
  if (keys) process.env.CONCORD_BYOK_KEYS = keys;
  if (active) process.env.CONCORD_BYOK_ACTIVE_KEY_ID = active;
  if (legacy) process.env.CONCORD_BYOK_LEGACY_JWT_SECRET = legacy;
}
function freshDb() {
  const d = new Database(":memory:");
  d.exec("CREATE TABLE dtus (id TEXT PRIMARY KEY, title TEXT, content TEXT); CREATE TABLE users (id TEXT PRIMARY KEY);");
  up170(d); up397(d); up527(d);
  return d;
}
const row = (d, u) => d.prepare("SELECT encrypted_key, key_id FROM user_brain_overrides WHERE user_id = ? AND brain_slot = 'conscious'").get(u);
const opens = async (d, u) => decryptKey(u, row(d, u).encrypted_key);

beforeEach(() => env());
after(() => {
  process.env = { ...ORIGINAL_ENV };
  globalThis.fetch = ORIGINAL_FETCH;
  for (const f of tmp) fs.rmSync(f, { recursive: true, force: true });
});

describe("BYOK versioned master keys", () => {
  it("keys saved before the change survive: migration 526 tags them 'jwt' and they still open under a new keyring", async () => {
    const d = freshDb();
    await setKey(d, "alice", { slot: "conscious", provider: "openai", apiKey: ALICE_KEY });
    assert.equal(ciphertextVersion(d.prepare("SELECT encrypted_key FROM user_brain_overrides WHERE user_id = 'alice'").get().encrypted_key), 2, "pre-keyring writes are unchanged (v2)");
    up526(d); up526(d);
    assert.equal(row(d, "alice").key_id, "jwt");
    env({ keys: `k1:${K1}`, active: "k1" });
    assert.equal(await opens(d, "alice"), ALICE_KEY);
    await setKey(d, "bob", { slot: "conscious", provider: "openai", apiKey: BOB_KEY });
    assert.deepEqual([ciphertextVersion(row(d, "bob").encrypted_key), keyIdOf(row(d, "bob").encrypted_key), row(d, "bob").key_id], [3, "k1", "k1"]);
    assert.equal(await opens(d, "bob"), BOB_KEY);
  });

  it("rotation k1 -> k2: old rows still open, re-wrap moves them, then k1 can be retired and JWT_SECRET rotated", async () => {
    env({ keys: `k1:${K1}`, active: "k1" });
    const d = freshDb(); up526(d);
    await setKey(d, "alice", { slot: "conscious", provider: "openai", apiKey: ALICE_KEY });
    await setKey(d, "bob", { slot: "conscious", provider: "anthropic", apiKey: BOB_KEY });
    env({ keys: `k1:${K1},k2:${K2}`, active: "k2" });
    assert.equal(await opens(d, "alice"), ALICE_KEY, "the old key still decrypts");
    assert.deepEqual(await rewrapByoKeys(d), { activeKeyId: "k2", dryRun: true, total: 2, alreadyActive: 0, rewrapped: 2, undecryptable: 0 });
    assert.equal(row(d, "alice").key_id, "k1", "a dry run changes nothing");
    assert.equal((await rewrapByoKeys(d, { dryRun: false })).rewrapped, 2);
    assert.deepEqual([row(d, "alice").key_id, keyIdOf(row(d, "bob").encrypted_key)], ["k2", "k2"]);
    env({ jwt: JWT_B, keys: `k2:${K2}`, active: "k2" });
    assert.equal(await opens(d, "alice"), ALICE_KEY);
    assert.equal(await opens(d, "bob"), BOB_KEY);
    assert.deepEqual((await checkByoKeys(d)).undecryptable, 0);
  });

  it("a JWT_SECRET rotated without a keyring is reported, not silent, and is recovered with the legacy secret", async () => {
    const d = freshDb(); up526(d);
    await setKey(d, "alice", { slot: "conscious", provider: "openai", apiKey: ALICE_KEY });
    env({ jwt: JWT_B });
    const before = byoUndecryptableCounts().jwt || 0;
    const lost = await checkByoKeys(d);
    assert.deepEqual([lost.total, lost.opens, lost.undecryptable, lost.undecryptableByKeyId.jwt], [1, 0, 1, 1]);
    assert.ok((byoUndecryptableCounts().jwt || 0) > before, "the failure is counted");
    const blobBefore = Buffer.from(row(d, "alice").encrypted_key).toString("hex");
    env({ jwt: JWT_B, keys: `k1:${K1}`, active: "k1" });
    assert.equal((await rewrapByoKeys(d, { dryRun: false })).undecryptable, 1);
    assert.equal(Buffer.from(row(d, "alice").encrypted_key).toString("hex"), blobBefore, "an unreadable row is left exactly as it was");
    env({ jwt: JWT_B, legacy: JWT_A, keys: `k1:${K1}`, active: "k1" });
    assert.equal(await opens(d, "alice"), ALICE_KEY);
    assert.equal((await rewrapByoKeys(d, { dryRun: false })).rewrapped, 1);
    env({ jwt: JWT_B, keys: `k1:${K1}`, active: "k1" });
    assert.equal(await opens(d, "alice"), ALICE_KEY, "after the re-wrap the legacy secret is no longer needed");
  });

  it("sync and async forms read each other's v3 blobs", async () => {
    env({ keys: `k1:${K1}`, active: "k1" });
    assert.equal(decryptKeySync("alice", await encryptKey("alice", ALICE_KEY)), ALICE_KEY);
    assert.equal(await decryptKey("alice", encryptKeySync("alice", ALICE_KEY)), ALICE_KEY);
    assert.equal(keyIdOf(encryptKeySync("alice", ALICE_KEY)), "k1");
  });

  it("a malformed keyring is refused, never half-used", () => {
    for (const bad of [{ keys: `k1:${K1}` }, { keys: `k1:${K1}`, active: "k9" }, { keys: `jwt:${K1}`, active: "jwt" }, { keys: `k1:${K1},k1:${K2}`, active: "k1" }, { keys: "k1:", active: "k1" }]) {
      assert.throws(() => byoKeyring({ CONCORD_BYOK_KEYS: bad.keys, CONCORD_BYOK_ACTIVE_KEY_ID: bad.active }), (e) => e.code === "BYO_SECRET_REFUSED" && !e.message.includes(K1) && !e.message.includes(K2));
    }
  });
});

describe("one user's key never serves another user", () => {
  it("bob's ciphertext does not open as alice's, under any key version", async () => {
    for (const cfg of [{}, { keys: `k1:${K1}`, active: "k1" }]) {
      env(cfg);
      const bobBlob = await encryptKey("bob", BOB_KEY);
      assert.equal(await decryptKey("alice", bobBlob), null);
      assert.equal(decryptKeySync("alice", bobBlob), null);
    }
  });

  it("a row copied from bob into alice's account is never sent to a provider by brainChat", async () => {
    env({ keys: `k1:${K1}`, active: "k1" });
    const d = freshDb(); up526(d);
    d.prepare("INSERT INTO users (id, brain_mode) VALUES ('alice', 'high_power'), ('bob', 'high_power')").run();
    await setKey(d, "bob", { slot: "conscious", provider: "openai", apiKey: BOB_KEY });
    d.prepare("INSERT INTO user_brain_overrides (user_id, brain_slot, provider, model_id, encrypted_key) SELECT 'alice', brain_slot, provider, model_id, encrypted_key FROM user_brain_overrides WHERE user_id = 'bob'").run();
    const sent = [];
    globalThis.fetch = async (url, init = {}) => { sent.push(`${url} ${JSON.stringify(init.headers || {})} ${init.body || ""}`); throw new Error("network disabled in test"); };
    await brainChat({ db: d, userId: "alice", slot: "conscious", messages: [{ role: "user", content: "hi" }], opts: { timeoutMs: 200 } });
    assert.deepEqual(sent.filter((s) => s.includes(BOB_KEY)), [], "bob's key never left the server on alice's behalf");
    await brainChat({ db: d, userId: "bob", slot: "conscious", messages: [{ role: "user", content: "hi" }], opts: { timeoutMs: 200 } });
    assert.equal(sent.filter((s) => s.includes(BOB_KEY)).length, 1, "control: bob's own call does use his key");
  });
});

describe("scripts/byok-rotate.mjs", () => {
  it("re-wraps a real DB file and prints only counts: no key, no secret", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "byok-rot-")); tmp.push(dir);
    const file = path.join(dir, "c.db");
    const d = new Database(file);
    d.exec("CREATE TABLE dtus (id TEXT PRIMARY KEY, title TEXT, content TEXT); CREATE TABLE users (id TEXT PRIMARY KEY);");
    up170(d); up397(d); up526(d); up527(d);
    await setKey(d, "alice", { slot: "conscious", provider: "openai", apiKey: ALICE_KEY });
    d.close();
    const run = (args) => execFileSync(process.execPath, [path.join(here, "..", "scripts", "byok-rotate.mjs"), ...args], {
      env: { PATH: process.env.PATH, NODE_ENV: "test", DB_PATH: file, JWT_SECRET: JWT_A, CONCORD_BYOK_KEYS: `k1:${K1}`, CONCORD_BYOK_ACTIVE_KEY_ID: "k1" },
      encoding: "utf8",
    });
    const out = run(["rewrap", "--apply"]) + run(["check"]);
    assert.equal(JSON.parse(run(["check"])).byKeyId.k1, 1);
    for (const secret of [ALICE_KEY, JWT_A, K1]) assert.equal(out.includes(secret), false);
  });
});
