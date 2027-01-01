// The background jobs do real work or none: no pretend players, no test animals, no memory of being
// born, and no hundred wars in one minute.
//   cd server && node --test tests/background-no-busywork.test.js
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";
import { runWorldKernelCycle, tickWorldKernel } from "../lib/world-kernel.js";
import { snapshotSession, resetSessionsForTest } from "../lib/concordia-session.js";
import { applyPendingConsequences } from "../lib/consequence-apply.js";
import { recordConsequence, listConsequences } from "../lib/world-consequence.js";
import { recordOrganismBirth } from "../lib/concordia-organism.js";
import { getWeather } from "../lib/weather.js";
import { freshNeeds } from "../lib/npc-needs.js";
import { ensureFactionState } from "../lib/embodied/faction-strategy.js";
import { runFactionStrategyCycle } from "../emergent/faction-strategy-cycle.js";
import { countActiveWars, spawnFactionWar } from "../lib/combat/faction-war.js";
import { runRealmControlCycle, _testing as realmControl } from "../emergent/realm-control-cycle.js";

let root, db;
before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "no-busywork-"));
  db = new Database(path.join(root, "t.db"));
  await runMigrations(db);
  db.pragma("foreign_keys = OFF");
});
after(() => { db.close(); fs.rmSync(root, { recursive: true, force: true }); });

const n = (table, where = "1") => db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get().n;

test("an hour of the live world step ages the NPCs and leaves nothing made up behind", async () => {
  resetSessionsForTest();
  db.prepare("INSERT INTO world_npcs (id, world_id, npc_type, needs_json, is_dead) VALUES ('mara', 'concordia-hub', 'villager', ?, 0)").run(JSON.stringify(freshNeeds()));
  await runWorldKernelCycle({ db });
  const start = Object.fromEntries(["creature_lineage", "world_terrain_deformations", "evo_asset_interactions", "npc_memories"].map((t) => [t, n(t)]));
  const hungry = () => JSON.parse(db.prepare("SELECT needs_json FROM world_npcs WHERE id = 'mara'").get().needs_json).hunger;
  const before = hungry();
  for (let i = 0; i < 60; i++) assert.equal((await runWorldKernelCycle({ db })).ok, true);
  assert.ok(hungry() > before);
  assert.equal(snapshotSession("concordia-hub").count, 0, "no pretend visitors");
  for (const [t, was] of Object.entries(start)) assert.equal(n(t), was, t);
  assert.equal(n("world_terrain_deformations"), 0);
  assert.equal(n("creature_lineage"), 0);
});

test("the self-test still covers everything, and has to be asked for", () => {
  const all = tickWorldKernel({ db, worldId: "concordia-hub" });
  assert.ok(all.organs.physics && all.organs.breed && all.organs.session, "tests and smoke scripts get the full check");
  resetSessionsForTest();
});

test("one storm is one entry in the world's history", async () => {
  const storms = () => listConsequences(db, { actorId: "weather", limit: 200 }).length;
  getWeather("concordia-hub").type = "clear";
  await runWorldKernelCycle({ db });
  const was = storms();
  getWeather("concordia-hub").type = "storm";
  for (let i = 0; i < 20; i++) await runWorldKernelCycle({ db });
  assert.equal(storms() - was, 1);
});

test("an animal's birth is recorded, and nobody 'remembers' it; what was done to an NPC is remembered", () => {
  const was = n("npc_memories");
  for (let i = 0; i < 30; i++) recordOrganismBirth(db, { id: `cr_${i}`, worldId: "fantasy", speciesId: "deer" });
  recordConsequence(db, { worldId: "fantasy", actorKind: "player", actorId: "p1", action: "kindness", targetKind: "npc", targetId: "mara" });
  while (applyPendingConsequences(db).pending) { /* until none are left */ }
  assert.equal(n("world_consequences", "action = 'birth'"), 30);
  assert.equal(n("npc_memories") - was, 1);
  assert.equal(n("npc_memories", "npc_id = 'mara' AND category = 'KINDNESS'"), 1);
});

test("factions overdue after a long pause can't all start wars at once", async () => {
  const names = Array.from({ length: 40 }, (_, i) => `f${i}`);
  for (const f of names) ensureFactionState(db, f);
  let wanted = 0;
  for (let i = 0; i < 40; i++) {
    db.prepare("UPDATE faction_strategy_state SET stance = 'expand', target_id = NULL, momentum = 0, next_move_at = 0").run();
    const r = await runFactionStrategyCycle({ db });
    wanted += (r.moves || []).filter((m) => m.move === "DECLARE_WAR" || m.move === "RAID").length;
    assert.ok(countActiveWars(db) <= 6, `${countActiveWars(db)} wars`);
  }
  assert.ok(wanted > 6, `the factions wanted ${wanted} wars`);
  assert.equal(countActiveWars(db), 6);
  assert.equal(spawnFactionWar(db, { sideA: "x", sideB: "y" }).ok, true, "one started by hand is not limited");
});

test("a realm finding its balance is announced on the way there, not for ever after", async () => {
  realmControl.reset();
  const sent = [];
  const had = globalThis.realtimeEmit;
  globalThis.realtimeEmit = (name) => sent.push(name);
  try {
    db.prepare("DELETE FROM realms").run();
    const cols = db.pragma("table_info(realms)").filter((c) => c.notnull && c.dflt_value === null).map((c) => c.name);
    const row = { ...Object.fromEntries(cols.map((c) => [c, "x"])), id: "r1", legitimacy: 5, tax_rate: 0.5 };
    db.prepare(`INSERT INTO realms (${Object.keys(row).join(",")}) VALUES (${Object.keys(row).map(() => "?").join(",")})`).run(...Object.values(row));
    for (let i = 0; i < 200; i++) await runRealmControlCycle({ db });
    assert.ok(sent.length >= 8, `${sent.length} announcements while it recovered`);
    assert.ok(Math.abs(db.prepare("SELECT legitimacy FROM realms").get().legitimacy - 60) <= 8);
    sent.length = 0;
    for (let i = 0; i < 100; i++) await runRealmControlCycle({ db });
    assert.ok(sent.length <= 3, `${sent.length} announcements once steady`);
  } finally { globalThis.realtimeEmit = had; }
});
