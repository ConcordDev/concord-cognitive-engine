// emergent.deactivate is no longer open to any member for any citizen, and
// emergent.reproduce hands attemptReproduction the arguments it needs. Real
// macros from emergent/index.js#init against a real SQLite DB.
import { describe, it, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import { up as up420 } from "../../migrations/420_emergent_registry_persist.js";
import { up as up525 } from "../../migrations/525_ai_cost_controls.js";
import { init as initEmergent } from "../../emergent/index.js";
import { setSetting } from "../../lib/ai-cost-settings.js";
import { enableReproduction, disableReproduction } from "../../emergent/reproduction.js";
import { registerHandleLeakGuard } from "../lib/handle-leak-guard.js";

registerHandleLeakGuard();

const macros = new Map();
const birthCalls = [];
const STATE = {};
let db;
const ORIGINAL_DB = globalThis._concordDB;

const member = (userId) => ({ db, actor: { userId, role: "member", scopes: ["read", "write"] }, reqMeta: { path: "/api/lens/run" } });
const admin = { get db() { return db; }, actor: { userId: "admin1", role: "admin", scopes: ["read", "write"] }, reqMeta: { path: "/api/lens/run" } };
const run = (name, ctx, input) => macros.get(`emergent.${name}`)(ctx, input);

before(() => {
  const runMacro = async (domain, name, input, ctx) => {
    birthCalls.push({ domain, name, input, actor: ctx?.actor, internal: ctx?.internal });
    return { ok: true, id: `offspring_${birthCalls.length}` };
  };
  initEmergent({ register: (d, n, fn) => macros.set(`${d}.${n}`, fn), STATE, helpers: { runMacro } });
});
beforeEach(() => {
  db = new Database(":memory:");
  up420(db);
  up525(db);
  globalThis._concordDB = db;
  birthCalls.length = 0;
});
after(() => {
  globalThis._concordDB = ORIGINAL_DB;
  disableReproduction();
});

describe("emergent.deactivate authorization", () => {
  it("a member cannot deactivate a citizen they did not create; an admin can", async () => {
    const c = await run("register", admin, { name: "Admin's", role: "builder" });
    const id = c.emergent.id;
    assert.deepEqual(await run("deactivate", member("m1"), { id }), { ok: false, error: "citizen_deactivate_forbidden" });
    assert.equal((await run("get", admin, { id })).emergent.active, true, "still active");
    assert.equal((await run("deactivate", { db, actor: { userId: "anon", role: "viewer" } }, { id })).error, "citizen_deactivate_requires_account");
    const r = await run("deactivate", admin, { id });
    assert.equal(r.ok, true);
    assert.equal(r.emergent.active, false);
  });

  it("a member can deactivate a citizen they created (quota mode)", async () => {
    setSetting(db, "citizens.creation_mode", "quota");
    const mine = await run("register", member("m1"), { name: "Mine", role: "builder" });
    assert.equal(mine.ok, true);
    assert.equal((await run("deactivate", member("m2"), { id: mine.emergent.id })).error, "citizen_deactivate_forbidden");
    assert.equal((await run("deactivate", member("m1"), { id: mine.emergent.id })).ok, true);
  });

  it("unknown id is not_found, and a missing log table refuses a member", async () => {
    assert.deepEqual(await run("deactivate", admin, { id: "nope" }), { ok: false, error: "not_found" });
    const c = await run("register", admin, { name: "X", role: "builder" });
    db.exec("DROP TABLE citizen_creation_log");
    assert.equal((await run("deactivate", member("m1"), { id: c.emergent.id })).error, "citizen_deactivate_forbidden");
  });
});

describe("emergent.reproduce", () => {
  it("passes the parent records, STATE, runMacro and a ctx factory, reaching the birth protocol as the system", async () => {
    enableReproduction();
    const a = (await run("register", admin, { name: "Parent A", role: "builder" })).emergent.id;
    const b = (await run("register", admin, { name: "Parent B", role: "critic" })).emergent.id;
    // Fresh citizens score 0.5 on every signature channel, which the
    // genesis-overlap check rejects. Clearing the two fields that produce
    // those channels lets the pipeline run through to the birth protocol.
    const stored = [...Object.values(STATE)].map((v) => v?.emergents).find((m) => m instanceof Map);
    for (const id of [a, b]) { const e = stored.get(id); e.capabilities = []; e.scope = []; }
    const r = await run("reproduce", admin, { parentA: a, parentB: b });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(birthCalls.length, 1);
    assert.equal(`${birthCalls[0].domain}.${birthCalls[0].name}`, "lattice.birth_protocol");
    assert.equal(birthCalls[0].internal, true);
    assert.equal(birthCalls[0].actor.userId, "system");
    assert.deepEqual([...birthCalls[0].input.proposal.meta.parents].sort(), [a, b].sort());
    assert.equal(r.offspringId, "offspring_1");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM citizen_creation_log WHERE emergent_id = 'offspring_1'").get().n, 1, "the offspring counts against the creator");
  });

  it("unknown parents are refused before the pipeline", async () => {
    enableReproduction();
    assert.deepEqual(await run("reproduce", admin, { parentA: "x", parentB: "y" }), { ok: false, error: "parent_not_found" });
    assert.equal(birthCalls.length, 0);
  });
});
