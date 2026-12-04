// BYO spending controls are kept in the database (migration 529) and the
// monthly budget cap is enforced by the real router, not just displayed.
//
// Before: budgets, rate limits and usage lived only in _concordSTATE, so a
// restart dropped every cap; and nothing on the call path ever ran
// budget_check or recorded usage, so a cap never stopped a call.
//
// "Restart" here = replacing globalThis._concordSTATE with a fresh object,
// which is all a process restart does to these controls; the db survives.

import { describe, it, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import { setKey } from "../lib/byo-keys.js";
import { up as up170 } from "../migrations/170_byo_brain_overrides.js";
import { up as up525 } from "../migrations/525_ai_cost_controls.js";
import { up as up527 } from "../migrations/527_byok_any_provider.js";
import { up as up529 } from "../migrations/529_byo_slot_limits.js";
import { brainChat } from "../lib/byo-router.js";
import { consumeRateLimitToken } from "../lib/byo-rate-limit.js";
import registerByoKeysMacros, { checkSpendAlerts } from "../domains/byo-keys.js";
import { byoFallbackNotice } from "../lib/byo-keys.js";

const ORIGINAL_FETCH = globalThis.fetch;
let fetchCalls = 0; // calls to the user's provider (not to Concord's free brain)
let freeBrainCalls = 0;

const ACTIONS = new Map();
registerByoKeysMacros((d, n, fn) => ACTIONS.set(n, fn));
const call = (name, ctx, input = {}) => ACTIONS.get(name)(ctx, input);

function setup() {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE dtus (id TEXT PRIMARY KEY, title TEXT, content TEXT);");
  up170(db);
  up525(db); // the free brain's daily allowance, used when the budget cap sends a call there
  up527(db);
  up529(db);
  return db;
}
const restart = () => { globalThis._concordSTATE = {}; };

beforeEach(() => {
  restart();
  process.env.JWT_SECRET = "test-jwt-secret-for-byo-limits-persisted";
  fetchCalls = 0;
  freeBrainCalls = 0;
  globalThis.fetch = async (url) => {
    if (String(url).includes("/api/chat")) {
      // Concord's free brain (Ollama).
      freeBrainCalls++;
      return new Response(JSON.stringify({ model: "free-brain", message: { role: "assistant", content: "free brain answer" }, done: true, prompt_eval_count: 3, eval_count: 4 }), { status: 200 });
    }
    fetchCalls++;
    return new Response(JSON.stringify({
      choices: [{ message: { role: "assistant", content: "hello" } }],
      usage: { prompt_tokens: 80, completion_tokens: 40 },
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
});
after(() => { globalThis.fetch = ORIGINAL_FETCH; });

const msgs = [{ role: "user", content: "hi" }];

describe("BYO monthly budget cap is enforced by the router", () => {
  it("records each call's usage; once the cap is reached the key is not used and the free brain answers", async () => {
    const db = setup();
    const ctx = { actor: { userId: "u1" }, db };
    await setKey(db, "u1", { slot: "conscious", provider: "openai", modelId: "gpt-4o", apiKey: "sk-test-0000000000000000" });
    fetchCalls = 0; // setKey checks the key with one provider call before saving it
    assert.equal((await call("set_budget", ctx, { slot: "conscious", monthlyTokenCap: 100 })).ok, true);

    const first = await brainChat({ db, userId: "u1", slot: "conscious", messages: msgs, brainMode: "high_power" });
    assert.equal(first.ok, true);
    assert.equal(fetchCalls, 1);

    const row = db.prepare("SELECT tokens_in, tokens_out, calls FROM byo_usage_monthly WHERE user_id='u1' AND brain_slot='conscious'").get();
    assert.deepEqual({ ...row }, { tokens_in: 80, tokens_out: 40, calls: 1 });

    const second = await brainChat({ db, userId: "u1", slot: "conscious", messages: msgs, brainMode: "high_power" });
    assert.equal(fetchCalls, 1, "a call over the cap must never reach the provider");
    assert.equal(freeBrainCalls, 1, "the free brain answered instead");
    assert.equal(second.ok, true);
    assert.equal(second.text, "free brain answer");
    assert.equal(second.provider, "concord_default", "labelled as Concord's brain, not the user's provider");
    assert.deepEqual(second.byoFallback, { provider: "openai", error: "byo_budget_exceeded", budgetReason: "token_cap_exceeded" });
    const usage = db.prepare("SELECT calls FROM byo_usage_monthly WHERE user_id='u1' AND brain_slot='conscious'").get();
    assert.equal(usage.calls, 1, "the free-brain answer is not counted against the user's key");
  });

  it("the chat notice says the budget was reached, not that the key failed", () => {
    const n = byoFallbackNotice({ provider: "openai", error: "byo_budget_exceeded", budgetReason: "usd_cap_exceeded" });
    assert.equal(n.error, "byo_budget_exceeded");
    assert.match(n.message, /reached the dollar budget you set for your OpenAI key/);
    assert.match(n.message, /free brain answered instead/);
    assert.doesNotMatch(n.message, /didn't work/);
  });

  it("a slot with no budget is not limited", async () => {
    const db = setup();
    await setKey(db, "u1", { slot: "conscious", provider: "openai", modelId: "gpt-4o", apiKey: "sk-test-0000000000000000" });
    fetchCalls = 0; // setKey checks the key with one provider call before saving it
    for (let i = 0; i < 3; i++) {
      assert.equal((await brainChat({ db, userId: "u1", slot: "conscious", messages: msgs, brainMode: "high_power" })).ok, true);
    }
    assert.equal(fetchCalls, 3);
  });
});

describe("BYO caps survive a restart", () => {
  it("the budget and its month's usage are still there and still enforced", async () => {
    const db = setup();
    const ctx = { actor: { userId: "u1" }, db };
    await setKey(db, "u1", { slot: "conscious", provider: "openai", modelId: "gpt-4o", apiKey: "sk-test-0000000000000000" });
    fetchCalls = 0; // setKey checks the key with one provider call before saving it
    await call("set_budget", ctx, { slot: "conscious", monthlyTokenCap: 100 });
    await brainChat({ db, userId: "u1", slot: "conscious", messages: msgs, brainMode: "high_power" });

    restart();

    const st = await call("budget_status", ctx);
    const slot = st.result.slots.find((s) => s.slot === "conscious");
    assert.equal(slot.budget.monthlyTokenCap, 100);
    assert.equal(slot.spentTokens, 120);
    assert.equal(slot.exceeded, true);
    assert.equal((await call("budget_check", ctx, { slot: "conscious" })).result.allowed, false);

    const r = await brainChat({ db, userId: "u1", slot: "conscious", messages: msgs, brainMode: "high_power" });
    assert.equal(r.byoFallback?.error, "byo_budget_exceeded");
    assert.equal(fetchCalls, 1);
  });

  it("the requests-per-minute limit is rebuilt from the saved setting", async () => {
    const db = setup();
    const ctx = { actor: { userId: "u1" }, db };
    assert.equal((await call("rate_limit_set", ctx, { slot: "utility", maxPerMinute: 2 })).ok, true);

    restart();

    assert.equal((await call("rate_limit_status", ctx)).result.slots[0]?.maxPerMinute, 2);
    restart();
    const now = Date.now();
    assert.equal(consumeRateLimitToken("u1", "utility", now, db).allowed, true);
    assert.equal(consumeRateLimitToken("u1", "utility", now, db).allowed, true);
    assert.equal(consumeRateLimitToken("u1", "utility", now, db).allowed, false);

    await call("rate_limit_set", ctx, { slot: "utility", maxPerMinute: null });
    restart();
    assert.equal(consumeRateLimitToken("u1", "utility", now, db).reason, "no_limit_set");
  });

  it("the spend-alert sweep reads the saved budgets", async () => {
    const db = setup();
    const ctx = { actor: { userId: "u1" }, db };
    await call("set_budget", ctx, { slot: "repair", monthlyTokenCap: 1000 });
    await call("record_usage", ctx, { slot: "repair", provider: "openai", tokensIn: 900, tokensOut: 0 });

    restart();

    const r = checkSpendAlerts(db);
    assert.equal(r.ok, true);
    assert.equal(r.fired.length, 1);
    assert.equal(r.fired[0].threshold, 0.8);
    assert.equal(r.fired[0].userId, "u1");
  });

  it("clearing a budget removes it from the database", async () => {
    const db = setup();
    const ctx = { actor: { userId: "u1" }, db };
    await call("set_budget", ctx, { slot: "vision", monthlyUsdCap: 5 });
    await call("set_budget", ctx, { slot: "vision", monthlyUsdCap: null, monthlyTokenCap: null });
    assert.equal(db.prepare("SELECT COUNT(*) n FROM byo_slot_limits").get().n, 0);
  });
});
