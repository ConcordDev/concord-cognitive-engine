// The written cast is tied to the shared records: one identity, one record of a life, big moments only.
//   cd server && node --test tests/concordia-records.test.js
import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";
import { seedContent } from "../lib/content-seeder.js";
import { enrolCast, identityOf, MOMENTS_KEPT, recordMoment, recordOf, RECORD_TYPE } from "../lib/npc-records.js";
import { breakTheDay } from "../lib/npc-interruptions.js";
import { applyPendingConsequences } from "../lib/consequence-apply.js";
import { resetConcordia } from "../lib/concordia-reset.js";
import { getEmergentState } from "../emergent/store.js";

const HUB = "concordia-hub", ID = "lord_curator_asbir_thelane";
let db;
const count = (sql, ...a) => db.prepare(sql).get(...a).n;
const life = (id = ID) => JSON.parse(db.prepare("SELECT data FROM dtus WHERE id = ?").get(recordOf(id)).data);

before(async () => { db = new Database(":memory:"); await runMigrations(db); await seedContent({ db }); db.pragma("foreign_keys = OFF"); });

test("everyone written has one identity and one record, and nobody else does", () => {
  const cast = count("SELECT COUNT(*) AS n FROM world_npcs WHERE spawn_method = 'authored'");
  assert.ok(cast > 300);
  assert.equal(count("SELECT COUNT(*) AS n FROM world_npcs n JOIN emergent_registry e ON e.emergent_id = n.npc_emergent_id JOIN dtus d ON d.type = ? AND json_extract(d.data, '$.npc_id') = n.id", RECORD_TYPE), cast);
  assert.equal(count("SELECT COUNT(*) AS n FROM dtus WHERE type = ?", RECORD_TYPE), cast);
  assert.equal(count("SELECT COUNT(*) AS n FROM emergent_registry WHERE origin = 'concordia'"), cast);
  assert.equal(enrolCast(db).enrolled, 0, "another start adds nothing");
});

test("they don't join the minds that think all day", () => {
  const minds = getEmergentState({ db }).emergents;
  assert.equal([...minds.keys()].filter((id) => String(id).startsWith("concordia:")).length, 0);
});

test("no secret from a character's file is in their record", () => {
  const cast = fs.readdirSync("../content/world").flatMap((d) => ["npcs.json", "npcs-extra.json"].map((f) => `../content/world/${d}/${f}`)).filter((f) => fs.existsSync(f)).flatMap((f) => JSON.parse(fs.readFileSync(f)));
  const withSecrets = cast.filter((c) => typeof c.narrative_context?.secret === "string");
  assert.ok(withSecrets.length > 20);
  for (const c of withSecrets) {
    const row = db.prepare("SELECT title, data, body_json FROM dtus WHERE id = ?").get(recordOf(c.id));
    if (row) assert.ok(!JSON.stringify(row).includes(c.narrative_context.secret.slice(0, 40)), c.id);
  }
});

test("a big thing goes into the life it happened to, once, without naming the player; a small one doesn't", () => {
  breakTheDay(db, { worldId: HUB, what: "attacked", targetIds: [ID], actorId: "user-secret-77" });
  breakTheDay(db, { worldId: HUB, what: "gift", targetIds: [ID], actorId: "user-secret-77" });
  applyPendingConsequences(db, { limit: 200 }); applyPendingConsequences(db, { limit: 200 });
  assert.deepEqual(life().moments.map((m) => m.what), ["was attacked by a player"]);
  assert.ok(!JSON.stringify(life()).includes("user-secret-77"));
});

test("a life keeps its biggest moments and never grows past the limit", () => {
  const id = "warden_voss", add = (n, importance) => recordMoment(db, { id: `m${n}`, action: "assault", actorKind: "player", actorId: "u", targetKind: "npc", targetId: id, importance, at: n });
  assert.equal(add(0, 0.95), 1);
  for (let i = 1; i <= 50; i++) add(i, 0.7);
  const kept = life(id).moments;
  assert.equal(kept.length, MOMENTS_KEPT);
  assert.equal(kept[0].id, "m0", "the biggest stays however old");
  assert.equal(kept.at(-1).id, "m50");
  assert.equal(add(50, 0.7), 0, "the same thing twice is once");
  assert.equal(recordMoment(db, { id: "x", action: "assault", actorKind: "player", actorId: "u", targetKind: "npc", targetId: "nobody", importance: 1 }), 0);
  assert.equal(count("SELECT COUNT(*) AS n FROM dtus WHERE id = ?", recordOf(id)), 1);
});

test("starting over ends the records with the lives", () => {
  resetConcordia(db, { apply: true });
  assert.equal(count("SELECT COUNT(*) AS n FROM dtus WHERE type = ?", RECORD_TYPE) + count("SELECT COUNT(*) AS n FROM emergent_registry WHERE emergent_id = ?", identityOf(ID)), 0);
});
