// Pair-4 Creatures F1/F2/F3 pin — bred species registration.
//
// Review 4's cycle re-walk found: (F2) a bred hybrid joins neither lookup
// surface — its species resolves unknown_species and it carries no minted
// species id; (F3) publishing the hybrid species regenerates a divergent
// body plan from the name alone and the published record carries no
// creature ID. This pin drives the real domain verbs hermetically:
// breed wolf x deer -> the hybrid carries the minted species id
// wolf_deer_hybrid -> taxonomy resolves it from the bred registry ->
// publish consumes the breed's own blueprint (same mass/height) and stamps
// the creature id. Authored species behaviour is unchanged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import registerCreatureMacros from "../domains/creatures.js";

function makeDb() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE dtus (
      id TEXT PRIMARY KEY, owner_user_id TEXT, title TEXT, body_json TEXT,
      tags_json TEXT, visibility TEXT, tier TEXT, created_at TEXT, updated_at TEXT
    );
    CREATE TABLE world_npcs (
      id TEXT PRIMARY KEY, world_id TEXT, archetype TEXT, species_id TEXT,
      x REAL, y REAL, z REAL, is_dead INTEGER DEFAULT 0, state TEXT, spawn_method TEXT
    );
  `);
  return db;
}

function makeVerbs() {
  const verbs = new Map();
  registerCreatureMacros((domain, action, fn) => verbs.set(`${domain}.${action}`, fn));
  return verbs;
}

const ctxFor = (db) => ({ db, actor: { userId: "u-breeder" }, userId: "u-breeder" });

test("a bred hybrid is minted as a species, resolves in taxonomy, and publishes its own body plan", async () => {
  const db = makeDb();
  const verbs = makeVerbs();
  const ctx = ctxFor(db);

  const breed = await verbs.get("creatures.breed")(ctx, {
    a: { species_id: "wolf" }, b: { species_id: "deer" }, worldId: "concordia-hub",
  });
  assert.equal(breed.ok, true, `breed failed: ${JSON.stringify(breed)}`);
  assert.equal(breed.hybrid.species_id, "wolf_deer_hybrid", "the breed mints the deterministic bred species id");
  assert.ok(Number.isFinite(breed.hybrid.massKg) && breed.hybrid.massKg > 0);
  assert.ok(Number.isFinite(breed.hybrid.heightM) && breed.hybrid.heightM > 0, "the breed receipt carries heightM");

  const lineage = await verbs.get("creatures.lineage")(ctx, { creatureId: breed.hybrid.id });
  assert.ok(lineage.lineage?.self, "lineage resolves the bred creature by its id");
  assert.equal(lineage.lineage.self.child_id, breed.hybrid.id);

  const tax = await verbs.get("creatures.taxonomy")(ctx, { species_id: "wolf_deer_hybrid" });
  assert.equal(tax.ok, true, `bred species must resolve: ${JSON.stringify(tax)}`);
  assert.equal(tax.bred, true);
  assert.equal(tax.creatureId, breed.hybrid.id);
  assert.equal(tax.taxonomy.topology, breed.hybrid.topology);
  assert.equal(tax.taxonomy.clade, "mammal");
  assert.equal(tax.taxonomy.diet, "omnivore", "carnivore x herbivore blends to omnivore");

  const pub = await verbs.get("creatures.creature-publish")(ctx, { speciesId: "wolf_deer_hybrid", name: "Pin hybrid" });
  assert.equal(pub.ok, true, `publish failed: ${JSON.stringify(pub)}`);
  assert.equal(pub.massKg, breed.hybrid.massKg, "publish carries the breed's mass, not a name-seeded regeneration");
  assert.equal(pub.heightM, breed.hybrid.heightM, "publish carries the breed's height");
  const row = db.prepare("SELECT body_json FROM dtus WHERE id = ?").get(pub.dtuId);
  const meta = JSON.parse(row.body_json).meta;
  assert.equal(meta.creatureId, breed.hybrid.id, "the published record carries the creature ID");
  assert.equal(meta.bredSpecies, true);
  assert.equal(meta.species_id, "wolf_deer_hybrid");
});

test("authored species and unknown ids behave exactly as before", async () => {
  const db = makeDb();
  const verbs = makeVerbs();
  const ctx = ctxFor(db);

  const wolf = await verbs.get("creatures.taxonomy")(ctx, { species_id: "wolf" });
  assert.equal(wolf.ok, true);
  assert.equal(wolf.taxonomy.clade, "mammal");
  assert.equal(wolf.bred, undefined, "authored species resolve from the catalog, not the bred registry");

  const nope = await verbs.get("creatures.taxonomy")(ctx, { species_id: "never_bred_species" });
  assert.equal(nope.ok, false);
  assert.equal(nope.reason, "unknown_species");

  const pub = await verbs.get("creatures.creature-publish")(ctx, { speciesId: "wolf", name: "Pin wolf" });
  assert.equal(pub.ok, true);
  const row = db.prepare("SELECT body_json FROM dtus WHERE id = ?").get(pub.dtuId);
  const meta = JSON.parse(row.body_json).meta;
  assert.equal(meta.creatureId, undefined, "authored publishes carry no bred creature id");
  assert.equal(meta.species_id, "wolf");
});
