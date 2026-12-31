/**
 * Shared AI pool for operator-provisioned agents: real dollars per client, a
 * monthly cap that simultaneous messages can't slip past, and warnings.
 *
 * Run: node --test server/tests/ops-ai-budget.test.js
 */
import { describe, it, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { createOperatorKey, validateOperatorKey, dispatchOpsTool, setPaymentOverride, _resetOpsRateLimits } from "../lib/ops-provisioning.js";
import { createOpsAgentAnswerer } from "../lib/ops-agent-gateway.js";
import { reserveAiSpend, recordTopup, setAiCap, aiUsageReport, poolMicros } from "../lib/ops-ai-budget.js";
import { providerHttpError } from "../lib/provider-error.js";
import * as migration from "../migrations/598_ops_ai_budget.js";

const NAMES = ["OPS_AGENT_BUDGET_USD_PER_MONTH", "OPS_AGENT_POOL_LOW_USD"];
const saved = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));
const restore = () => { for (const n of NAMES) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; };
after(restore);

const ENV = {
  OPS_AGENT_PRIMARY_PROVIDER: "custom_openai", OPS_AGENT_PRIMARY_API_KEY: "k", OPS_AGENT_PRIMARY_BASE_URL: "https://ai.test/v1",
  OPS_AGENT_PRIMARY_MODEL: "m", OPS_AGENT_PRIMARY_USD_IN_PER_M: "2", OPS_AGENT_PRIMARY_USD_OUT_PER_M: "8",
};
const JAN = Date.UTC(2027, 0, 15, 12);
const flush = () => new Promise((r) => setImmediate(r));

let db; let actor; let alerts; let calls;
async function client(name) {
  const r = await dispatchOpsTool(db, actor, "concord.ops.business.create", {
    name, type: "shop", owner_contact: { email: "o@example.com" }, escalation_contact: { phone: "1" }, hours: "9-5",
  });
  assert.equal(setPaymentOverride(db, r.business_id, { by: "owner", role: "owner" }).ok, true);
  return r.business_id;
}
function deps({ reply = { ok: true, text: "We open at nine.", tokensIn: 1000, tokensOut: 100 }, env = ENV, now = JAN } = {}) {
  return {
    now: () => now, ratePerMin: 100_000, alertFounder: (t) => { alerts.push(t); return true; },
    answerer: createOpsAgentAnswerer({ env, chat: async () => { calls += 1; if (reply instanceof Error) throw reply; return typeof reply === "function" ? reply(calls) : reply; } }),
  };
}
const ask = (id, d) => dispatchOpsTool(db, actor, "concord.ops.agent.test", { business_id: id, question: "Zebra parking xylophone?" }, d);
const spent = (id, d) => aiUsageReport(db, d).clients.find((c) => c.business_id === id)?.spent_usd ?? 0;

beforeEach(() => {
  restore(); for (const n of NAMES) delete process.env[n];
  _resetOpsRateLimits();
  db = new Database(":memory:"); alerts = []; calls = 0;
  actor = validateOperatorKey(db, `Bearer ${createOperatorKey(db, { operatorId: "op_a" }).key}`);
});

describe("what gets counted", () => {
  it("counts the provider's real token use at the configured price", async () => {
    const id = await client("A"); const d = deps();
    assert.equal((await ask(id, d)).source, "gateway");
    assert.equal(spent(id, d), 0.0028); // 1000 x $2/M + 100 x $8/M
  });
  it("counts an answer of 'I don't know', which is still paid for", async () => {
    const id = await client("A"); const d = deps({ reply: { ok: true, text: "ESCALATE", tokensIn: 1000, tokensOut: 100 } });
    assert.notEqual((await ask(id, d)).source, "gateway");
    assert.equal(spent(id, d), 0.0028);
  });
  it("counts a refused call as free, and an unknown outcome as the most it could cost", async () => {
    const id = await client("A");
    const refused = deps({ reply: { ok: false, error: providerHttpError("custom_openai", 429), tokensIn: 0, tokensOut: 0 } });
    await ask(id, refused);
    assert.equal(spent(id, refused), 0);
    const timeout = deps({ reply: new Error("timed out") });
    await ask(id, timeout);
    assert.ok(spent(id, timeout) > 0.004);
  });
  it("never treats a model with no price as free", async () => {
    const id = await client("A"); const env = { ...ENV };
    delete env.OPS_AGENT_PRIMARY_USD_IN_PER_M; env.OPS_AGENT_PRIMARY_USD_OUT_PER_M = "oops";
    const d = deps({ env }); await ask(id, d);
    assert.ok(spent(id, d) >= 0.0028);
  });
});

describe("the monthly cap", () => {
  it("stops hosted answers for that client only, still replies, and starts fresh next month", async () => {
    process.env.OPS_AGENT_BUDGET_USD_PER_MONTH = "0.02";
    const a = await client("A"); const b = await client("B"); const d = deps();
    let hosted = 0;
    for (let i = 0; i < 30; i += 1) if ((await ask(a, d)).source === "gateway") hosted += 1;
    assert.ok(hosted > 0 && hosted < 8, String(hosted));
    assert.ok(spent(a, d) <= 0.02);
    const over = await ask(a, d);
    assert.equal(over.ok, true); assert.equal(over.escalated, true);
    assert.equal((await ask(b, d)).source, "gateway");
    assert.equal((await ask(a, deps({ now: Date.UTC(2027, 1, 1) }))).source, "gateway");
  });
  it("many messages at once can't pass the cap together", async () => {
    process.env.OPS_AGENT_BUDGET_USD_PER_MONTH = "0.02";
    const id = await client("A"); const d = deps();
    await Promise.all(Array.from({ length: 40 }, () => ask(id, d)));
    assert.ok(spent(id, d) <= 0.02, String(spent(id, d)));
  });
  it("falls back to a tight $1 when unset or malformed, and a client can have its own cap", async () => {
    const id = await client("A");
    for (const v of [undefined, "", "abc", "-1"]) {
      if (v === undefined) delete process.env.OPS_AGENT_BUDGET_USD_PER_MONTH; else process.env.OPS_AGENT_BUDGET_USD_PER_MONTH = v;
      assert.equal(reserveAiSpend(db, { business_id: id, name: "A" }, 1_000_001, { now: () => JAN }), null);
      const atCap = reserveAiSpend(db, { business_id: id, name: "A" }, 1_000_000, { now: () => JAN });
      assert.ok(atCap); atCap.settle(0);
    }
    assert.equal(setAiCap(db, { businessId: id, amountUsd: "12", by: "owner" }).cap_usd, 12);
    const held = reserveAiSpend(db, { business_id: id, name: "A" }, 11_000_000, { now: () => JAN });
    assert.ok(held); held.settle(0);
    assert.equal(setAiCap(db, { businessId: id, amountUsd: "0", by: "owner" }).ok, true);
    assert.equal((await ask(id, deps())).source === "gateway", false);
    assert.equal(setAiCap(db, { businessId: "nope", amountUsd: "5", by: "owner" }).error, "business_not_found");
  });
  it("gives the money back when the daily call limit refuses the question", async () => {
    const id = await client("A"); const d = { ...deps(), gatewayPerBusinessPerDay: 0 };
    await ask(id, d);
    assert.equal(calls, 0); assert.equal(spent(id, d), 0);
  });
});

describe("warnings", () => {
  it("80% and the cap each warn once a month", async () => {
    process.env.OPS_AGENT_BUDGET_USD_PER_MONTH = "1";
    const id = await client("Test Shop"); const d = { now: () => JAN, alertFounder: (t) => { alerts.push(t); return true; } };
    const use = (m) => reserveAiSpend(db, { business_id: id, name: "Test Shop" }, m, d)?.settle(m);
    use(700_000); await flush(); assert.equal(alerts.length, 0);
    use(110_000); use(10_000); await flush(); assert.equal(alerts.length, 1); assert.match(alerts[0], /\$0\.81 of its \$1\.00/);
    use(900_000); use(900_000); await flush(); assert.equal(alerts.length, 2); assert.match(alerts[1], /reached its \$1\.00/);
  });
  it("the pool warns under the limit once a day, and not after a refill or before any top-up", async () => {
    const id = await client("A"); const biz = { business_id: id, name: "A" };
    const use = (day) => reserveAiSpend(db, biz, 1_000_000, { now: () => JAN + day * 86_400_000, alertFounder: (t) => { alerts.push(t); return true; } }).settle(1_000_000);
    setAiCap(db, { businessId: id, amountUsd: "1000", by: "owner" });
    use(0); await flush(); assert.equal(poolMicros(db), null); assert.equal(alerts.length, 0);
    recordTopup(db, { amountUsd: "11.5", by: "owner" });
    use(0); use(0); await flush(); assert.equal(alerts.length, 1); assert.match(alerts[0], /about \$9\.50 by our count, under \$10\.00/);
    use(1); await flush(); assert.equal(alerts.length, 2);
    recordTopup(db, { amountUsd: "50", by: "owner" });
    use(2); await flush(); assert.equal(alerts.length, 2);
  });
  it("a warning that didn't send is tried again, and never breaks the answer", async () => {
    process.env.OPS_AGENT_BUDGET_USD_PER_MONTH = "1";
    const id = await client("A"); const biz = { business_id: id, name: "A" }; let tries = 0;
    const d = { now: () => JAN, alertFounder: () => { tries += 1; if (tries === 1) throw new Error("down"); return tries > 2; } };
    for (let i = 0; i < 5; i += 1) { reserveAiSpend(db, biz, i ? 10_000 : 850_000, d).settle(i ? 10_000 : 850_000); await flush(); }
    assert.equal(tries, 3);
  });
  it("rejects bad top-ups", () => {
    for (const amountUsd of [undefined, "", "0", "-5", "abc", "1e9"]) assert.equal(recordTopup(db, { amountUsd, by: "owner" }).ok, false);
    assert.equal(recordTopup(db, { amountUsd: "5" }).ok, false);
  });
});

it("migration 598 goes down and up again", () => {
  migration.up(db); migration.down(db);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'ops_ai_%' AND type = 'table'").get().n, 0);
  migration.up(db); assert.equal(aiUsageReport(db).ok, true);
});
