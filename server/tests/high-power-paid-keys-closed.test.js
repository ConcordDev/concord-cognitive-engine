// High Power fails closed (2026-12-03). A user with no key of their own must
// never reach Concord's paid platform keys (Groq, Mistral, Gemini), whatever
// their brain_mode, and the free-cloud keys only open for allowlisted accounts.
// Real brainChat dispatch path; the network is a recording fetch stub, so the
// test sees every outbound URL and Authorization header without sending one.
import { describe, it, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import { up as upMig170 } from "../migrations/170_byo_brain_overrides.js";
import { up as upMig397 } from "../migrations/397_brain_mode.js";
import { brainChat, resolveDispatchTarget } from "../lib/byo-router.js";
import { platformProviderChat, platformProviderConfigured } from "../lib/platform-providers.js";
import { freeCloudProviderChat } from "../lib/free-cloud-router-extended.js";
import { pickFreeCloudProvider, freeCloudCandidates } from "../lib/free-cloud-router.js";
import { cloudChatAvailable } from "../lib/llm-cloud-fallback.js";

const ORIGINAL_ENV = { ...process.env };
const ORIGINAL_FETCH = globalThis.fetch;
const PAID = { groq: "platform-groq-PAID-0001", mistral: "platform-mistral-PAID-0002", google: "platform-google-PAID-0003" };
const SLOTS = ["conscious", "subconscious", "utility", "repair", "vision"];
let sent;

function recordFetch() {
  sent = [];
  globalThis.fetch = async (url, init = {}) => {
    const h = init.headers || {};
    sent.push(`${String(url)} ${JSON.stringify(h)}`);
    throw new Error("network disabled in test");
  };
}
const touchedPaidKey = () => sent.filter((s) => Object.values(PAID).some((k) => s.includes(k)));

function db() {
  const d = new Database(":memory:");
  d.exec("CREATE TABLE dtus (id TEXT PRIMARY KEY, title TEXT, content TEXT); CREATE TABLE users (id TEXT PRIMARY KEY);");
  upMig170(d); upMig397(d);
  d.prepare("INSERT INTO users (id, brain_mode) VALUES ('keyless', 'high_power')").run();
  return d;
}

beforeEach(() => {
  for (const k of Object.keys(process.env)) if (k.startsWith("CONCORD_PLATFORM_") || k === "CONCORD_HIGH_POWER_ALLOWLIST") delete process.env[k];
  process.env.CONCORD_PLATFORM_GROQ_API_KEY = PAID.groq;
  process.env.CONCORD_PLATFORM_MISTRAL_API_KEY = PAID.mistral;
  process.env.CONCORD_PLATFORM_GOOGLE_API_KEY = PAID.google;
  // The same paid credentials also sit in the free-cloud env slots.
  process.env.GROQ_API_KEY = PAID.groq;
  process.env.MISTRAL_API_KEY = PAID.mistral;
  for (const k of ["OPENROUTER_API_KEY", "CEREBRAS_API_KEY", "GEMINI_API_KEY", "CLOUDFLARE_API_TOKEN"]) delete process.env[k];
  globalThis._concordSTATE = {};
  recordFetch();
});
after(() => { globalThis.fetch = ORIGINAL_FETCH; process.env = { ...ORIGINAL_ENV }; });

describe("High Power without a key of your own never spends Concord's paid keys", () => {
  it("allowlist unset: a keyless high_power account stays on Concord's own brain for every slot", async () => {
    const d = db();
    for (const slot of SLOTS) {
      const r = await brainChat({ db: d, userId: "keyless", slot, messages: [{ role: "user", content: "hi" }], opts: { timeoutMs: 200 } });
      assert.equal(r.provider, "concord_default", slot);
      assert.equal(resolveDispatchTarget(d, "keyless", slot), "local", slot);
    }
    assert.deepEqual(touchedPaidKey(), [], "no request carried a paid platform key");
  });

  it("even allowlisted, a paid platform key is closed until the operator declares it free tier", async () => {
    process.env.CONCORD_HIGH_POWER_ALLOWLIST = "keyless";
    const d = db();
    for (const slot of SLOTS) await brainChat({ db: d, userId: "keyless", slot, messages: [{ role: "user", content: "hi" }], opts: { timeoutMs: 200 } });
    assert.deepEqual(touchedPaidKey(), []);
    for (const slot of SLOTS) assert.equal(platformProviderConfigured(slot), false, slot);
    const direct = await platformProviderChat({ userId: "keyless", slot: "utility", messages: [{ role: "user", content: "hi" }] });
    assert.deepEqual([direct.ok, direct.error], [false, "platform_key_paid_closed"]);
  });

  it("the free-cloud chain skips a key that is the same credential as a paid platform key", () => {
    process.env.CONCORD_HIGH_POWER_ALLOWLIST = "keyless";
    assert.equal(pickFreeCloudProvider({ userId: "keyless", slot: "conscious" }), null);
    assert.deepEqual(freeCloudCandidates({ userId: "keyless", slot: "conscious" }), []);
  });

  it("a caller that passes no user (the server.js call sites today) is refused, never served", async () => {
    process.env.CONCORD_HIGH_POWER_ALLOWLIST = "*";
    process.env.CONCORD_PLATFORM_FREE_TIER_PROVIDERS = "groq";
    const r = await platformProviderChat({ slot: "utility", messages: [{ role: "user", content: "hi" }] });
    assert.deepEqual([r.ok, r.error], [false, "high_power_not_allowed"]);
    const fc = await freeCloudProviderChat({ slot: "conscious", messages: [{ role: "user", content: "hi" }] });
    assert.deepEqual([fc.ok, fc.error], [false, "high_power_not_allowed"]);
    assert.deepEqual(touchedPaidKey(), []);
  });

  it("free-cloud keys of their own are closed to an account off the allowlist", () => {
    process.env.GROQ_API_KEY = "a-separate-free-tier-key";
    assert.equal(pickFreeCloudProvider({ userId: "keyless", slot: "conscious" }), null);
    assert.equal(cloudChatAvailable({ db: null, actor: { userId: "keyless", brainMode: "high_power" } }), false);
    process.env.CONCORD_HIGH_POWER_ALLOWLIST = "keyless";
    assert.equal(pickFreeCloudProvider({ userId: "keyless", slot: "conscious" })?.provider, "groq");
    assert.equal(pickFreeCloudProvider({ userId: "someone-else", slot: "conscious" }), null);
  });

  it("only an explicit opt-in (allowlisted account + key declared free tier) opens the platform path", async () => {
    process.env.CONCORD_HIGH_POWER_ALLOWLIST = "keyless";
    process.env.CONCORD_PLATFORM_FREE_TIER_PROVIDERS = "groq";
    assert.equal(platformProviderConfigured("utility"), true);
    assert.equal(platformProviderConfigured("subconscious"), false, "mistral is still paid");
    await platformProviderChat({ userId: "keyless", slot: "utility", messages: [{ role: "user", content: "hi" }] });
    assert.equal(sent.filter((s) => s.includes(PAID.groq)).length, 1);
  });
});
