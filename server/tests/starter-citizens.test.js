// The starter citizens are made once, and their copies can be put to sleep and brought back.
//   cd server && node --test tests/starter-citizens.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import Database from "better-sqlite3";
import { ensureStarterCitizens, findStarterCopies, STARTER_CITIZENS } from "../emergent/starter-citizens.js";
import { mountAdminCitizenRoutes } from "../lib/admin-citizens.js";
import { getEmergentState, registerEmergent, deactivateEmergent } from "../emergent/store.js";
import { validateEmergent } from "../emergent/schema.js";
import { up as registryUp } from "../migrations/420_emergent_registry_persist.js";
import { up as activityUp } from "../migrations/525_ai_cost_controls.js";

function freshDb() {
  const db = new Database(":memory:");
  registryUp(db); activityUp(db);
  return db;
}
/** What a restart does: new memory, same database. */
const boot = (db) => { const STATE = { db }; const es = getEmergentState(STATE); es.db = db; return es; };
const starters = (es) => ensureStarterCitizens({
  list: async () => ({ ok: true, emergents: [...es.emergents.values()] }),
  register: async (s) => { registerEmergent(es, s); return { ok: true }; },
});
const copy = (es, seed, i) => registerEmergent(es, { ...seed, id: `em_copy${i}_${seed.role}` });
const count = (db, where = "active = 1") => db.prepare(`SELECT COUNT(*) AS n FROM emergent_registry WHERE ${where}`).get().n;

test("every starter has a role the schema knows", () => {
  for (const s of STARTER_CITIZENS) assert.deepEqual(validateEmergent(s), { valid: true, errors: [] });
});

test("ten restarts still leave two", async () => {
  const db = freshDb();
  for (let i = 0; i < 10; i++) {
    const r = await starters(boot(db));
    assert.equal(r.created, i === 0 ? 2 : 0);
  }
  assert.equal(count(db), 2);
});

test("a list that can't be read makes nothing", async () => {
  const r = await ensureStarterCitizens({ list: async () => ({ ok: false }), register: () => assert.fail("must not create") });
  assert.deepEqual(r, { ok: false, created: 0, reason: "list_failed" });
});

test("only copies of the starters are found, and never one a person has dealt with", () => {
  const [s] = STARTER_CITIZENS;
  const at = (d) => new Date(d).toISOString();
  const all = [
    { ...s, id: "a", active: true, createdAt: at(3) }, { ...s, id: "b", active: true, createdAt: at(1) }, { ...s, id: "c", active: true, createdAt: at(2) },
    { ...s, id: "mine", name: "My Synth", active: true, createdAt: at(0) },
    { ...s, id: "local", instanceScope: "local", active: true, createdAt: at(0) },
  ];
  assert.deepEqual(findStarterCopies(all), { keep: ["b"], copies: ["a", "c"] });
  assert.deepEqual(findStarterCopies(all, new Set(["a"])), { keep: ["a"], copies: ["b", "c"] });
  assert.deepEqual(findStarterCopies(all, new Set(["a", "c"])), { keep: ["c"], copies: ["b"] });
});

test("the admin page counts, retires and restores, and a restart remembers it", async () => {
  const db = freshDb();
  let es = boot(db);
  await starters(es);
  for (let i = 0; i < 30; i++) for (const s of STARTER_CITIZENS) copy(es, s, i);
  registerEmergent(es, { id: "em_real", name: "Real one", role: "builder", capabilities: ["talk"], scope: ["*"] });
  assert.equal(count(db), 63);

  const removed = [];
  let role = "member";
  const app = express();
  app.use(express.json());
  mountAdminCitizenRoutes(app, {
    requireRole: (...ok) => (_q, r, n) => (ok.includes(role) ? n() : r.status(403).json({ ok: false })),
    getDb: () => db, getEmergents: () => es.emergents, scheduler: { removeEmergent: (id) => removed.push(id) },
  });
  const srv = http.createServer(app);
  await new Promise((r) => { srv.listen(0, "127.0.0.1", r); });
  const call = async (method, body) => {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/admin/citizens/starter-copies`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
    return { status: r.status, ...(await r.json()) };
  };
  try {
    assert.equal((await call("GET")).status, 403);
    assert.equal((await call("POST", { action: "retire" })).status, 403);
    role = "owner";
    const seen = await call("GET");
    assert.deepEqual([seen.total, seen.copies, seen.applied], [63, 60, false]);
    assert.equal(count(db), 63, "looking changes nothing");
    assert.equal((await call("POST", {})).status, 400);
    const done = await call("POST", { action: "retire" });
    assert.deepEqual([done.copies, done.total, done.applied], [60, 3, true]);
    assert.equal(removed.length, 60);
    assert.deepEqual([...boot(db).emergents.keys()].sort(), ["em_global_critic", "em_global_synthesizer", "em_real"]);
    assert.equal(count(db, "1 = 1"), 63, "nothing is deleted");
    assert.equal((await call("POST", { action: "restore" })).restored, 60);
    es = boot(db);
    assert.equal(es.emergents.size, 63);
  } finally { await new Promise((r) => { srv.close(r); }); db.close(); }
});

test("switching a citizen off lasts through a restart", () => {
  const db = freshDb();
  const es = boot(db);
  registerEmergent(es, { id: "em_x", name: "X", role: "builder", capabilities: ["talk"], scope: ["*"] });
  deactivateEmergent(es, "em_x");
  assert.equal(boot(db).emergents.has("em_x"), false);
});
