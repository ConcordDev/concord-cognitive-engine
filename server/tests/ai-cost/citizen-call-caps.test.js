// AI cost controls, PR 3: the citizen idle-loop caps. A per-citizen daily cap
// and a hard platform-wide daily ceiling, both read from the database on every
// call (an admin changes them with no deploy), enforced in one BEGIN IMMEDIATE
// transaction so separate connections (processes) cannot overspend, and
// failing closed when they cannot be checked. Citizens that hit a cap go quiet
// through the real idle loop and resume the next day.
import { describe, it, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import Database from "better-sqlite3";

import { up as up420 } from "../../migrations/420_emergent_registry_persist.js";
import { up as up525 } from "../../migrations/525_ai_cost_controls.js";
import { trySpendIdleModelCallDetailed, idleCapStatus, idleModelCallsToday } from "../../lib/idle-budget.js";
import registerAiCostActions from "../../domains/ai-cost.js";
import { runIdleBehavior } from "../../emergent/idle-behavior.js";

const DAY = Date.UTC(2026, 11, 3, 12, 0, 0);
const lens = new Map();
registerAiCostActions((d, n, fn) => lens.set(`${d}.${n}`, fn));
let db;
const admin = { get db() { return db; }, actor: { userId: "admin1", role: "admin" } };
const set = (key, value) => lens.get("ai_cost.set_setting")(admin, null, { key, value });
const status = (ctx = admin) => lens.get("ai_cost.status")(ctx);
const tmp = [];
const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_WEIGHTS = process.env.CONCORD_IDLE_WEIGHTS;
const ORIGINAL_ENV = { a: process.env.CONCORD_IDLE_DAILY_BUDGET, b: process.env.CONCORD_IDLE_PLATFORM_DAILY };

beforeEach(() => {
  delete process.env.CONCORD_IDLE_DAILY_BUDGET;
  delete process.env.CONCORD_IDLE_PLATFORM_DAILY;
  db = new Database(":memory:");
  up420(db); up525(db);
});
after(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  for (const f of tmp) fs.rmSync(f, { recursive: true, force: true });
  for (const [k, v] of [["CONCORD_IDLE_WEIGHTS", ORIGINAL_WEIGHTS], ["CONCORD_IDLE_DAILY_BUDGET", ORIGINAL_ENV.a], ["CONCORD_IDLE_PLATFORM_DAILY", ORIGINAL_ENV.b]]) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

describe("citizen idle-call caps", () => {
  it("the platform ceiling holds across citizens; each citizen's cap holds; both reset next day", async () => {
    assert.equal((await set("citizens.idle_calls_platform_daily", 5)).ok, true);
    assert.equal((await set("citizens.idle_calls_per_citizen_daily", 2)).ok, true);
    const got = [];
    for (const c of ["a", "a", "a", "b", "b", "c", "c", "d"]) got.push(trySpendIdleModelCallDetailed(db, c, undefined, DAY));
    assert.deepEqual(got.map((r) => r.ok ? "ok" : r.reason), ["ok", "ok", "budget", "ok", "ok", "ok", "platform_cap", "platform_cap"]);
    assert.equal(trySpendIdleModelCallDetailed(db, "d", undefined, DAY + 86_400_000).ok, true, "a new UTC day resumes");
  });

  it("a cap change takes effect on the very next call, with no restart", async () => {
    await set("citizens.idle_calls_platform_daily", 1);
    assert.equal(trySpendIdleModelCallDetailed(db, "a", undefined, DAY).ok, true);
    assert.equal(trySpendIdleModelCallDetailed(db, "b", undefined, DAY).reason, "platform_cap");
    await set("citizens.idle_calls_platform_daily", 3);
    assert.equal(trySpendIdleModelCallDetailed(db, "b", undefined, DAY).ok, true);
  });

  it("the admin status endpoint reports the effective numbers and their source; members are refused", async () => {
    process.env.CONCORD_IDLE_DAILY_BUDGET = "9";
    await set("citizens.idle_calls_platform_daily", 4);
    trySpendIdleModelCallDetailed(db, "a", undefined, Date.now());
    const s = (await status()).result.citizenIdle;
    assert.deepEqual(s.perCitizenDaily, { value: 9, source: "env" });
    assert.deepEqual(s.platformDaily, { value: 4, source: "db" });
    assert.equal(s.platformCallsToday, 1);
    assert.equal(s.platformCapReached, false);
    assert.deepEqual(await status({ db, actor: { userId: "m1", role: "member" } }), { ok: false, error: "admin_only" });
  });

  it("fails closed: no DB, or a read-only connection, refuses instead of spending", () => {
    assert.equal(trySpendIdleModelCallDetailed(null, "a").reason, "cap_unavailable");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-cap-")); tmp.push(dir);
    const file = path.join(dir, "c.db");
    const w = new Database(file); up420(w); up525(w); w.close();
    const ro = new Database(file, { readonly: true });
    assert.equal(trySpendIdleModelCallDetailed(ro, "a").reason, "cap_unavailable");
    ro.close();
  });

  it("caps hold under load: 4 threads, 4 connections, 4,000 attempts never exceed either cap", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-cap-")); tmp.push(dir);
    const file = path.join(dir, "c.db");
    const w = new Database(file); w.pragma("journal_mode = WAL"); up420(w); up525(w);
    w.prepare("INSERT INTO ai_cost_settings (key, value_json) VALUES ('citizens.idle_calls_platform_daily', '300'), ('citizens.idle_calls_per_citizen_daily', '5')").run();
    const ran = await Promise.all([0, 1, 2, 3].map((seed) => new Promise((resolve, reject) => {
      const worker = new Worker(new URL("./_idle-spend-worker.mjs", import.meta.url), { workerData: { file, attempts: 1000, citizens: 100, seed, ts: DAY } });
      worker.once("message", resolve); worker.once("error", reject);
    })));
    const ok = ran.reduce((n, r) => n + r.ok, 0);
    assert.equal(ok, 300, JSON.stringify(ran));
    assert.equal(ran.reduce((n, r) => n + r.cap_unavailable, 0), 0, "no attempt failed to check the cap");
    assert.equal(w.prepare("SELECT calls FROM ai_usage_daily WHERE scope='citizen_idle' AND subject='*'").get().calls, 300);
    const maxPerCitizen = w.prepare("SELECT MAX(model_calls) m FROM emergent_idle_daily").get().m;
    assert.ok(maxPerCitizen <= 5, `a citizen made ${maxPerCitizen} calls`);
    w.close();
  });

  it("a citizen at the platform cap goes quiet through the real idle loop: no model call", async () => {
    await set("citizens.idle_calls_platform_daily", 0);
    process.env.CONCORD_IDLE_WEIGHTS = "browse_lens:0,observe_substrate:0,dream:1,communicate:0";
    let called = 0;
    globalThis.fetch = async () => { called++; throw new Error("network disabled in test"); };
    const r = await runIdleBehavior({ id: "em_cap", given_name: "Cap" }, db, null);
    assert.deepEqual([r.action, r.throttledBy], ["throttled", "platform_cap"]);
    assert.equal(called, 0);
    assert.equal(idleModelCallsToday(db, "em_cap"), 0);
  });
});
