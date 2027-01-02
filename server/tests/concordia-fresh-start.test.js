// Concordia's people: ages that don't kill them, one crowd limit, and a clean start over.
// On 2026-10-02 all 336 written characters "died of old age" in one minute, because their birth
// dates were counted from day 0 and the ageing job counts from 1970.
import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";
import { advanceAging, concordiaDay, looksLikeABug, setBirth } from "../lib/aging-engine.js";
import { runAgingCycle } from "../emergent/concordia-cycles.js";
import { runWorldPopulationCycle } from "../emergent/world-population-cycle.js";
import { runProceduralNpcSpawner } from "../emergent/procedural-npc-spawner.js";
import { seedConcordiaNpcSubstrate } from "../lib/concordia-npc-seeder.js";
import { seedContent, _authoredNPCs } from "../lib/content-seeder.js";
import { CONCORDIA_WORLDS } from "../lib/concordia-crowd.js";
import { ABOUT_A_CHARACTER, LEFT_ALONE, resetConcordia } from "../lib/concordia-reset.js";

const count = (db, table, where = "1 = 1") => db.prepare("SELECT COUNT(*) AS n FROM " + table + " WHERE " + where).get().n;
const person = (db, id, more = {}) => db.prepare("INSERT INTO world_npcs (id, world_id, archetype, faction, is_dead, spawn_method, is_immortal) VALUES (?, ?, ?, 'x', 0, ?, ?)")
  .run(id, more.world || "concordia-hub", more.archetype || "guard", more.spawn || "world_seed", more.immortal ? 1 : 0);
const world = (db, id, more = {}) => db.prepare("INSERT OR IGNORE INTO worlds (id, name, universe_type, status, created_by) VALUES (?, ?, 'x', ?, ?)").run(id, id, more.status || "active", more.by || null);

describe("Concordia's people", () => {
  let db;
  before(async () => { db = new Database(":memory:"); await runMigrations(db); await seedContent({ db }); await seedConcordiaNpcSubstrate(db); });

  it("the whole written cast is alive, and today's ageing takes none of them", async () => {
    assert.ok(_authoredNPCs.size > 300);
    assert.equal(count(db, "world_npcs", "spawn_method = 'authored'"), _authoredNPCs.size);
    const r = await runAgingCycle({ db });
    assert.equal(r.killed, 0); assert.equal(count(db, "world_npcs", "is_dead = 1"), 0);
  });

  it("everyone written lives in a world that exists", () => {
    const real = new Set([...CONCORDIA_WORLDS]);
    assert.deepEqual(db.prepare("SELECT id, world_id FROM world_npcs WHERE spawn_method = 'authored'").all().filter((n) => !real.has(n.world_id)), []);
  });

  it("they start between 20 and 60, with at least a third of their life ahead", () => {
    const today = concordiaDay();
    for (const a of db.prepare("SELECT * FROM npc_ages").all()) {
      const age = (today - a.birth_concordia_day) / 42, left = (a.expected_death_concordia_day - today) / (a.expected_death_concordia_day - a.birth_concordia_day);
      assert.ok(age >= 19 && age <= 61, `${a.npc_id} is ${age}`); assert.ok(left > 0.29, `${a.npc_id} has ${left} left`);
    }
  });

  it("a birth counted from day 0 is put right at the next start", async () => {
    const id = [..._authoredNPCs.keys()][0];
    setBirth(db, id, "guard", -1200);
    await seedConcordiaNpcSubstrate(db);
    const born = db.prepare("SELECT birth_concordia_day AS d FROM npc_ages WHERE npc_id = ?").get(id).d;
    assert.ok(born > concordiaDay() - 61 * 42);
    await seedConcordiaNpcSubstrate(db);
    assert.equal(db.prepare("SELECT birth_concordia_day AS d FROM npc_ages WHERE npc_id = ?").get(id).d, born, "and then left alone");
  });

  it("old age takes a townsperson, never the written cast or an immortal", async () => {
    person(db, "old_1"); person(db, "old_cast", { spawn: "authored" }); person(db, "old_god", { immortal: true });
    for (const id of ["old_1", "old_cast", "old_god"]) setBirth(db, id, "guard", concordiaDay() - 100 * 42);
    assert.deepEqual(advanceAging(db, concordiaDay()).dueForDeath.map((d) => d.npcId), ["old_1"]);
    assert.equal((await runAgingCycle({ db })).killed, 1);
    assert.deepEqual(db.prepare("SELECT id FROM world_npcs WHERE is_dead = 1").all(), [{ id: "old_1" }]);
  });

  it("when a crowd is due at once, nobody dies", async () => {
    for (let i = 0; i < 40; i++) { person(db, `many_${i}`); setBirth(db, `many_${i}`, "guard", 0); }
    const r = await runAgingCycle({ db });
    assert.equal(r.stopped, "too_many_at_once"); assert.equal(r.killed, 0);
    assert.equal(looksLikeABug(10, 100), false); assert.equal(looksLikeABug(11, 100), true); assert.equal(looksLikeABug(100, 8000), false);
    db.prepare("DELETE FROM world_npcs WHERE id LIKE 'many_%'").run(); db.prepare("DELETE FROM npc_ages WHERE npc_id LIKE 'many_%'").run();
  });

  it("the crowd stops at one number per world; retired and people's own worlds get none", async () => {
    world(db, "crime"); world(db, "war-zone", { status: "retired" }); db.prepare("UPDATE worlds SET status = 'retired' WHERE id = 'war-zone'").run(); world(db, "someones", { by: "u1" });
    process.env.CONCORD_CROWD_PER_WORLD = "12";
    try {
      for (let i = 0; i < 20; i++) { await runWorldPopulationCycle({ db }); await runProceduralNpcSpawner({ db }); }
      await runWorldPopulationCycle({ db, worldId: "war-zone" }); await runWorldPopulationCycle({ db, worldId: "someones" });
    } finally { delete process.env.CONCORD_CROWD_PER_WORLD; }
    const made = Object.fromEntries(db.prepare("SELECT world_id, COUNT(*) AS n FROM procedural_npcs GROUP BY 1").all().map((r) => [r.world_id, r.n]));
    assert.ok(made.crime > 0 && made.crime <= 12, JSON.stringify(made)); assert.equal(made["war-zone"], undefined); assert.equal(made.someones, undefined);
  });

  for (const [name, run] of [["crowd job", runWorldPopulationCycle], ["faction job", runProceduralNpcSpawner]]) {it(`whoever the ${name} adds has a home and a job at once`, async () => {
    const had = new Set(db.prepare("SELECT npc_id FROM procedural_npcs").all().map((r) => r.npc_id));
    if (name === "faction job") { const gone = db.prepare("SELECT npc_id FROM procedural_npcs WHERE world_id = 'concordia-hub'").all(); for (const g of gone) db.prepare("UPDATE world_npcs SET is_dead = 1 WHERE id = ?").run(g.npc_id); }
    await run({ db });
    const came = db.prepare("SELECT p.npc_id AS id, n.home_building_id AS home, (SELECT COUNT(*) FROM npc_jobs j WHERE j.npc_id = n.id) AS jobs FROM procedural_npcs p JOIN world_npcs n ON n.id = p.npc_id").all().filter((n) => !had.has(n.id));
    assert.ok(came.length > 0); assert.deepEqual(came.filter((n) => !n.home || !n.jobs), []);
  });}

  it("every column that names a character is either cleaned or left on purpose", () => {
    const missed = [];
    for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()) {
      for (const c of db.prepare("SELECT name FROM pragma_table_info(?)").all(name)) if (/npc/.test(c.name) && !ABOUT_A_CHARACTER[name]?.includes(c.name) && !LEFT_ALONE[`${name}.${c.name}`]) missed.push(`${name}.${c.name}`);
    }
    assert.deepEqual(missed, [], "add them to lib/concordia-reset.js");
  });

  it("starting over removes the old people and keeps what is the players'", async () => {
    person(db, "theirs", { world: "someones" }); person(db, "deer_1", { archetype: "creature:deer" });
    db.prepare("INSERT INTO npc_grudges (id, npc_id, target_kind, target_id, narrative, severity) VALUES ('g1', 'old_1', 'npc', 'x', 'n', 1)").run();
    db.prepare("INSERT INTO world_quests (id, world_id, giver_npc_id, title, description, status, authored) VALUES ('made_up', 'concordia-hub', 'old_1', 't', 'd', 'available', 0)").run();
    const giver = db.prepare("SELECT id, giver_npc_id FROM world_quests WHERE authored = 1 AND giver_npc_id IN (SELECT id FROM world_npcs) LIMIT 1").get();
    db.prepare("UPDATE world_quests SET status = 'giver_dead' WHERE id = ?").run(giver.id); db.prepare("UPDATE world_npcs SET is_dead = 1 WHERE id = ?").run(giver.giver_npc_id);
    db.prepare("INSERT INTO player_inventory (id, user_id, item_id, quantity) VALUES ('pi1', 'u1', 'wood', 7)").run();
    // Three plain houses: one a player owns, one a neighbour from elsewhere lives in, one empty.
    const plain = db.prepare("INSERT INTO world_buildings (id, world_id, building_type, name, x, y, z, owner_type, owner_id, is_seed, state) VALUES (?, 'crime', 'house', 'House', 1, 0, 1, ?, ?, 1, 'standing')");
    plain.run("mine", "player", "u1"); plain.run("lived_in", "world", null); plain.run("empty", "world", null);
    db.prepare("UPDATE world_npcs SET home_building_id = 'lived_in' WHERE id = 'theirs'").run();
    const people = count(db, "world_npcs"), map = count(db, "world_buildings", "lower(replace(name, ' ', '_')) <> building_type"), items = count(db, "player_inventory");

    const looked = resetConcordia(db);
    assert.equal(looked.applied, false); assert.ok(looked.rows.npc_grudges >= 1); assert.equal(count(db, "world_npcs"), people, "counting changes nothing");

    const done = resetConcordia(db, { apply: true });
    assert.deepEqual(done.rows, looked.rows); assert.deepEqual(db.prepare("SELECT id FROM world_npcs ORDER BY id").all().map((r) => r.id), ["deer_1", "theirs"]);
    for (const t of ["npc_ages", "npc_desires", "procedural_npcs", "npc_gear", "npc_skills"]) assert.equal(count(db, t), 0, t);
    assert.deepEqual(db.prepare("SELECT id FROM world_buildings WHERE lower(replace(name, ' ', '_')) = building_type ORDER BY id").all().map((r) => r.id), ["lived_in", "mine"], "only the old crowd's empty houses go");
    assert.equal(count(db, "world_buildings") - 2, map, "the map stays"); assert.equal(count(db, "player_inventory"), items); assert.equal(count(db, "world_quests", "id = 'made_up'"), 0);

    // Seeding runs once per start, so the next start is a fresh copy of the module.
    await (await import("../lib/content-seeder.js?next-start")).seedContent({ db }); await seedConcordiaNpcSubstrate(db);
    assert.equal(count(db, "world_npcs", "spawn_method = 'authored' AND is_dead = 0"), _authoredNPCs.size, "the cast is back");
    assert.equal(db.prepare("SELECT status FROM world_quests WHERE id = ?").get(giver.id).status, "available", "and the quest can be taken");
    assert.equal((await runAgingCycle({ db })).killed, 0);
  });

  it("the script only counts unless told to go with a fresh backup", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "fresh-")), file = path.join(dir, "w.db"), copy = path.join(dir, "b.db");
    try {
      const small = new Database(file); small.exec("CREATE TABLE world_npcs (id TEXT, world_id TEXT, archetype TEXT); CREATE TABLE worlds (id TEXT, created_by TEXT); INSERT INTO world_npcs VALUES ('a', 'crime', 'guard')"); small.close();
      const run = (...more) => spawnSync(process.execPath, ["scripts/concordia-reset.mjs", "--db", file, "--port", "9", ...more], { encoding: "utf8", cwd: path.resolve(import.meta.dirname, "..") });
      const left = () => { const d = new Database(file); const n = count(d, "world_npcs"); d.close(); return n; };
      assert.match(run().stdout, /Nothing was changed/); assert.equal(left(), 1);
      assert.equal(run("--go").status, 1);
      writeFileSync(copy, "x"); utimesSync(copy, 1, 1); assert.match(run("--go", "--backup", copy).stderr, /more than a day old/); assert.equal(left(), 1);
      utimesSync(copy, new Date(), new Date()); assert.equal(run("--go", "--backup", copy).status, 0); assert.equal(left(), 0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
