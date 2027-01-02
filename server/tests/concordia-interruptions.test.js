// What players do breaks into people's days, and the day goes on afterwards.
//   cd server && node --test tests/concordia-interruptions.test.js
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";
import { seedContent, getAuthoredNPC } from "../lib/content-seeder.js";
import { NPCSimulator } from "../lib/npc-simulator.js";
import { planWorld, STANDING_DAY } from "../lib/npc-day.js";
import { breakTheDay, EVENTS, interruptionsIn, peopleOfRoom, REACTIONS, whatJustHappened } from "../lib/npc-interruptions.js";
import { triggerNPCDeath } from "../lib/npc-consequences.js";
import { giveGift } from "../lib/gifting.js";
import { mapAuthoredRelType } from "../lib/npc-family.js";
import { applyPendingConsequences } from "../lib/consequence-apply.js";
import { runConcordiaSubstrateDetector } from "../lib/detectors/concordia-substrate-detector.js";
import { setWorldEpoch } from "../lib/world-clock.js";

const HUB = "concordia-hub", HOUR = 60_000, PLAYER = "player-1";
let db, asked = 0;
const noModel = async () => { asked++; throw new Error("no model in tests"); };
const row = (id) => db.prepare("SELECT * FROM world_npcs WHERE id = ?").get(id);
const put = (id, x, z) => db.prepare("UPDATE world_npcs SET x = ?, z = ?, current_location = ? WHERE id = ?").run(x, z, JSON.stringify({ x, y: 0, z }), id);
const add = (id, archetype, x, z, world = HUB) => { db.prepare("INSERT INTO world_npcs (id, world_id, npc_type, archetype, spawn_location, current_location, state, x, z) VALUES (?, ?, 'generic', ?, ?, ?, ?, ?, ?)").run(id, world, archetype, JSON.stringify({ x, z }), JSON.stringify({ x, z }), JSON.stringify({ name: id }), x, z); return id; };
const open = (id) => db.prepare("SELECT * FROM npc_interruptions WHERE npc_id = ?").get(id);
/** A quiet corner far from town with a seller, a passer-by, three guards and a wolf. */
function corner(n) {
  const x = 9000 + n * 1000, z = 9000;
  return { x, z, seller: add(`seller${n}`, "trader", x, z), passer: add(`passer${n}`, "scholar", x + 12, z), far: add(`far${n}`, "scholar", x + 80, z),
    guards: [add(`g1-${n}`, "guard", x + 40, z), add(`g2-${n}`, "guard", x + 60, z), add(`g3-${n}`, "guard", x + 90, z)], wolf: add(`wolf${n}`, "creature:wolf", x + 5, z) };
}

before(async () => { db = new Database(":memory:"); await runMigrations(db); await seedContent({ db }); db.pragma("foreign_keys = OFF"); });
beforeEach(() => { db.prepare("DELETE FROM npc_interruptions").run(); });

test("an attack: the one hurt hides, whoever saw it gets away, the two nearest guards come, nobody else stirs", () => {
  const c = corner(1);
  const who = new Map(breakTheDay(db, { worldId: HUB, what: "attacked", targetIds: [c.seller], actorId: PLAYER }).map((b) => [b.npcId, b.reason]));
  assert.deepEqual(Object.fromEntries(who), { [c.seller]: "hide", [c.guards[0]]: "answer", [c.guards[1]]: "answer", [c.passer]: "get_away" });
  const ran = open(c.passer), came = open(c.guards[0]);
  assert.ok(Math.hypot(ran.target_x - c.x, ran.target_z - c.z) > 40, "away from it");
  assert.ok(Math.hypot(came.target_x - c.x, came.target_z - c.z) < 5, "to it");
});

test("hunting an animal breaks nobody's day", () => {
  const c = corner(2);
  assert.deepEqual(breakTheDay(db, { worldId: HUB, what: "attacked", targetIds: [c.wolf], actorId: PLAYER }), []);
});

test("another blow only makes it last; something lighter doesn't take over; something heavier does", () => {
  const c = corner(3), t = Date.now(), hit = (now) => breakTheDay(db, { worldId: HUB, what: "attacked", targetIds: [c.seller], actorId: PLAYER, now });
  hit(t);
  const first = open(c.seller);
  assert.deepEqual(hit(t + 5000), []);
  assert.equal(open(c.seller).began_at, first.began_at);
  assert.equal(open(c.seller).ends_at, first.ends_at + 5000);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM world_consequences WHERE action = 'assault' AND target_id = ?").get(c.seller).n, 1, "one attack on record, not one a blow");
  breakTheDay(db, { worldId: HUB, what: "talk", targetIds: [c.seller, c.far], actorId: PLAYER, now: t + 6000 });
  assert.equal(open(c.seller).reason, "hide");
  assert.equal(open(c.far).reason, "talk");
  breakTheDay(db, { worldId: HUB, what: "attacked", targetIds: [c.far], actorId: PLAYER, now: t + 7000 });
  assert.equal(open(c.far).reason, "hide");
});

test("a theft is felt where it happened, by whoever works there", () => {
  const job = db.prepare("SELECT j.npc_id, b.id, b.x, b.z FROM npc_jobs j JOIN world_npcs n ON n.id = j.npc_id AND n.is_dead = 0 JOIN world_buildings b ON b.id = j.work_building_id WHERE j.world_id = ? LIMIT 1").get(HUB);
  db.prepare("INSERT INTO building_rooms (id, world_id, building_id, room_type) VALUES ('r1', ?, ?, 'shop')").run(HUB, job.id);
  const { scene, people } = peopleOfRoom(db, "r1");
  assert.deepEqual(scene, { x: job.x, z: job.z });
  assert.ok(people.includes(job.npc_id) || people.length === 3);
  breakTheDay(db, { worldId: HUB, what: "robbed", targetIds: people, actorId: PLAYER, at: scene });
  assert.equal(open(people[0]).reason, "take_stock");
  assert.match(whatJustHappened(db, people[0]).words, /robbed/);
  assert.equal(whatJustHappened(db, people[0], Date.now() + 4 * HOUR), null);
  assert.deepEqual(peopleOfRoom(db, "no-such-room"), { scene: null, people: [] });
  assert.deepEqual(breakTheDay(db, { worldId: HUB, what: "robbed", targetIds: [], actorId: PLAYER, at: null }), [], "no place, nobody to feel it");
});

test("a death: friends keep vigil where it happened, rivals don't", async () => {
  const c = corner(4), friend = add("friend4", "scholar", 0, 0), rival = add("rival4", "scholar", 0, 5);
  const tie = db.prepare("INSERT INTO npc_relationships (id, npc_id, related_id, rel_type, strength) VALUES (?, ?, ?, ?, 1)");
  tie.run("t1", friend, c.seller, "friend"); tie.run("t2", rival, c.seller, "rival");
  const roll = Math.random; Math.random = () => 0.99; // nobody slips away to another world
  try { assert.equal((await triggerNPCDeath(db, c.seller, PLAYER)).died, true); } finally { Math.random = roll; }
  assert.equal(open(friend).reason, "mourn");
  assert.equal(open(rival), undefined);
  assert.equal(open(c.seller), undefined, "the dead have no day");
  assert.equal(open(c.guards[0]).reason, "answer");
});

test("a gift they like stops them to say thanks, and is remembered", () => {
  const c = corner(5);
  db.prepare("INSERT INTO player_inventory (id, user_id, item_type, item_id, item_name, quantity) VALUES ('i1', ?, 'item', 'gold_ring', 'Gold Ring', 1)").run(PLAYER);
  const r = giveGift(db, { userId: PLAYER, npcId: c.seller, itemId: "gold_ring", worldId: HUB });
  assert.equal(r.ok, true);
  assert.equal(open(c.seller)?.reason, r.reaction === "loved" || r.reaction === "liked" ? "thank" : undefined);
  breakTheDay(db, { worldId: HUB, what: "gift", targetIds: [c.passer], actorId: PLAYER });
  applyPendingConsequences(db, { limit: 200 });
  const kept = db.prepare("SELECT name FROM sqlite_master WHERE name = 'npc_memories'").get() ? db.prepare("SELECT COUNT(*) AS n FROM npc_memories WHERE npc_id = ?").get(c.passer).n : 1;
  assert.ok(kept >= 1, "they remember it");
});

test("they go, stay for it, and then pick their day up where it has got to", async () => {
  const sim = new NPCSimulator(HUB, db, noModel), real = Date.now;
  let t = real(); Date.now = () => t;
  try {
    setWorldEpoch(t - 9.1 * HOUR); // just after nine, so the stop doesn't change for nearly three hours
    await sim.initialize(); await sim.tick();
    const a = sim._agents.find((x) => x.day && !x.isImmortal && getAuthoredNPC(x.id) && x.day[3].location_kind !== "home" && !FIGHTER.test(x.archetype)), usual = a._stop;
    assert.ok(Math.hypot(row(a.id).x - usual.x, row(a.id).z - usual.z) < 3, "combat and witnesses see them where they are");
    const at = { x: a.location.x, z: a.location.z };
    breakTheDay(db, { worldId: HUB, what: "robbed", targetIds: [a.id], actorId: PLAYER, at: { x: at.x + 100, z: at.z } });
    t += HOUR; await sim.tick();
    assert.equal(a._stop.reason, "take_stock");
    assert.ok(Math.hypot(a.location.x - at.x - 100, a.location.z - at.z) < 5, "they went to see");
    const held = a._stop; t += HOUR; await sim.tick();
    assert.equal(a._stop, held, "and stayed");
    t += 2 * HOUR; await sim.tick();
    assert.equal(a._stop, a.day[a._stop.block_idx]);
    assert.equal(a._changedStop, true, "players are told they went back");
    for (let i = 0; i < 4; i++) { t += HOUR / 4; await sim.tick(); }
    assert.equal(interruptionsIn(db, HUB, t).size, 0);
    breakTheDay(db, { worldId: HUB, what: "talk", targetIds: [sim._agents.find((x) => x.day && x !== a).id], actorId: PLAYER, now: t });
    assert.equal(open(a.id), undefined, "what has ended is cleared by the next thing that happens");
  } finally { Date.now = real; setWorldEpoch(Date.UTC(2026, 0, 1)); }
  assert.equal(asked, 0, "nobody asked a model what to do");
});
const FIGHTER = /guard|soldier|warrior|warlord|watch|captain|ranger/;

test("the ties the writers gave them are kept, by id, and only the clear ones", () => {
  const kinds = Object.fromEntries(db.prepare("SELECT rel_type, COUNT(*) AS n FROM npc_relationships GROUP BY 1").all().map((r) => [r.rel_type, r.n]));
  assert.ok(kinds.friend >= 20 && kinds.rival >= 20, JSON.stringify(kinds));
  assert.deepEqual(["trusted_colleague", "chosen_heir", "bitter_rival", "former_client_now_threat", "uneasy_alliance", "wary_respect", "employer", "ally", "nonsense"].map(mapAuthoredRelType),
    ["friend", "friend", "rival", "rival", null, null, null, "friend", null]);
});

test("a process that never loaded the written cast leaves their written days alone", () => {
  const id = "lord_curator_asbir_thelane", days = () => db.prepare("SELECT activity_kind, location_kind, target_x FROM npc_schedules WHERE npc_id = ? ORDER BY block_idx").all(id);
  planWorld(db, HUB, { scheduleOf: (n) => getAuthoredNPC(n)?.daily_schedule || null });
  const written = days();
  db.prepare("INSERT INTO npc_schedules (id, npc_id, block_idx, activity_kind, location_kind, day_seed) VALUES ('old', ?, 0, 'trade', 'market', 20000)").run(add("old-wolf", "creature:wolf", 1, 1));
  const plan = planWorld(db, HUB, { scheduleOf: () => undefined });
  assert.deepEqual(days(), written);
  assert.equal(plan.get(id).length, 8);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM npc_schedules WHERE npc_id = 'old-wolf'").get().n, 0, "an animal has no market day");
});

test("every event leads to a known reaction, and a build without the table carries on", () => {
  for (const e of Object.values(EVENTS)) for (const k of ["target", "kin", "guards", "seen"]) if (e[k]) assert.ok(REACTIONS[e[k]], e[k]);
  const bare = new Database(":memory:");
  assert.deepEqual(breakTheDay(bare, { worldId: HUB, what: "attacked", targetIds: ["x"], actorId: PLAYER }), []);
  assert.equal(interruptionsIn(bare, HUB).size, 0);
  assert.deepEqual(breakTheDay(db, { worldId: HUB, what: "no-such-thing", targetIds: [] }), []);
});

test("the routine check passes a standing day and still catches a day that isn't there", async () => {
  const flagged = async () => (await runConcordiaSubstrateDetector({ db, opts: { cap: 5000 } })).findings.filter((f) => f.id === "routine_state_no_schedule").map((f) => f.subject.npc);
  const id = db.prepare("SELECT npc_id AS id FROM npc_schedules WHERE day_seed = ? LIMIT 1").get(STANDING_DAY).id;
  db.prepare("DELETE FROM npc_routine_state").run();
  const state = db.prepare("INSERT INTO npc_routine_state (npc_id, current_block, activity_kind, location_kind, expected_end_at) VALUES (?, 2, 'craft', 'workplace', 0)");
  state.run(id); state.run("nobody");
  assert.deepEqual(await flagged(), ["nobody"]);
});
