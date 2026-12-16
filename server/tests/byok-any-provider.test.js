// BYOK for any provider, through the real setKey / brainChat path:
//   - a key is checked with one real provider call before it is saved;
//   - the new providers call their documented endpoints;
//   - a user-supplied base URL can never reach a private address;
//   - a saved key is only sent where it was saved for;
//   - user A's key is never used for user B;
//   - a failed key falls back only to the capped free conscious brain.
// The network is a stub; key strings are built at runtime and are not real.
import { describe, it, beforeEach, after } from "node:test";
import dns from "node:dns/promises";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import { up as up170 } from "../migrations/170_byo_brain_overrides.js";
import { up as up397 } from "../migrations/397_brain_mode.js";
import { up as up525 } from "../migrations/525_ai_cost_controls.js";
import { up as up527 } from "../migrations/527_byok_any_provider.js";
import { setKey, rotateKey, removeKey, listOverrides, byoFallbackNotice } from "../lib/byo-keys.js";
import { setSetting } from "../lib/ai-cost-settings.js";
import { __setPinnedDispatcherFactory } from "../lib/ssrf-guard.js";

const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_ENV = { ...process.env };
process.env.BRAIN_CONSCIOUS_URL = "http://fake-ollama-byok:11434";
delete process.env.BRAIN_CONSCIOUS_URLS;
const { brainChat } = await import("../lib/byo-router.js");

const key = (tag) => ["sk", tag, "Zq7".repeat(10)].join("-");
const PUBLIC_BASE = "https://93.184.216.34/v1";

let calls;
let replies; // host substring -> status
function stubFetch() {
  calls = [];
  replies = {};
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const headers = new Headers(init.headers || {});
    calls.push({ url: u, auth: headers.get("authorization"), apiKeyHeader: headers.get("api-key"), body: init.body });
    if (u.includes("fake-ollama-byok")) {
      return new Response(JSON.stringify({ message: { content: "free brain answer" }, prompt_eval_count: 3, eval_count: 4 }), { status: 200 });
    }
    const hit = Object.keys(replies).find((h) => u.includes(h));
    const status = hit ? replies[hit] : 200;
    if (status !== 200) {
      // A provider error body that echoes the key back, as some providers do.
      return new Response(JSON.stringify({ error: { message: `Incorrect API key provided: ${headers.get("authorization")}` } }), { status });
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: "provider answer" } }], usage: { prompt_tokens: 5, completion_tokens: 2 } }), { status: 200 });
  };
}
const providerCalls = () => calls.filter((c) => !c.url.includes("fake-ollama-byok"));

function setup() {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE dtus (id TEXT PRIMARY KEY); CREATE TABLE users (id TEXT PRIMARY KEY);");
  up170(db); up397(db); up525(db); up527(db);
  for (const u of ["A", "B"]) db.prepare("INSERT INTO users (id, brain_mode) VALUES (?, 'high_power')").run(u);
  return db;
}

beforeEach(() => {
  globalThis._concordSTATE = {};
  process.env.JWT_SECRET = "byok-any-provider-test-secret-0123456789abcdef";
  for (const k of ["CONCORD_PLATFORM_GROQ_API_KEY", "CONCORD_PLATFORM_GOOGLE_API_KEY", "CONCORD_PLATFORM_MISTRAL_API_KEY",
    "CONCORD_HIGH_POWER_ALLOWLIST", "CONCORD_PLATFORM_FREE_TIER_PROVIDERS", "CONCORD_PLATFORM_PROVIDER_CONSCIOUS"]) delete process.env[k];
  __setPinnedDispatcherFactory(() => ({}));
  stubFetch();
});
after(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  process.env = { ...ORIGINAL_ENV };
  __setPinnedDispatcherFactory(null);
});

describe("validate before save", () => {
  it("a key the provider rejects is not saved, and the error carries no key or body", async () => {
    const db = setup();
    replies["api.deepseek.com"] = 401;
    const k = key("bad");
    const r = await setKey(db, "A", { slot: "conscious", provider: "deepseek", apiKey: k });
    assert.deepEqual(r, { ok: false, reason: "key_validation_failed", error: "deepseek_401" });
    assert.equal(listOverrides(db, "A").length, 0);
    assert.equal(providerCalls().length, 1, "exactly one validation call");
  });

  it("a good key is saved encrypted with a masked preview, never in plain text", async () => {
    const db = setup();
    const k = key("good");
    const r = await setKey(db, "A", { slot: "conscious", provider: "deepseek", apiKey: k });
    assert.equal(r.ok, true);
    assert.equal(r.preview, `${k.slice(0, 4)}…${k.slice(-4)}`);
    const dump = JSON.stringify(db.prepare("SELECT * FROM user_brain_overrides").all());
    assert.ok(!dump.includes(k));
    assert.ok(!JSON.stringify(listOverrides(db, "A")).includes(k));
  });

  it("rotate: a rejected new key leaves the old one in place; a good one replaces it", async () => {
    const db = setup();
    const k1 = key("one"); const k2 = key("two"); const k3 = key("three");
    assert.equal((await setKey(db, "A", { slot: "utility", provider: "together", apiKey: k1 })).ok, true);
    replies["api.together.xyz"] = 401;
    assert.equal((await rotateKey(db, "A", "utility", k2)).reason, "key_validation_failed");
    assert.equal(listOverrides(db, "A")[0].key_preview, `${k1.slice(0, 4)}…${k1.slice(-4)}`);
    replies["api.together.xyz"] = 200;
    assert.equal((await rotateKey(db, "A", "utility", k3)).ok, true);
    assert.equal(listOverrides(db, "A")[0].key_preview, `${k3.slice(0, 4)}…${k3.slice(-4)}`);
    calls.length = 0;
    await brainChat({ db, userId: "A", slot: "utility", messages: [{ role: "user", content: "hi" }] });
    assert.equal(providerCalls()[0].auth, `Bearer ${k3}`);
    assert.deepEqual(removeKey(db, "A", "utility"), { ok: true, deleted: 1 });
    assert.equal(listOverrides(db, "A").length, 0);
  });
});

describe("new providers call their documented endpoints", () => {
  const cases = [
    ["together", "https://api.together.xyz/v1/chat/completions"],
    ["deepseek", "https://api.deepseek.com/chat/completions"],
    ["cohere", "https://api.cohere.ai/compatibility/v1/chat/completions"],
    ["groq", "https://api.groq.com/openai/v1/chat/completions"],
    ["mistral", "https://api.mistral.ai/v1/chat/completions"],
  ];
  for (const [provider, url] of cases) {
    it(provider, async () => {
      const db = setup();
      const k = key(provider.slice(0, 3));
      assert.equal((await setKey(db, "A", { slot: "conscious", provider, apiKey: k })).ok, true);
      calls.length = 0;
      const r = await brainChat({ db, userId: "A", slot: "conscious", messages: [{ role: "user", content: "hi" }] });
      assert.equal(r.ok, true);
      assert.equal(r.provider, provider);
      assert.equal(providerCalls()[0].url, url);
      assert.equal(providerCalls()[0].auth, `Bearer ${k}`);
    });
  }

  it("azure_openai: Azure hosts only, api-key header, the resource's /openai/v1 path", async (t) => {
    const db = setup();
    const k = key("az");
    const bad = await setKey(db, "A", { slot: "conscious", provider: "azure_openai", modelId: "gpt-4o", apiKey: k, baseUrl: PUBLIC_BASE });
    assert.equal(bad.reason, "base_url_not_azure");
    // Resolve the Azure name to a public address without real DNS.
    t.mock.method(dns, "lookup", async () => [{ address: "93.184.216.34", family: 4 }]);
    const r = await setKey(db, "A", { slot: "conscious", provider: "azure_openai", modelId: "my-gpt4o-deployment", apiKey: k, baseUrl: "https://myres.openai.azure.com" });
    assert.equal(r.ok, true);
    calls.length = 0;
    await brainChat({ db, userId: "A", slot: "conscious", messages: [{ role: "user", content: "hi" }] });
    const c = providerCalls()[0];
    assert.equal(c.url, "https://myres.openai.azure.com/openai/v1/chat/completions");
    assert.equal(c.apiKeyHeader, k);
    assert.equal(c.auth, null);
    assert.equal(JSON.parse(c.body).model, "my-gpt4o-deployment");
  });

  it("a base URL whose name resolves to a private address is refused (DNS rebinding shape)", async (t) => {
    const db = setup();
    t.mock.method(dns, "lookup", async () => [{ address: "93.184.216.34", family: 4 }, { address: "10.1.2.3", family: 4 }]);
    const r = await setKey(db, "A", { slot: "conscious", provider: "custom_openai", modelId: "m", apiKey: key("rb"), baseUrl: "https://models.example.net/v1" });
    assert.equal(r.reason, "base_url_blocked");
    assert.equal(calls.length, 0);
  });

  it("custom_openai goes to <base>/chat/completions through the pinned, guarded fetch", async () => {
    const db = setup();
    const k = key("cu");
    const r = await setKey(db, "A", { slot: "conscious", provider: "custom_openai", modelId: "my-model", apiKey: k, baseUrl: `${PUBLIC_BASE}/` });
    assert.equal(r.ok, true);
    assert.equal(r.baseUrl, PUBLIC_BASE);
    calls.length = 0;
    const out = await brainChat({ db, userId: "A", slot: "conscious", messages: [{ role: "user", content: "hi" }] });
    assert.equal(out.text, "provider answer");
    assert.equal(providerCalls()[0].url, `${PUBLIC_BASE}/chat/completions`);
    assert.equal(providerCalls()[0].auth, `Bearer ${k}`);
  });

  it("local_openai (Ollama / LM Studio) may be saved without a key and sends no Authorization", async () => {
    const db = setup();
    const r = await setKey(db, "A", { slot: "utility", provider: "local_openai", modelId: "llama3.1:8b", baseUrl: PUBLIC_BASE });
    assert.equal(r.ok, true);
    calls.length = 0;
    await brainChat({ db, userId: "A", slot: "utility", messages: [{ role: "user", content: "hi" }] });
    assert.equal(providerCalls()[0].auth, null);
  });

  it("endpoint providers need a model name", async () => {
    const db = setup();
    assert.equal((await setKey(db, "A", { slot: "conscious", provider: "custom_openai", apiKey: key("x"), baseUrl: PUBLIC_BASE })).reason, "model_required");
  });
});

describe("SSRF guard on user base URLs", () => {
  const blocked = [
    ["http://93.184.216.34/v1", "base_url_must_be_https"],
    ["https://127.0.0.1/v1", "base_url_blocked"],
    ["https://localhost:11434/v1", "base_url_blocked"],
    ["https://10.0.0.5/v1", "base_url_blocked"],
    ["https://192.168.1.20/v1", "base_url_blocked"],
    ["https://169.254.169.254/latest", "base_url_blocked"],
    ["https://[::1]/v1", "base_url_blocked"],
    ["https://user:pw@93.184.216.34/v1", "base_url_has_credentials"],
    ["https://93.184.216.34/v1?key=abc", "base_url_has_query"],
    ["file:///etc/passwd", "base_url_must_be_https"],
  ];
  for (const [url, reason] of blocked) {
    it(`refuses ${url}`, async () => {
      const db = setup();
      const r = await setKey(db, "A", { slot: "conscious", provider: "custom_openai", modelId: "m", apiKey: key("s"), baseUrl: url });
      assert.equal(r.reason, reason);
      assert.equal(calls.length, 0, "no request of any kind");
      assert.equal(listOverrides(db, "A").length, 0);
    });
  }

  it("a row edited to a private base URL is still refused at call time", async () => {
    const db = setup();
    await setKey(db, "A", { slot: "conscious", provider: "custom_openai", modelId: "m", apiKey: key("s"), baseUrl: PUBLIC_BASE });
    db.prepare("UPDATE user_brain_overrides SET base_url = 'https://169.254.169.254' WHERE user_id = 'A'").run();
    calls.length = 0;
    const r = await brainChat({ db, userId: "A", slot: "conscious", messages: [{ role: "user", content: "hi" }] });
    assert.equal(providerCalls().length, 0);
    assert.equal(r.byoFallback.error, "custom_openai_base_url_blocked");
  });
});

describe("a saved key only goes where it was saved for", () => {
  it("changing provider or endpoint without a new key is refused before any request", async () => {
    const db = setup();
    await setKey(db, "A", { slot: "conscious", provider: "custom_openai", modelId: "m", apiKey: key("s"), baseUrl: PUBLIC_BASE });
    calls.length = 0;
    assert.equal((await setKey(db, "A", { slot: "conscious", provider: "deepseek" })).reason, "api_key_required");
    assert.equal((await setKey(db, "A", { slot: "conscious", provider: "custom_openai", modelId: "m", baseUrl: "https://1.1.1.1/v1" })).reason, "api_key_required");
    assert.equal(calls.length, 0);
    // A model change on the same provider and endpoint keeps the key.
    assert.equal((await setKey(db, "A", { slot: "conscious", provider: "custom_openai", modelId: "m2" })).ok, true);
  });
});

describe("isolation and fallback", () => {
  it("user B never uses user A's key, even with A's ciphertext copied into B's row", async () => {
    const db = setup();
    const kA = key("alice");
    await setKey(db, "A", { slot: "conscious", provider: "deepseek", apiKey: kA });
    calls.length = 0;
    await brainChat({ db, userId: "B", slot: "conscious", messages: [{ role: "user", content: "hi" }] });
    assert.ok(!calls.some((c) => c.auth?.includes(kA)), "B has no override: A's key is not used");

    const blob = db.prepare("SELECT encrypted_key FROM user_brain_overrides WHERE user_id = 'A'").get().encrypted_key;
    db.prepare("INSERT INTO user_brain_overrides (user_id, brain_slot, provider, encrypted_key) VALUES ('B', 'conscious', 'deepseek', ?)").run(blob);
    calls.length = 0;
    const r = await brainChat({ db, userId: "B", slot: "conscious", messages: [{ role: "user", content: "hi" }] });
    assert.equal(providerCalls().length, 0, "A's ciphertext does not open under B");
    assert.equal(r.byoFallback.error, "key_undecryptable");
  });

  it("a failing key falls back only to the free conscious brain, not to platform keys", async () => {
    process.env.CONCORD_HIGH_POWER_ALLOWLIST = "A";
    process.env.CONCORD_PLATFORM_FREE_TIER_PROVIDERS = "groq";
    process.env.CONCORD_PLATFORM_GROQ_API_KEY = "operator-platform-key-not-real";
    const db = setup();
    await setKey(db, "A", { slot: "utility", provider: "deepseek", apiKey: key("rev") });
    replies["api.deepseek.com"] = 401; // revoked after saving
    calls.length = 0;
    const r = await brainChat({ db, userId: "A", slot: "utility", messages: [{ role: "user", content: "hi" }] });
    assert.equal(r.ok, true);
    assert.equal(r.provider, "concord_default");
    assert.equal(r.text, "free brain answer");
    assert.deepEqual(r.byoFallback, { provider: "deepseek", error: "deepseek_401" });
    assert.deepEqual(calls.map((c) => new URL(c.url).hostname), ["api.deepseek.com", "fake-ollama-byok"]);
    assert.ok(!calls.some((c) => c.url.includes("groq.com")), "operator's platform key not used");
  });

  it("the fallback respects the free-brain cap: at 0, no model call and a refusal", async () => {
    const db = setup();
    await setKey(db, "A", { slot: "conscious", provider: "deepseek", apiKey: key("cap") });
    setSetting(db, "conscious_free.platform_daily_calls", 0);
    replies["api.deepseek.com"] = 401;
    calls.length = 0;
    const r = await brainChat({ db, userId: "A", slot: "conscious", messages: [{ role: "user", content: "hi" }] });
    assert.equal(r.ok, false);
    assert.equal(r.error, "free_brain_platform_limit");
    assert.ok(!calls.some((c) => c.url.includes("fake-ollama-byok")));
  });
});

describe("a failing key is not silent", () => {
  async function healthList(db, userId) {
    const { default: registerByoKeysMacros } = await import("../domains/byo-keys.js");
    const m = new Map();
    registerByoKeysMacros((d, n, fn) => m.set(`${d}.${n}`, fn));
    const r = await m.get("byo_keys.health_list")({ db, actor: { userId } }, {});
    return r.result.rows;
  }

  it("a real call that falls back marks the key as failing on the keys page, with a safe error", async () => {
    const db = setup();
    await setKey(db, "A", { slot: "utility", provider: "deepseek", apiKey: key("hl") });
    replies["api.deepseek.com"] = 401;
    const r = await brainChat({ db, userId: "A", slot: "utility", messages: [{ role: "user", content: "hi" }] });
    assert.deepEqual(r.byoFallback, { provider: "deepseek", error: "deepseek_401" });
    const row = (await healthList(db, "A")).find((x) => x.slot === "utility");
    assert.equal(row.status, "error");
    assert.equal(row.lastError, "deepseek_401");
    assert.ok(!JSON.stringify(row).includes(key("hl")), "the key never reaches the health record");
  });

  it("a later successful call clears it", async () => {
    const db = setup();
    await setKey(db, "A", { slot: "utility", provider: "deepseek", apiKey: key("ok") });
    replies["api.deepseek.com"] = 401;
    await brainChat({ db, userId: "A", slot: "utility", messages: [{ role: "user", content: "hi" }] });
    delete replies["api.deepseek.com"];
    const r = await brainChat({ db, userId: "A", slot: "utility", messages: [{ role: "user", content: "hi" }] });
    assert.equal(r.byoFallback, undefined);
    const row = (await healthList(db, "A")).find((x) => x.slot === "utility");
    assert.equal(row.status, "ok");
    assert.equal(row.lastError, null);
  });
});

describe("byoFallbackNotice", () => {
  it("names the provider and reason, never the key or a provider body", () => {
    const n = byoFallbackNotice({ provider: "deepseek", error: "deepseek_401" });
    assert.equal(n.provider, "deepseek");
    assert.equal(n.error, "deepseek_401");
    assert.match(n.message, /DeepSeek key didn't work: the provider rejected the key \(deepseek_401\)/);
    assert.match(n.message, /free brain answered instead/);
    assert.match(byoFallbackNotice({ provider: "anthropic", error: "key_undecryptable" }).message, /could not be read/);
    assert.match(byoFallbackNotice({ provider: "openai", error: "openai_429: rate_limited" }).message, /rate limiting/);
    const leak = byoFallbackNotice({ provider: "openai", error: `Incorrect API key provided: ${key("leak")}` });
    assert.ok(!leak.message.includes(key("leak")));
    assert.equal(byoFallbackNotice(null), null);
    assert.equal(byoFallbackNotice({}), null);
  });
});
