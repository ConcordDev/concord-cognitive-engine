// Everyone in Concordia lives one day: the one written for them, or their trade's, on the world clock.
//   cd server && node --test tests/concordia-one-day.test.js
import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";
import { seedContent, getAuthoredNPC } from "../lib/content-seeder.js";
import { NPCSimulator } from "../lib/npc-simulator.js";
import { composeDay, hoursOf, planWorld, readStop, STANDING_DAY, writtenStops } from "../lib/npc-day.js";
import { getWorldDay, getWorldHour, getWorldPhase, partOfDay, setWorldEpoch } from "../lib/world-clock.js";
import { settlementCentre } from "../lib/npc/purpose.js";
import { runNpcRoutineCycle } from "../emergent/npc-routine-cycle.js";
import { listResidentsForGateway } from "../lib/world-npc-snapshot.js";

const HUB = "concordia-hub", GAME_HOUR = 60_000, at = (hour) => setWorldEpoch(Date.now() - hour * GAME_HOUR);
let db, asked = 0;
const noModel = async () => { asked++; throw new Error("no model in tests"); };
const where = (id) => JSON.parse(db.prepare("SELECT current_location AS l FROM world_npcs WHERE id = ?").get(id).l);
const now = (id) => db.prepare("SELECT * FROM npc_routine_state WHERE npc_id = ?").get(id);
const house = (id) => db.prepare("SELECT b.* FROM world_npcs n JOIN world_buildings b ON b.id = n.home_building_id WHERE n.id = ?").get(id);
/** Run a world at an hour of its day, long enough for a walk to finish. */
async function live(sim, hour, ticks = 3) { for (let i = 0; i < ticks; i++) { at(hour); sim._plannedDay ??= null; sim._lastWorldTickAt = Date.now() - 60_000; await sim.tick(); } }

before(async () => { db = new Database(":memory:"); await runMigrations(db); await seedContent({ db }); });

test("the clock doesn't start over when the server does", async () => {
  const again = await import("../lib/world-clock.js?another-copy"), t = Date.UTC(2027, 3, 4, 5, 6, 7);
  const first = await import("../lib/world-clock.js?first-copy");
  assert.equal(first.getWorldPhase(t), again.getWorldPhase(t));
  assert.equal(first.getWorldHour(t), first.getWorldPhase(t) * 24, "the same hour both clients draw the sky at");
  assert.equal(first.getWorldDay(t + 24 * GAME_HOUR), first.getWorldDay(t) + 1);
  assert.deepEqual([0, 6, 9, 12, 16, 19, 23].map(partOfDay), ["night", "dawn", "morning", "midday", "afternoon", "dusk", "night"]);
});

test("named hours and clock hours are both read as the writers meant them", () => {
  const named = (phase, a, b) => hoursOf({ phase, phase_hours: [a, b] });
  assert.deepEqual(named("Dominus", 1, 4), [3, 7], "the named day starts before dawn");
  assert.deepEqual(named("Solnus", 21, 24), [23, 27], "and ends in sleep");
  assert.deepEqual(named("Freeus", 9, 17), [9, 17], "off the four-hour grid it is clock time");
  assert.deepEqual(named("night", 22, 5), [22, 29]);
  assert.equal(named("Tendus", 25, 28), null, "there is no hour 25");
  // No gaps, whatever was written.
  const stops = writtenStops([{ phase: "morning", phase_hours: [8, 11], activity: "writes", location: "office" }, { phase: "evening", phase_hours: [18, 21], activity: "supper", location: "tavern" }]);
  assert.deepEqual(stops.map((s) => s.activity), ["supper", "supper", "writes", "writes", "writes", "writes", "supper", "supper"]);
  assert.equal(readStop({ activity: "rests", location: "quarters" }, 0).activity_kind, "sleep");
  assert.equal(readStop({ activity: "late supper", location: "tavern" }, 7).activity_kind, "rest");
});

test("nearly all of the written cast sleeps in the small hours and is up by late morning", () => {
  const cast = fs.readdirSync("../content/world").flatMap((d) => ["npcs.json", "npcs-extra.json"].map((f) => `../content/world/${d}/${f}`)).filter((f) => fs.existsSync(f)).flatMap((f) => JSON.parse(fs.readFileSync(f)));
  const days = cast.map((c) => composeDay({ archetype: c.archetype, schedule: c.daily_schedule }));
  const share = (block, kinds) => days.filter((d) => kinds.includes(d[block].activity_kind)).length / days.length;
  assert.ok(share(0, ["sleep", "rest"]) > 0.75, `asleep at 1:30: ${share(0, ["sleep", "rest"])}`);
  assert.ok(share(3, ["sleep"]) < 0.05, `asleep at 10:30: ${share(3, ["sleep"])}`);
});

test("every world of ours has its city, with the homes around it", () => {
  for (const { id } of db.prepare("SELECT DISTINCT world_id AS id FROM world_npcs WHERE spawn_method = 'authored'").all()) {
    const c = settlementCentre(db, id), far = db.prepare("SELECT MAX((x - ?) * (x - ?) + (z - ?) * (z - ?)) AS d FROM world_buildings WHERE world_id = ?").get(c.x, c.x, c.z, c.z, id).d;
    assert.ok(c.city, `${id} has a city`);
    assert.ok(Math.sqrt(far) < 260, `${id}: a building ${Math.round(Math.sqrt(far))} m out`);
  }
});

test("everyone has eight stops, each a real place, and the same ones every time", () => {
  const scheduleOf = (id) => getAuthoredNPC(id)?.daily_schedule || null, days = planWorld(db, HUB, { scheduleOf });
  assert.ok(days.size >= 50);
  for (const [id, day] of days) { assert.equal(day.length, 8, id); for (const s of day) assert.ok(Number.isFinite(s.x) && Number.isFinite(s.z), id); }
  const rows = () => db.prepare("SELECT COUNT(*) AS n, COUNT(DISTINCT npc_id) AS people, MAX(rowid) AS last FROM npc_schedules").get();
  const before = rows();
  assert.equal(before.n, before.people * 8, "eight rows a person");
  assert.deepEqual([...planWorld(db, HUB, { scheduleOf })], [...days]);
  assert.deepEqual(rows(), before, "nothing rewritten when nothing changed");
  // Home is their own house. Nobody's whole day is one spot.
  // Home and work are in the same town: the hub's houses used to be over a kilometre from its city.
  for (const [id, day] of days) for (const s of day) assert.ok(Math.hypot(s.x - day[0].x, s.z - day[0].z) < 700, `${id} walks ${Math.round(Math.hypot(s.x - day[0].x, s.z - day[0].z))} m`);
  const asbir = days.get("lord_curator_asbir_thelane"), home = house("lord_curator_asbir_thelane");
  assert.deepEqual([asbir[0].activity_kind, asbir[0].x, asbir[0].z], ["sleep", Math.round(home.x * 10) / 10, Math.round(home.z * 10) / 10]);
  assert.ok([...days.values()].filter((d) => new Set(d.map((s) => `${s.x},${s.z}`)).size > 1).length / days.size > 0.95);
});

test("the cast walks its day, conscious or not, and nobody asks a model in an empty world", async () => {
  const sim = new NPCSimulator(HUB, db, noModel);
  await sim.initialize();
  const thinkers = sim._agents.filter((a) => a.isConscious);
  assert.ok(thinkers.length >= 50, "the written cast is conscious, which used to freeze it in place");
  let moved = 0;
  await live(sim, 1.5);
  const night = new Map(thinkers.map((a) => [a.id, where(a.id)]));
  const asbir = "lord_curator_asbir_thelane";
  assert.equal(now(asbir).activity_kind, "sleep");
  assert.ok(now(asbir).arrived_at, "in bed");
  await live(sim, 10);
  const travellers = thinkers.filter((a) => Math.hypot(a.day[0].x - a.day[3].x, a.day[0].z - a.day[3].z) > 30);
  assert.ok(travellers.length >= 30, `${travellers.length} of ${thinkers.length}: the founders keep to the temple and some work at home`);
  for (const a of travellers) { const p = where(a.id); if (Math.hypot(p.x - night.get(a.id).x, p.z - night.get(a.id).z) > 3) moved++; }
  assert.equal(moved, travellers.length, "everyone whose morning is somewhere else went there");
  assert.equal(now(asbir).activity_kind, "craft");
  const spot = where(asbir), stop = now(asbir);
  assert.ok(Math.hypot(spot.x - stop.target_x, spot.z - stop.target_z) < 30, "at the archive, not wandering off");
  assert.equal(asked, 0);
  // The next day the same person does the same things again.
  await live(sim, 1.5);
  assert.deepEqual([now(asbir).activity_kind, where(asbir)], ["sleep", night.get(asbir)]);
});

test("needs are met within the day, so nobody starves or stops", async () => {
  const sim = new NPCSimulator("fantasy", db, noModel);
  await sim.initialize();
  for (let hour = 0; hour < 48; hour++) await live(sim, hour % 24, 1);
  const people = sim._agents.filter((a) => a.day);
  for (const a of people) for (const need of ["hunger", "rest", "social"]) assert.ok(a.needs[need] > 0.05, `${a.id} ${need} ${a.needs[need]}`);
});

test("only one system moves them: the older routine leaves their position alone", async () => {
  const id = "lord_curator_asbir_thelane", before = where(id);
  db.prepare("INSERT OR IGNORE INTO world_visits (id, user_id, world_id) VALUES ('v1', 'u1', ?)").run(HUB);
  const r = await runNpcRoutineCycle({ db });
  db.prepare("DELETE FROM world_visits WHERE id = 'v1'").run();
  assert.ok(r.advanced > 0);
  assert.deepEqual(where(id), before);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM npc_schedules WHERE npc_id = ? AND day_seed <> ?").get(id, STANDING_DAY).n, 0);
});

test("people who arrive get a day, and people who die leave it", async () => {
  const sim = new NPCSimulator("crime", db, noModel);
  await sim.initialize();
  await live(sim, 9, 1);
  const [gone] = sim._agents;
  db.prepare("UPDATE world_npcs SET is_dead = 1 WHERE id = ?").run(gone.id);
  db.prepare("INSERT INTO world_npcs (id, world_id, npc_type, archetype, spawn_location, current_location, state) VALUES ('new-baker', 'crime', 'generic', 'cook', '{\"x\":0,\"z\":0}', '{\"x\":0,\"z\":0}', '{\"name\":\"Ada\"}')").run();
  sim._plannedDay = getWorldDay() - 1;
  await sim.tick();
  assert.ok(!sim._agents.includes(gone));
  assert.equal(sim._agents.find((a) => a.id === "new-baker").day.length, 8);
  db.prepare("UPDATE world_npcs SET is_dead = 0 WHERE id = ?").run(gone.id);
});

test("grief and war change tomorrow, and the change goes when it fades", () => {
  const id = "lord_curator_asbir_thelane", plan = () => planWorld(db, HUB, { scheduleOf: (n) => getAuthoredNPC(n)?.daily_schedule || null }).get(id);
  const usual = plan();
  db.prepare("INSERT INTO npc_preoccupations (id, npc_id, kind, source_id, narrative) VALUES ('p-loss', ?, 'personal_loss', 'death:1', 'a friend died')").run(id);
  const grieving = plan();
  assert.equal(grieving[6].activity_kind, "commune");
  assert.notDeepEqual(grieving, usual);
  db.prepare("DELETE FROM npc_preoccupations WHERE id = 'p-loss'").run();
  assert.deepEqual(plan(), usual);
});

test("clients are told who really lives here: the written cast first, with what they are doing", () => {
  const people = listResidentsForGateway(db, HUB, { limit: 40 });
  assert.equal(people.length, 40);
  for (const p of people) assert.ok(getAuthoredNPC(p.id), `${p.id} is written`);
  assert.ok(people.filter((p) => p.activity).length >= 38);
  assert.ok(getWorldPhase() >= 0 && getWorldHour() < 24);
});
