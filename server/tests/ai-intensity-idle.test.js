// server/tests/ai-intensity-idle.test.js
//
// CONCORD_AI_INTENSITY unset and nobody here: one pass of citizens' idle life,
// NPC conversations and NPC practice calls no model and writes no rows. A real
// person in the world brings the same pass back. Routine practice shows on the
// skill, not as a history row (npc skill practice keeps none).

import assert from "node:assert/strict";
import http from "node:http";
import { after, before, beforeEach, test } from "node:test";
import Database from "better-sqlite3";

const model = http.createServer((req, res) => {
  if (req.method === "POST") calls++;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ models: [], message: { role: "assistant", content: "The tide tables and the harbour ledger disagree about March." }, response: "ok", done: true }));
});
let calls = 0, db, idle, talk, skills, dreams, here = false;
const W = "quiet-world";
const count = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
const citizen = { id: "em_1", given_name: "Orla" };

before(async () => {
  await new Promise((r) => { model.listen(0, "127.0.0.1", r); });
  const url = `http://127.0.0.1:${model.address().port}`;
  for (const b of ["CONSCIOUS", "SUBCONSCIOUS", "UTILITY", "REPAIR"]) process.env[`BRAIN_${b}_URL`] = url;
  process.env.CONCORD_IDLE_WEIGHTS = "browse_lens:0,observe_substrate:0,dream:1,communicate:0";
  process.env.CONCORD_IDLE_BRAIN_COOLDOWN_MS = "1";
  delete process.env.CONCORD_AI_INTENSITY;
  const { runMigrations } = await import("../migrate.js");
  db = new Database(":memory:"); await runMigrations(db);
  db.prepare("INSERT INTO users (id, username, email, password_hash, created_at) VALUES ('u1', 'ana', 'ana@mail.com', 'x', '2026-01-01T00:00:00Z')").run();
  for (const [id, name] of [["n1", "Oswen Vellis"], ["n2", "Ivelle Reade"]]) {
    db.prepare(`INSERT INTO world_npcs (id, world_id, npc_type, archetype, faction, level, state, current_location, spawn_method, is_dead)
      VALUES (?, ?, 'trader', 'trader', 'guild', 1, ?, '{"x":0,"y":0,"z":0}', 'world_seed', 0)`).run(id, W, JSON.stringify({ name }));
  }
  db.prepare("INSERT INTO dtus (id, title, creator_id, created_at) VALUES ('sk1', 'Smithing', 'n1', unixepoch())").run();
  idle = (await import("../emergent/idle-behavior.js")).runIdleBehavior;
  talk = (await import("../emergent/npc-conversation-initiator.js")).runNpcConversationInitiator;
  skills = (await import("../lib/skill-progression.js")).awardExperience;
  dreams = (await import("../emergent/embodied-dream-cycle.js")).runEmbodiedDreamCycle;
  // Not on main: there this file runs with nothing to hold the loops back.
  const bg = await import("../lib/background-ai.js").catch(() => null);
  const { configureAiAllowance } = await import("../lib/ai-allowance.js");
  configureAiAllowance({ db });
  bg?.configureBackgroundAi({ peopleHere: () => here });
});
after(async () => { model.closeAllConnections?.(); await new Promise((r) => { model.close(r); }); });
beforeEach(() => { calls = 0; db.exec("DELETE FROM npc_conversations; DELETE FROM skill_experience_events; DELETE FROM world_visits; UPDATE dtus SET practice_count = 0"); });

async function onePass() {
  await idle(citizen, db);
  await talk({ db });
  await skills({ ...db.prepare("SELECT * FROM dtus WHERE id = 'sk1'").get(), skill_level: 1 }, "practice", { worldId: W, npcId: "n1" }, db);
  await new Promise((r) => { setTimeout(r, 5); });
  return { calls, talks: count("npc_conversations"), practice: db.prepare("SELECT practice_count AS n FROM dtus WHERE id = 'sk1'").get().n };
}

test("nobody here: no model calls, no conversations, no practice rows", async () => {
  here = false;
  assert.deepEqual(await onePass(), { calls: 0, talks: 0, practice: 0 });
});

test("meaningful practice is kept whoever is here", async () => {
  here = false;
  await skills({ id: "sk1", skill_level: 1 }, "practice", { worldId: W, npcId: "n1", changedWorldState: true }, db);
  assert.equal(count("skill_experience_events"), 1);
});

test("a person in the world: the same pass runs as before", async () => {
  here = true;
  db.prepare("INSERT INTO world_visits (id, user_id, world_id) VALUES ('v1', 'u1', ?)").run(W);
  const r = await onePass();
  assert.ok(r.calls > 0, "the citizen dreams"); assert.equal(r.talks, 1); assert.equal(r.practice, 1);
});

test("a person somewhere else: citizens of an empty world stay quiet, unless set to normal", async () => {
  here = true;
  await talk({ db }); assert.equal(count("npc_conversations"), 0);
  process.env.CONCORD_AI_INTENSITY = "normal";
  await talk({ db }); assert.equal(count("npc_conversations"), 1);
  delete process.env.CONCORD_AI_INTENSITY;
});

test("nobody here: a citizen's account does not dream, a person who logged off can", async () => {
  here = false;
  for (const u of ["u1", "n1"]) db.prepare("INSERT INTO dtus (id, title, creator_id, created_at) VALUES (?, 'made', ?, unixepoch())").run(`made-${u}`, u);
  assert.equal((await dreams({ db })).candidates, 1);
});
