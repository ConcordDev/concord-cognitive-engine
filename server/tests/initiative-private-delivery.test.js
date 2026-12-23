// "Concord reached out" messages are private: one owner, a real id, and no
// claim of something that did not happen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import http from "node:http";
import express from "express";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";
import { announceInitiative, createInitiativeEngine } from "../lib/initiative-engine.js";
import { recordEvent, listRecent, pruneOld } from "../lib/event-timeline.js";
import { runInitiativeCycle } from "../emergent/initiative-cycle.js";
import { feelChatTurn } from "../lib/chat-self.js";
import registerInitiativeRoutes from "../routes/initiative.js";

async function fresh() {
  const db = new Database(":memory:");
  await runMigrations(db);
  return db;
}

test("an announcement goes to its owner with its id, and never without an owner", () => {
  const sent = [];
  const emit = (...a) => sent.push(a);
  assert.equal(announceInitiative({ id: "init_1", userId: "ada", message: "Hello", triggerType: "check_in" }, emit), true);
  assert.equal(sent[0][0], "initiative:new");
  assert.equal(sent[0][1].id, "init_1");
  assert.deepEqual(sent[0][2], { userId: "ada" });
  assert.equal(announceInitiative({ id: "init_2", message: "Hello" }, emit), false);
  assert.equal(announceInitiative({ userId: "ada", message: "Hello" }, emit), false);
  assert.equal(sent.length, 1);
  assert.equal(announceInitiative({ id: "i", userId: "u", message: "m" }, () => { throw new Error("socket down"); }), false);
});

test("the automatic cycle announces the stored message to that person only", async () => {
  const db = await fresh();
  for (let i = 0; i < 6; i++) feelChatTurn(db, "ada", "thank you, this was genuinely brilliant and amazing");
  const engine = createInitiativeEngine(db);
  engine.updateSettings("ada", { quietStart: "00:00", quietEnd: "00:00" });
  const sent = [];
  const r = runInitiativeCycle({ db, engine: { ...engine, evaluateTrigger: () => ({ shouldFire: true }) }, emit: (...a) => sent.push(a) });
  assert.equal(r.fired, 1);
  const stored = db.prepare("SELECT id, user_id, message FROM initiatives").get();
  assert.equal(sent[0][1].id, stored.id);
  assert.deepEqual(sent[0][2], { userId: "ada" });
  assert.doesNotMatch(stored.message, /had a thought|turning over|found something/i);
});

test("no code sends this event except through the private helper", () => {
  for (const f of ["../server.js", "../routes/initiative.js", "../emergent/initiative-cycle.js", "../lib/project-continuation-initiative.js"]) {
    const src = readFileSync(new URL(f, import.meta.url), "utf8");
    assert.doesNotMatch(src, /["'`]initiative:new["'`]\s*,/, f);
    assert.match(src, /announceInitiative\(/, f);
  }
  assert.doesNotMatch(readFileSync(new URL("../server.js", import.meta.url), "utf8"), /and found something interesting/);
});

test("the shared timeline refuses these, and the prune clears any already there", async () => {
  const db = await fresh();
  assert.equal(recordEvent(db, "initiative:new", { userId: "ada", message: "private" }).ok, false);
  db.prepare("INSERT INTO event_timeline_log (channel, payload_json) VALUES ('initiative:new', '{\"message\":\"private\"}')").run();
  recordEvent(db, "npc:activity", { a: 1 });
  assert.equal(pruneOld(db).deleted, 1);
  assert.deepEqual(listRecent(db).map((r) => r.channel), ["npc:activity"]);
});

test("only the owner can read, answer or dismiss a message", async () => {
  const db = await fresh();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { const id = req.get("x-user"); if (id) req.user = { id }; next(); });
  registerInitiativeRoutes(app, { db, requireAuth: (req, res, next) => (req.user ? next() : res.status(401).json({ ok: false })) });
  app.use((err, _req, res, _next) => res.status(err.statusCode || err.status || 500).json({ ok: false }));
  const made = app._initiativeEngine.createInitiative("ada", "check_in", "Hello");
  const server = http.createServer(app).listen(0);
  try {
    const post = async (what, user) => (await fetch(`http://127.0.0.1:${server.address().port}/api/initiative/${made.id}/${what}`, { method: "POST", headers: user ? { "x-user": user } : {} })).status;
    const status = () => db.prepare("SELECT status FROM initiatives WHERE id = ?").get(made.id).status;
    for (const what of ["read", "respond", "dismiss"]) {
      assert.equal(await post(what), 401);
      assert.equal(await post(what, "mallory"), 404);
      assert.equal(status(), "pending");
    }
    assert.equal(await post("read", "ada"), 200);
    assert.equal(status(), "read");
    assert.equal(await post("dismiss", "ada"), 200);
    assert.equal(status(), "dismissed");
  } finally { server.close(); }
});
