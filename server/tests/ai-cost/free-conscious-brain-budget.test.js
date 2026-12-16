// AI cost controls, PRs 4 and 5: the free conscious brain has a daily budget,
// per user and platform-wide. It is enforced in the real inference dispatch
// path (byo-router brainChat), persisted in the database, shared by every
// connection on the DB file, changeable without a deploy, and refuses
// (throttles with a clear message) when spent. It never re-routes to a paid
// provider. The network is a recording fetch stub that answers like Ollama.
import { describe, it, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import Database from "better-sqlite3";

import { up as up170 } from "../../migrations/170_byo_brain_overrides.js";
import { up as up397 } from "../../migrations/397_brain_mode.js";
import { up as up525 } from "../../migrations/525_ai_cost_controls.js";
import { brainChat, plannerBrainChat } from "../../lib/byo-router.js";
import registerAiCostActions from "../../domains/ai-cost.js";

const ORIGINAL_ENV = { ...process.env };
const ORIGINAL_FETCH = globalThis.fetch;
const PAID = "platform-groq-PAID-0001";
const lens = new Map();
registerAiCostActions((d, n, fn) => lens.set(`${d}.${n}`, fn));
const tmp = [];
let sent;

function migrate(d) {
  d.exec("CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY); CREATE TABLE IF NOT EXISTS dtus (id TEXT PRIMARY KEY, title TEXT, content TEXT);");
  up170(d); up397(d); up525(d);
  return d;
}
function freshDb() {
  const d = migrate(new Database(":memory:"));
  for (const [id, mode] of [["alice", "private"], ["bob", "private"], ["hp", "high_power"]]) d.prepare("INSERT INTO users (id, brain_mode) VALUES (?, ?)").run(id, mode);
  return d;
}
const admin = (db) => ({ db, actor: { userId: "admin1", role: "admin" } });
const set = (db, key, value) => lens.get("ai_cost.set_setting")(admin(db), null, { key, value });
const ask = (db, userId, slot = "conscious") => brainChat({ db, userId, slot, messages: [{ role: "user", content: "hi" }], opts: { timeoutMs: 500 } });

beforeEach(() => {
  for (const k of Object.keys(process.env)) if (k.startsWith("CONCORD_PLATFORM_") || k === "CONCORD_HIGH_POWER_ALLOWLIST") delete process.env[k];
  process.env.CONCORD_PLATFORM_GROQ_API_KEY = PAID;
  process.env.GROQ_API_KEY = PAID;
  globalThis._concordSTATE = {};
  sent = [];
  globalThis.fetch = async (url, init = {}) => {
    sent.push(`${String(url)} ${JSON.stringify(init.headers || {})}`);
    return new Response(JSON.stringify({ model: "local-test", message: { content: "hello" }, prompt_eval_count: 7, eval_count: 3 }), { status: 200, headers: { "content-type": "application/json" } });
  };
});
after(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  process.env = { ...ORIGINAL_ENV };
  for (const f of tmp) fs.rmSync(f, { recursive: true, force: true });
});

describe("free conscious-brain budget, enforced in brainChat", () => {
  it("per user: the call after the cap is refused with a clear message, no model call; another user is unaffected", async () => {
    const db = freshDb();
    await set(db, "conscious_free.user_daily_calls", 2);
    assert.equal((await ask(db, "alice")).ok, true);
    assert.equal((await ask(db, "alice")).ok, true);
    const before = sent.length;
    const r = await ask(db, "alice");
    assert.equal(r.ok, false);
    assert.equal(r.error, "free_brain_daily_limit");
    assert.match(r.message, /resets at 00:00 UTC/);
    assert.ok(r.retryAfterMs > 0 && r.retryAfterMs <= 86_400_000);
    assert.equal(sent.length, before, "a refused call reaches no model");
    assert.equal((await ask(db, "bob")).ok, true);
  });

  it("platform-wide: once spent, every user is refused, and a keyless high_power account is never sent to a paid provider", async () => {
    const db = freshDb();
    await set(db, "conscious_free.platform_daily_calls", 2);
    await ask(db, "alice"); await ask(db, "bob");
    for (const u of ["alice", "bob", "hp"]) assert.equal((await ask(db, u)).error, "free_brain_platform_limit", u);
    assert.deepEqual(sent.filter((s) => s.includes(PAID)), [], "no request carried a paid key");
  });

  it("a broken own key falls back to the capped free brain only", async () => {
    const db = freshDb();
    db.prepare("INSERT INTO user_brain_overrides (user_id, brain_slot, provider, model_id, encrypted_key) VALUES ('hp', 'conscious', 'openai', 'gpt-x', X'00')").run();
    await set(db, "conscious_free.user_daily_calls", 1);
    assert.equal((await ask(db, "hp")).ok, true);
    const r = await ask(db, "hp");
    assert.equal(r.error, "free_brain_daily_limit");
    assert.deepEqual(sent.filter((s) => s.includes(PAID) || s.includes("openai.com")), []);
  });

  it("a cap change in the database applies to the very next call (no deploy, no restart)", async () => {
    const db = freshDb();
    await set(db, "conscious_free.user_daily_calls", 0);
    assert.equal((await ask(db, "alice")).error, "free_brain_daily_limit");
    await set(db, "conscious_free.user_daily_calls", 5);
    assert.equal((await ask(db, "alice")).ok, true);
  });

  it("persisted and shared: two connections to one DB file draw on one budget", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "free-brain-")); tmp.push(dir);
    const file = path.join(dir, "c.db");
    const a = freshDbAt(file); const b = new Database(file);
    await set(a, "conscious_free.platform_daily_calls", 3);
    const got = [];
    for (let i = 0; i < 6; i++) got.push((await ask(i % 2 ? b : a, i % 2 ? "bob" : "alice")).ok);
    assert.deepEqual(got, [true, true, true, false, false, false]);
    a.close(); b.close();
    const reopened = new Database(file);
    assert.equal(reopened.prepare("SELECT calls FROM ai_usage_daily WHERE scope='conscious_free' AND subject='*'").get().calls, 3, "the count survives a restart");
    reopened.close();
  });

  it("fails closed: no database, or a read-only replica handle, refuses instead of serving uncounted", async () => {
    assert.equal((await ask(null, "alice")).error, "free_brain_budget_unavailable");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "free-brain-")); tmp.push(dir);
    const file = path.join(dir, "c.db");
    freshDbAt(file).close();
    const ro = new Database(file, { readonly: true });
    assert.equal((await ask(ro, "alice")).error, "free_brain_budget_unavailable");
    ro.close();
    assert.equal(sent.length, 0);
  });

  it("the planner model on the conscious host draws on the same budget", async () => {
    const db = freshDb();
    await set(db, "conscious_free.user_daily_calls", 1);
    const env = { CONCORD_PLANNER_MODEL: "big-local" };
    assert.equal((await plannerBrainChat({ db, userId: "alice", messages: [{ role: "user", content: "plan" }] }, { env })).plannerRoute, "planner_model");
    const r = await plannerBrainChat({ db, userId: "alice", messages: [{ role: "user", content: "plan" }] }, { env });
    assert.equal(r.error, "free_brain_daily_limit");
    assert.equal(sent.length, 1);
  });

  it("background slots are not drawn from the conscious budget; tokens are recorded", async () => {
    const db = freshDb();
    await set(db, "conscious_free.user_daily_calls", 1);
    await ask(db, "alice");
    assert.equal((await ask(db, "alice", "utility")).ok, true);
    const s = (await lens.get("ai_cost.status")(admin(db))).result.consciousFree;
    assert.equal(s.platformCallsToday, 1);
    assert.equal(s.platformTokensToday, 10);
    assert.equal(s.userDailyCalls, 1);
    assert.deepEqual(await lens.get("ai_cost.status")({ db, actor: { userId: "m", role: "member" } }), { ok: false, error: "admin_only" });
  });

  it("holds under load: 4 threads, 4 connections, 4,000 attempts against a cap of 250", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "free-brain-")); tmp.push(dir);
    const file = path.join(dir, "c.db");
    const w = freshDbAt(file);
    await set(w, "conscious_free.platform_daily_calls", 250);
    const ts = Date.UTC(2026, 11, 3, 12);
    const ran = await Promise.all([0, 1, 2, 3].map((seed) => new Promise((resolve, reject) => {
      const worker = new Worker(new URL("./_free-brain-worker.mjs", import.meta.url), { workerData: { file, attempts: 1000, users: 50, seed, ts } });
      worker.once("message", resolve); worker.once("error", reject);
    })));
    assert.equal(ran.reduce((n, r) => n + (r.ok || 0), 0), 250, JSON.stringify(ran));
    assert.equal(ran.reduce((n, r) => n + (r.free_brain_budget_unavailable || 0), 0), 0);
    w.close();
  });
});

function freshDbAt(file) {
  const d = new Database(file);
  d.pragma("journal_mode = WAL");
  migrate(d);
  for (const [id, mode] of [["alice", "private"], ["bob", "private"]]) d.prepare("INSERT OR IGNORE INTO users (id, brain_mode) VALUES (?, ?)").run(id, mode);
  return d;
}
