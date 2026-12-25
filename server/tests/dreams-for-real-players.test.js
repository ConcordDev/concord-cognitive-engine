// Dreams are made for real players who are away, not for generated townsfolk,
// system ids or agents (emergent/embodied-dream-cycle.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";
import { runEmbodiedDreamCycle } from "../emergent/embodied-dream-cycle.js";

const db = new Database(":memory:");
await runMigrations(db);
db.pragma("foreign_keys = OFF");
const now = Math.floor(Date.now() / 1000);

const account = (id, isAgent = 0) => db.prepare(
  "INSERT INTO users (id, username, email, password_hash, role, scopes, created_at, is_agent) VALUES (?, ?, ?, 'x', 'member', '[]', ?, ?)",
).run(id, id, `${id}@example.test`, new Date().toISOString(), isAgent);
const hurt = (id) => {
  for (let i = 0; i < 6; i++) {
    db.prepare("INSERT INTO pain_signals (id, user_id, world_id, region, intensity, source, recorded_at) VALUES (?, ?, 'concordia-hub', 'torso', 0.3, 'combat', ?)")
      .run(`${id}-${i}`, id, now - 600 - i * 60);
  }
};
const wrote = (id) => db.prepare("INSERT INTO dtus (id, title, creator_id, created_at) VALUES (?, 'A note', ?, ?)")
  .run(`dtu-${id}`, id, new Date().toISOString());

test("only the real player who is away dreams", async () => {
  account("ana");
  account("ben");
  account("helper", 1);
  for (const id of ["ana", "ben", "helper", "pn_0123456789ab", "system"]) { hurt(id); wrote(id); }
  db.prepare("INSERT INTO world_visits (world_id, user_id, arrived_at) VALUES ('concordia-hub', 'ben', ?)").run(now - 60);

  const r = await runEmbodiedDreamCycle({ db });
  assert.deepEqual(db.prepare("SELECT DISTINCT user_id FROM dreams").pluck().all(), ["ana"]);
  assert.equal(r.candidates, 1, "nobody else is even looked at");
  assert.equal(r.composed, 1);
});

test("a dream is still written without the AI model unless that is turned on", async () => {
  const machine = JSON.parse(db.prepare("SELECT body_json FROM dtus WHERE id = (SELECT dream_dtu_id FROM dreams WHERE user_id = 'ana')").pluck().get()).machine;
  assert.equal(machine.composer, "deterministic");
});
