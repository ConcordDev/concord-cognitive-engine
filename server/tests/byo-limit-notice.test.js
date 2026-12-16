// server/tests/byo-limit-notice.test.js
//
// When a limit the user set for their own key stops a call, the router's
// refusal carries a plain message with the real numbers and one next step
// (byoLimitNotice). Callers show it instead of answering with another model.

import { describe, it, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import { setKey, byoLimitNotice, BYO_LIMIT_ERRORS, __setByoKeyValidatorForTests } from "../lib/byo-keys.js";
import { up as upMig170 } from "../migrations/170_byo_brain_overrides.js";
import { up as upMig527 } from "../migrations/527_byok_any_provider.js";
import { brainChat } from "../lib/byo-router.js";
import { setRateLimit } from "../lib/byo-rate-limit.js";

__setByoKeyValidatorForTests(async () => ({ ok: true }));

const ORIGINAL_FETCH = globalThis.fetch;
let fetchCalls = 0;

beforeEach(() => {
  globalThis._concordSTATE = {};
  process.env.JWT_SECRET = "test-jwt-secret-for-byo-limit-notice";
  fetchCalls = 0;
  globalThis.fetch = async () => { fetchCalls++; throw new Error("network disabled in test"); };
});
after(() => { globalThis.fetch = ORIGINAL_FETCH; });

describe("the router's rate-limit refusal says why and what to do", () => {
  it("carries a limitNotice with the limit, the wait and the keys page", async () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE dtus (id TEXT PRIMARY KEY, title TEXT, content TEXT);");
    upMig170(db); upMig527(db);
    await setKey(db, "u1", { slot: "conscious", provider: "anthropic", apiKey: "sk-ant-fakekey-1234567890" });
    setRateLimit("u1", "conscious", 1);
    const msgs = [{ role: "user", content: "hi" }];
    await brainChat({ db, userId: "u1", slot: "conscious", messages: msgs, brainMode: "high_power" });
    const r = await brainChat({ db, userId: "u1", slot: "conscious", messages: msgs, brainMode: "high_power" });
    assert.equal(r.error, "rate_limited");
    assert.equal(fetchCalls, 1, "the refused call never reached the provider");
    assert.ok(r.limitNotice, "the refusal carries a notice");
    assert.equal(r.limitNotice.error, "rate_limited");
    assert.equal(r.limitNotice.provider, "anthropic");
    assert.match(r.limitNotice.message, /over the 1 request a minute you set for your Anthropic Claude key/);
    assert.match(r.limitNotice.message, /no other model answered/);
    assert.match(r.limitNotice.message, /Try again in \d+s/);
    assert.deepEqual(r.limitNotice.action, { label: "Change your limits", href: "/lenses/byo-keys" });
  });
});

describe("byoLimitNotice", () => {
  it("gives the dollar cap and the month's estimated spend", () => {
    const n = byoLimitNotice({
      provider: "openai", error: "byo_budget_exceeded", budgetReason: "usd_cap_exceeded",
      spentUsd: 5.1234, budget: { monthlyUsdCap: 5, monthlyTokenCap: null },
    });
    assert.match(n.message, /^You're over your cap: the \$5\.00 monthly budget you set for your OpenAI key \(\$5\.12 spent this month, estimated\)\./);
    assert.match(n.message, /Nothing was sent to OpenAI and no other model answered/);
  });

  it("gives the token cap and the month's use", () => {
    const n = byoLimitNotice({
      provider: "openai", error: "byo_budget_exceeded", budgetReason: "token_cap_exceeded",
      spentTokens: 120000, budget: { monthlyUsdCap: null, monthlyTokenCap: 100000 },
    });
    assert.match(n.message, /the 100,000-token monthly budget .* \(120,000 used this month\)/);
  });

  it("is null for anything that is not the user's own limit", () => {
    assert.deepEqual([...BYO_LIMIT_ERRORS], ["rate_limited", "byo_budget_exceeded"]);
    assert.equal(byoLimitNotice({ provider: "openai", error: "openai_401" }), null);
    assert.equal(byoLimitNotice({ error: "rate_limited" }), null);
    assert.equal(byoLimitNotice(null), null);
  });
});
