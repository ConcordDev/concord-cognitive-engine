// CC-PL-11 + CC-SBX-08 pins: at a cap a ticket's run PAUSES (`budget:*`) and a
// queued ticket waits; nothing fails. The caps are visible through budgetView.
// Device usage is recorded with no cap and $0 host cost.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { memDb, fakeExec } from "../cockpit/_helpers.js";
import * as store from "../../lib/cockpit/run-store.js";
import { tickRun } from "../../lib/cockpit/engine.js";
import { createMockModel } from "../../lib/cockpit/mock-model.js";
import { CC_FALLBACK_DDL } from "./_db.js";
import {
  POOL_DEFAULT, RUN_BUDGET, caps, codeTicketBudget, admit, usageByTier, recordDeviceUsage, deviceUsage, budgetView, utcDayStart,
} from "../../lib/concord-code/budgets.js";

const NOW = 1_800_000_000 + 3600; // 01:00 UTC on some day
function db() {
  const d = memDb();
  d.exec(CC_FALLBACK_DDL);
  return d;
}
function ticketRun(d, tier, { userId = "u1", tokens = 0, status = null, createdAt = null } = {}) {
  const { run } = store.createRun(d, { userId, surface: "code_ticket", goal: "fix", budget: codeTicketBudget(tier) });
  if (tokens) store.addUsage(d, run.id, { tokensIn: tokens });
  if (status) d.prepare("UPDATE cockpit_runs SET status = ? WHERE id = ?").run(status, run.id);
  if (createdAt) d.prepare("UPDATE cockpit_runs SET created_at = ? WHERE id = ?").run(createdAt, run.id);
  return run;
}

describe("per-run budget, enforced by the cockpit engine (CC-PL-11)", () => {
  test("a CHEAP ticket run at its token cap pauses with budget:tokens and runs nothing", async () => {
    const d = db();
    const run = ticketRun(d, "CHEAP");
    store.insertSteps(d, run.id, 1, [{ id: "stp_1", goal: "read", tool: "web_search", args: { query: "q" }, expects: [] }]);
    store.addUsage(d, run.id, { tokensIn: RUN_BUDGET.CHEAP.maxTokensIn });
    const exec = fakeExec({ web_search: [{ ok: true, result: {} }] });
    const mock = createMockModel({ steps: {} });
    const r = await tickRun({ db: d, runId: run.id, owner: "A", deps: { exec, sleep: async () => {}, stepCall: (a) => mock.next(a) } });
    assert.equal(r.advanced, false);
    const after = store.getRun(d, run.id);
    assert.equal(after.status, "paused", "paused, never failed");
    assert.equal(after.statusReason, "budget:tokens");
    assert.equal(after.budget.ccTier, "CHEAP");
    assert.equal(exec.calls.length, 0);
  });

  test("run budgets grow by tier and stay inside the cockpit hard caps", () => {
    for (const k of ["maxSteps", "maxToolCalls", "maxTokensIn", "wallMs"]) {
      assert.ok(RUN_BUDGET.CHEAP[k] < RUN_BUDGET.MID[k] && RUN_BUDGET.MID[k] <= RUN_BUDGET.STRONG[k], k);
    }
    assert.ok(RUN_BUDGET.STRONG.maxSteps <= 200 && RUN_BUDGET.STRONG.maxToolCalls <= 400);
    assert.throws(() => codeTicketBudget("ULTRA"), /unknown tier/);
  });
});

describe("admission: pool and soft daily tokens (queue, never fail)", () => {
  test("the pool is 2 CHEAP, 1 MID, 1 STRONG", () => {
    assert.deepEqual(caps({}).pool, POOL_DEFAULT);
    assert.deepEqual(POOL_DEFAULT, { CHEAP: 2, MID: 1, STRONG: 1 });
    assert.equal(admit({ tier: "CHEAP", activeByTier: { CHEAP: 1 }, env: {} }).ok, true);
    assert.deepEqual(admit({ tier: "CHEAP", activeByTier: { CHEAP: 2 }, env: {} }), { ok: false, reason: "budget:pool", resumable: true, resumeAt: null });
    assert.equal(admit({ tier: "MID", activeByTier: { CHEAP: 2 }, env: {} }).ok, true, "pools are per tier");
  });

  test("over the daily token limit a ticket waits until the next UTC day", () => {
    const r = admit({ tier: "STRONG", tokensTodayByTier: { STRONG: 600_000 }, now: NOW, env: {} });
    assert.equal(r.ok, false);
    assert.equal(r.reason, "budget:daily_tokens");
    assert.equal(r.resumable, true);
    assert.equal(r.resumeAt, utcDayStart(NOW) + 86400);
    assert.equal(admit({ tier: "ULTRA", env: {} }).reason, "budget:unknown_tier");
  });

  test("env overrides; the pool is clamped at 8", () => {
    const c = caps({ CONCORD_CODE_POOL_CHEAP: "50", CONCORD_CODE_DAILY_TOKENS_MID: "1000", CONCORD_CODE_POOL_MID: "nope" });
    assert.equal(c.pool.CHEAP, 8);
    assert.equal(c.pool.MID, 1);
    assert.equal(c.dailyTokens.MID, 1000);
  });

  test("usageByTier reads active runs and today's tokens from cockpit_runs, per member", () => {
    const d = db();
    ticketRun(d, "CHEAP", { status: "running", tokens: 1000 });
    ticketRun(d, "CHEAP", { status: "done", tokens: 500 });
    ticketRun(d, "STRONG", { status: "planned", tokens: 2000 });
    ticketRun(d, "MID", { status: "done", tokens: 9999, createdAt: utcDayStart(Math.floor(Date.now() / 1000)) - 10 }); // yesterday
    ticketRun(d, "MID", { userId: "u2", status: "running", tokens: 7 }); // someone else
    store.createRun(d, { userId: "u1", surface: "chat", goal: "g" }); // not a code ticket
    const u = usageByTier(d, "u1");
    assert.deepEqual(u.activeByTier, { CHEAP: 1, MID: 0, STRONG: 1 });
    assert.deepEqual(u.tokensTodayByTier, { CHEAP: 1500, MID: 0, STRONG: 2000 });
  });
});

describe("device usage (CC-SBX-08) and the API view", () => {
  test("recorded, summed, never capped, $0 host", () => {
    const d = db();
    assert.equal(recordDeviceUsage(d, { userId: "u1", kind: "pin", language: "python", wallMs: 90_000, tests: 4, now: NOW }).ok, true);
    recordDeviceUsage(d, { userId: "u1", kind: "suite", wallMs: 30_000, tests: 40, now: NOW });
    recordDeviceUsage(d, { userId: "u1", kind: "pin", wallMs: 9e12, tests: -5, now: NOW }); // clamped, not trusted
    recordDeviceUsage(d, { userId: "u2", kind: "pin", wallMs: 60_000, now: NOW });
    assert.equal(recordDeviceUsage(d, { kind: "pin" }).reason, "invalid_input");
    const u = deviceUsage(d, "u1");
    assert.equal(u.runs, 3);
    assert.equal(u.tests, 44);
    assert.equal(u.deviceMinutes, 62);
    assert.equal(u.hostCostUsd, 0);
  });

  test("budgetView shows every cap, today's usage, and says device runs have no cap", () => {
    const d = db();
    ticketRun(d, "MID", { status: "running", tokens: 123 });
    recordDeviceUsage(d, { userId: "u1", kind: "pin", wallMs: 60_000 });
    const v = budgetView(d, "u1", { env: {} });
    assert.deepEqual(v.pool, POOL_DEFAULT);
    assert.equal(v.dailyTokens.MID, 600_000);
    assert.equal(v.active.MID, 1);
    assert.equal(v.tokensToday.MID, 123);
    assert.equal(v.device.cap, null);
    assert.equal(v.device.today.runs, 1);
    assert.equal(v.device.today.hostCostUsd, 0);
    assert.ok(v.runBudget.CHEAP.maxSteps > 0);
    assert.match(v.note, /never fails/);
    assert.doesNotMatch(JSON.stringify(v), /secure sandbox|\bEXECUTED\b/);
  });
});
