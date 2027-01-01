// A world nobody is in looks in on its people now and then, and whoever arrives finds them where they'd be by now.
//   cd server && node --test tests/concordia-quiet-worlds.test.js
import { test, before } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";
import { seedContent } from "../lib/content-seeder.js";
import { NPCSimulator } from "../lib/npc-simulator.js";
import { notePlayerWorld } from "../lib/world-loader.js";
import { travelToWorld } from "../lib/transit.js";
import { stopIndexAt } from "../lib/npc-day.js";
import { getWorldHour, setWorldEpoch } from "../lib/world-clock.js";

const HUB = "concordia-hub", MIN = 60_000;
let db, sim, t;
let asked = 0;
const real = Date.now, noModel = async () => { asked++; throw new Error("no model in tests"); };

before(async () => {
  db = new Database(":memory:"); await runMigrations(db); await seedContent({ db }); db.pragma("foreign_keys = OFF");
  sim = new NPCSimulator(HUB, db, noModel); await sim.initialize();
});

test("with nobody there it runs every ten minutes; with somebody there, every time", async () => {
  t = real(); Date.now = () => t;
  try {
    assert.equal(sim._due(), true, "the first time");
    await sim.tick();
    t += 5 * MIN; assert.equal(sim._due(), false);
    db.prepare("INSERT INTO world_visits (id, user_id, world_id) VALUES ('v1', 'u1', ?)").run(HUB);
    assert.equal(sim._due(), true);
    db.prepare("UPDATE world_visits SET departed_at = unixepoch() WHERE id = 'v1'").run();
    assert.equal(sim._due(), false);
    db.prepare("INSERT INTO world_visits (id, user_id, world_id, arrived_at, last_position) VALUES ('old', 'u9', ?, unixepoch() - 90000, '{\"x\":0,\"z\":0}')").run(HUB);
    assert.equal(sim._due(), false, "a visit nobody ever closed isn't somebody being there");
    await sim.tick(); assert.equal(asked, 0, "and no model is asked for it");
    t += 10 * MIN; assert.equal(sim._due(), true);
  } finally { Date.now = real; }
});

test("after a quiet spell everyone is where their day has got to, not on the way from where it stopped", async () => {
  t = real(); Date.now = () => t;
  try {
    setWorldEpoch(t - 2 * MIN); // two in the morning
    sim._lastWorldTickAt = t - MIN; await sim.tick();
    t += 10 * MIN; // noon
    await sim.tick();
    const block = stopIndexAt(getWorldHour()), people = sim._agents.filter((a) => a.day);
    assert.equal(block, 4);
    for (const a of people) assert.ok(Math.hypot(a.location.x - a.day[block].x, a.location.z - a.day[block].z) < 3, a.id);
    // A minute later is an ordinary walk again: nobody is put anywhere.
    t += 3 * MIN; const from = new Map(people.map((a) => [a.id, { ...a.location }]));
    sim._lastWorldTickAt = t - MIN; await sim.tick();
    assert.ok(people.some((a) => a.state.currentPath), "someone is still walking");
    for (const a of people) assert.ok(Math.hypot(a.location.x - from.get(a.id).x, a.location.z - from.get(a.id).z) <= 4 * 60 + 3);
  } finally { Date.now = real; setWorldEpoch(Date.UTC(2026, 0, 1)); }
});

test("arriving wakes the world at once, by either way in", async () => {
  let ran = 0; const tick = sim.tick; sim.tick = async () => { ran++; };
  try {
    sim.start();
    sim._lastWorldTickAt = Date.now() - 5 * MIN; notePlayerWorld(db, "u2", HUB);
    assert.equal(ran, 1);
    assert.equal(sim._due(), true, "and keeps it awake a while");
    sim._lastWorldTickAt = Date.now(); notePlayerWorld(db, "u3", HUB);
    assert.equal(ran, 1, "a second arrival straight after needs nothing");
    sim._lastWorldTickAt = Date.now() - 5 * MIN; await travelToWorld("u4", HUB, db);
    assert.equal(ran, 2);
  } finally { sim.stop(); sim.tick = tick; }
  sim._lastWorldTickAt = Date.now() - 5 * MIN; notePlayerWorld(db, "u5", HUB);
  assert.equal(ran, 2, "a stopped world isn't woken");
});
