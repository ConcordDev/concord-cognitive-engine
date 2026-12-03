// AI cost controls, PR 2: citizen creation is gated for human callers (admin
// only by default, or a DB-backed per-member + platform daily quota), existing
// citizens are untouched, and the dormant-citizen pause (off by default) stops
// idle model calls without deleting anything. The emergent macros are the real
// handlers registered by emergent/index.js#init against a real SQLite DB.
import { describe, it, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import { up as up420 } from "../../migrations/420_emergent_registry_persist.js";
import { up as up525 } from "../../migrations/525_ai_cost_controls.js";
import { init as initEmergent } from "../../emergent/index.js";
import registerAiCostActions from "../../domains/ai-cost.js";
import { getSetting } from "../../lib/ai-cost-settings.js";
import { isCitizenDormant, touchCitizen } from "../../lib/citizen-policy.js";
import { runIdleBehavior } from "../../emergent/idle-behavior.js";
import { registerHandleLeakGuard } from "../lib/handle-leak-guard.js";

// emergent/index.js starts module-level intervals at import; sweep them after.
registerHandleLeakGuard();

const macros = new Map();
const lens = new Map();
let db;
const ORIGINAL_DB = globalThis._concordDB;
const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_WEIGHTS = process.env.CONCORD_IDLE_WEIGHTS;

const member = (userId) => ({ db, actor: { userId, role: "member", scopes: ["read", "write"] }, reqMeta: { path: "/api/lens/run" } });
const admin = { get db() { return db; }, actor: { userId: "admin1", role: "admin", scopes: ["read", "write"] }, reqMeta: { path: "/api/lens/run" } };
const internal = { get db() { return db; }, actor: { userId: "system", role: "owner", scopes: ["*"] }, internal: true };
const run = (name, ctx, input) => macros.get(`emergent.${name}`)(ctx, input);
const setting = (ctx, key, value) => lens.get("ai_cost.set_setting")(ctx, null, { key, value });
const citizens = () => db.prepare("SELECT COUNT(*) n FROM emergent_registry").get().n;

before(() => {
  initEmergent({ register: (d, n, fn) => macros.set(`${d}.${n}`, fn), STATE: {}, helpers: {} });
  registerAiCostActions((d, n, fn) => lens.set(`${d}.${n}`, fn));
});
beforeEach(() => {
  db = new Database(":memory:");
  up420(db);
  up525(db);
  globalThis._concordDB = db;
});
after(() => {
  globalThis._concordDB = ORIGINAL_DB;
  globalThis.fetch = ORIGINAL_FETCH;
  if (ORIGINAL_WEIGHTS === undefined) delete process.env.CONCORD_IDLE_WEIGHTS; else process.env.CONCORD_IDLE_WEIGHTS = ORIGINAL_WEIGHTS;
});

describe("citizen creation controls", () => {
  it("default: a member cannot create a citizen by any creation macro; an admin and the system can", async () => {
    assert.deepEqual(await run("register", member("m1"), { name: "Mine" }), { ok: false, error: "citizen_creation_admin_only" });
    assert.deepEqual(await run("specialize", member("m1"), { emergentId: "x", newRole: "y" }), { ok: false, error: "citizen_creation_admin_only" });
    assert.deepEqual(await run("reproduce", member("m1"), { parentA: "a", parentB: "b" }), { ok: false, error: "citizen_creation_admin_only" });
    assert.equal((await run("register", { db, actor: { userId: "anon", role: "viewer" } }, { name: "x" })).error, "citizen_creation_requires_account");
    assert.equal(citizens(), 0);
    assert.equal((await run("register", admin, { name: "By admin", role: "builder" })).ok, true);
    assert.equal((await run("register", internal, { name: "By system", role: "builder" })).ok, true);
    assert.equal(citizens(), 2);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM citizen_creation_log").get().n, 1, "the admin's creation is logged; the system's is not");
  });

  it("quota mode, switched on by an admin through the DB setting, holds per member and platform-wide", async () => {
    assert.deepEqual(await setting(member("m1"), "citizens.creation_mode", "quota"), { ok: false, error: "admin_only" });
    assert.equal((await setting(admin, "citizens.creation_mode", "quota")).ok, true);
    assert.equal((await setting(admin, "citizens.global_daily_quota", 2)).ok, true);
    assert.deepEqual(await setting(admin, "citizens.member_daily_quota", -1), { ok: false, error: "invalid_value" });
    assert.deepEqual(await setting(admin, "citizens.creation_mode", "open"), { ok: false, error: "invalid_value" });
    assert.deepEqual(await setting(admin, "nope", 1), { ok: false, error: "unknown_setting" });
    assert.equal(getSetting(db, "citizens.creation_mode"), "quota", "takes effect on the next check, no restart");

    assert.equal((await run("register", member("m1"), { name: "A", role: "builder" })).ok, true);
    assert.equal((await run("register", member("m1"), { name: "B", role: "builder" })).error, "citizen_quota_member_exhausted");
    assert.equal((await run("register", member("m2"), { name: "C", role: "builder" })).ok, true);
    assert.equal((await run("register", member("m3"), { name: "D", role: "builder" })).error, "citizen_quota_global_exhausted");
    assert.equal(citizens(), 2);
  });

  it("a hand-edited invalid setting row falls back to the closed default", async () => {
    db.prepare("INSERT INTO ai_cost_settings (key, value_json) VALUES ('citizens.creation_mode', '\"everyone\"')").run();
    assert.equal(getSetting(db, "citizens.creation_mode"), "admin");
    assert.equal((await run("register", member("m1"), { name: "x" })).error, "citizen_creation_admin_only");
  });

  it("the gate fails closed when its tables are missing", async () => {
    db = new Database(":memory:");
    up420(db);
    globalThis._concordDB = db;
    db.exec("CREATE TABLE ai_cost_settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_by TEXT, updated_at INTEGER)");
    db.prepare("INSERT INTO ai_cost_settings (key, value_json) VALUES ('citizens.creation_mode', '\"quota\"')").run();
    assert.equal((await run("register", member("m1"), { name: "x" })).error, "citizen_quota_unavailable");
    assert.equal(citizens(), 0);
  });

  it("migration 525 is additive and idempotent: existing citizens are untouched", () => {
    const d = new Database(":memory:");
    up420(d);
    d.prepare("INSERT INTO emergent_registry (emergent_id, name, role, active, state, created_at, updated_at) VALUES ('em_old', 'Old', 'builder', 1, 'active', 1, 2)").run();
    const before = JSON.stringify(d.prepare("SELECT * FROM emergent_registry").all());
    up525(d); up525(d);
    assert.equal(JSON.stringify(d.prepare("SELECT * FROM emergent_registry").all()), before);
    for (const t of ["ai_cost_settings", "citizen_creation_log", "citizen_activity", "ai_usage_daily"]) {
      assert.ok(d.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t), t);
    }
  });
});

describe("dormant-citizen pause (off by default)", () => {
  const DAY = 86_400_000;
  const old = (id, ageDays) => db.prepare("INSERT INTO emergent_registry (emergent_id, name, active, state, created_at, updated_at) VALUES (?, ?, 1, 'active', ?, ?)").run(id, id, Date.now() - ageDays * DAY, Date.now());

  it("off: no citizen is dormant", () => {
    old("em_a", 400);
    assert.equal(isCitizenDormant(db, "em_a"), false);
  });

  it("on: untouched past N days → no idle model call; a human touch resumes it; nothing is deleted", async () => {
    old("em_a", 30); old("em_b", 2);
    await setting(admin, "citizens.dormant_after_days", 7);
    assert.equal(isCitizenDormant(db, "em_a"), true);
    assert.equal(isCitizenDormant(db, "em_b"), false);

    process.env.CONCORD_IDLE_WEIGHTS = "browse_lens:0,observe_substrate:0,dream:1,communicate:0";
    let called = 0;
    globalThis.fetch = async () => { called++; throw new Error("network disabled in test"); };
    const r = await runIdleBehavior({ id: "em_a", given_name: "A" }, db, null);
    assert.deepEqual([r.action, r.throttledBy], ["throttled", "dormant"]);
    assert.equal(called, 0, "a dormant citizen makes no model call");

    touchCitizen(db, internal, "em_a");
    assert.equal(isCitizenDormant(db, "em_a"), true, "a system touch does not wake it");
    await run("get", member("m9"), { id: "em_a" }); // not in memory: not_found, so no touch
    touchCitizen(db, member("m9"), "em_a");
    assert.equal(isCitizenDormant(db, "em_a"), false, "a human touch wakes it");
    assert.equal(citizens(), 2, "dormancy deletes nothing");
  });
});
