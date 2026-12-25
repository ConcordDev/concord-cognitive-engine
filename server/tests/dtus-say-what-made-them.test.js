// Every stored DTU has something in it and says what made it.
// 2,004 of 3,067 rows had neither `content` nor `body_json`, and none of them
// recorded a maker.
import { test, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";
import { registerServerCleanExit } from "./lib/server-clean-exit.js";
import { createAttributedArtifact } from "../emergent/artifacts.js";
import { ensureNpcAuthoredSkills } from "../lib/npc-skill-author.js";
import { npcObserveSkillUse } from "../lib/npc-behaviors.js";
import { createHybridCandidate } from "../lib/skill-interaction.js";
import { teachSkillToPlayer } from "../lib/skill-effectiveness.js";
import { recordGameplayXP } from "../lib/skill-progression.js";
import { awardSprintXp } from "../lib/movement/foot-speed.js";
import { composeStoryFromEvent } from "../lib/news-story-composer.js";

process.env.NODE_ENV = "test";
process.env.CONCORD_NO_LISTEN = "true";
let T;
registerServerCleanExit(() => T);
before(async () => { ({ __TEST__: T } = await import("../server.js")); });

let db;
beforeEach(async () => { db = new Database(":memory:"); await runMigrations(db); db.pragma("foreign_keys = OFF"); });
afterEach(() => db.close());

const row = (where, ...args) => db.prepare(`SELECT * FROM dtus WHERE ${where}`).get(...args);
const count = () => db.prepare("SELECT COUNT(*) n FROM dtus").get().n;
const summaryOf = (r) => JSON.parse(r.body_json).human?.summary;
// Combining and teaching also write a `lineage` column that no migration adds.
const addLineage = () => db.exec("ALTER TABLE dtus ADD COLUMN lineage TEXT");
const brain = (answer) => async () => ({ handle: { model: "test-model-7b", generate: async () => answer } });

const being = { id: "em_1", given_name: "Aria" };
const task = { id: "t1", task_type: "synthesis", task_data: { lens: "research" } };

test("a generator with no text stores no DTU; one with text stores the model that wrote it", () => {
  const start = count();
  for (const finalText of ["", "  \n ", null, undefined]) {
    assert.equal(createAttributedArtifact(being, task, { finalText, modelUsed: "test-model-7b" }, db), null);
  }
  assert.equal(count(), start);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM emergent_observations").get().n, 0, "and no marker pointing at a DTU that isn't there");

  const made = createAttributedArtifact(being, task, { finalText: "Tides follow the moon.", modelUsed: "test-model-7b" }, db);
  const r = row("id = ?", made.id);
  assert.equal(r.content, "Tides follow the moon.");
  assert.equal(r.minted_by_provider, "concord_default");
  assert.equal(r.minted_by_model, "test-model-7b");
});

test("combat recipes from a formula are readable and say so", () => {
  ensureNpcAuthoredSkills(db, { id: "npc_hild", name: "Hild", archetype: "warrior", level: 6 });
  const r = row("creator_id = 'npc_hild'");
  assert.equal(r.minted_by_provider, "deterministic");
  assert.equal(r.minted_by_model, null);
  assert.match(summaryOf(r), /^Hild's .+, worked out at level 5: up to \d+ damage within \d+ m\.$/);
  assert.equal(JSON.parse(r.data).author_kind, "npc", "the recipe itself is untouched");
});

test("practice records and news stories say so too", () => {
  recordGameplayXP(db, "user_abcdefgh", "craft");
  awardSprintXp(db, "user_abcdefgh", 50);
  const rows = db.prepare("SELECT * FROM dtus WHERE type = 'skill' AND creator_id = 'user_abcdefgh'").all();
  assert.equal(rows.length, 2);
  for (const r of rows) {
    assert.equal(r.minted_by_provider, "deterministic");
    assert.ok(summaryOf(r));
  }
  const story = composeStoryFromEvent(db, { kind: "faction_war_declared", sourceId: "a:b", vars: { a: "A", b: "B" } });
  const s = row("id = ?", story.dtuId);
  assert.equal(s.minted_by_provider, "deterministic");
  assert.ok(JSON.parse(s.body_json).headline, "a body that was already there is kept");
});

test("a skill a model wrote names the model; a skill with nothing in it is not stored", async () => {
  const npc = { id: "npc_ok", npcType: "guard", worldId: "w1", state: {}, substrate: {} };
  const seen = { skillId: "s1", skillTitle: "Parry", userId: "u1" };
  // An NPC tries a skill for itself once it has seen it three times.


    for (let i = 0; i < 12; i++) await npcObserveSkillUse({ ...npc, id: "npc_blank" }, seen, db, brain('{"title":"Blank","content":{},"viable":true}'));
    assert.equal(row("creator_id = 'npc_blank'"), undefined);
    for (let i = 0; i < 12 && !row("creator_id = 'npc_ok'"); i++) {
      await npcObserveSkillUse(npc, seen, db, brain('{"title":"Low parry","content":{"domain":"combat","description":"Turn the blade low."},"viable":true}'));
    }

  assert.equal(row("creator_id = 'npc_ok'").minted_by_model, "test-model-7b");

  addLineage();
  const parents = [{ id: "p1", title: "Fire" }, { id: "p2", title: "Ice" }];
  const written = await createHybridCandidate({ id: "u1" }, parents, { rationale: "x" }, { worldId: "w1" }, db,
    brain('{"title":"Steam","content":{"domain":"spell","description":"Both at once."}}'));
  assert.equal(written.minted_by_model, "test-model-7b");
  const fallback = await createHybridCandidate({ id: "u2" }, parents, { rationale: "x" }, { worldId: "w1" }, db, brain('{"title":"Steam"}'));
  assert.equal(fallback.title, "Fire+Ice");
  assert.equal(fallback.minted_by_provider, "deterministic");
});

test("a taught skill is never an empty copy", async () => {
  addLineage();
  ensureNpcAuthoredSkills(db, { id: "npc_t", name: "Tor", archetype: "warrior", level: 6 });
  const taught = row("creator_id = 'npc_t'");
  const noBrain = async () => { throw new Error("no brain"); };
  const copy = await teachSkillToPlayer("npc_t", "u9", taught.id, { worldId: "w1" }, db, noBrain);
  assert.equal(JSON.parse(copy.content).element, JSON.parse(taught.data).element);
  assert.equal(copy.minted_by_provider, "deterministic");
});

test("the main store refuses a system DTU that is only a title, and keeps everything else", () => {
  const save = (id, over) => globalThis._concordUpsertDTU({ id, title: `Shell ${id}`, tier: "regular", tags: ["x"], source: "autogen", ...over });
  const empty = { human: { summary: " ", bullets: [] }, core: { claims: [], definitions: [] }, machine: { kind: "note", tags: ["x"] } };
  assert.equal(save("b3_empty", empty).meta.writeBlocked, "empty_shell");
  assert.equal(T.STATE.dtus.has("b3_empty"), false);

  save("b3_person", { ...empty, source: "user" });
  assert.equal(T.STATE.dtus.has("b3_person"), true, "what a person saves is never judged");
  const full = save("b3_full", { ...empty, core: { claims: ["Salt lowers the freezing point of water by a measurable amount."], definitions: [] } });
  assert.notEqual(full.meta?.writeBlocked, "empty_shell");
});
