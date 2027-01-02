/**
 * Start Concordia's people over: everyone in Concordia's own worlds, or in a world that's gone, is removed with everything
 * remembered about them, and the next start of the server writes the hand-written cast again.
 *
 * Kept: accounts, what players carry, own or built, the maps and buildings (bar the plain empty ones put up for the old crowd), the animals, and every
 * world a person made. Notes and recipes in the shared library (dtus) stay too, because other
 * records may cite them. Run through scripts/concordia-reset.mjs with the server stopped.
 */
import { CONCORDIA_WORLDS } from "./concordia-crowd.js";

/** Worlds that were merged into others or retired. Their people go and nobody is written back. */
export const RETIRED_WORLDS = Object.freeze(["fable-world", "superhero-world", "wasteland-world", "crime-city", "war-zone"]);

/** Rows that belong to one character: gone if any of these columns names a removed one. */
export const ABOUT_A_CHARACTER = Object.freeze({
  actor_culture: ["actor_id"], actor_physique: ["actor_id"], ai_residents: ["npc_id"], character_opinions: ["npc_id", "target_id"],
  cognitive_fingerprint: ["user_id"], concord_link_walkers: ["npc_id"], creature_bonds: ["a_id", "b_id"],
  cross_npc_relationships: ["from_npc_id", "to_npc_id"], dreams: ["user_id"], economy_flows: ["npc_id"],
  faith_events: ["actor_id"], inheritance_market_listings: ["dying_npc_id"], lattice_born_quests: ["target_npc_id"], legitimacy_events: ["npc_id"],
  nemesis_records: ["npc_id"], npc_active_quests: ["npc_id"], npc_ages: ["npc_id"], npc_ambition_log: ["npc_id", "target_id"], npc_ancestry: ["npc_id"],
  npc_autobiography_dtus: ["npc_id"], npc_captures: ["npc_id"], npc_conversations: ["npc_a", "npc_b"], npc_deaths: ["npc_id"], npc_deception_lens: ["npc_id"],
  npc_desires: ["npc_id"], npc_gear: ["npc_id"], npc_grudges: ["npc_id", "target_id"], npc_inheritance_links: ["deceased_npc_id", "heir_npc_id"],
  npc_inventory: ["npc_id"], npc_jobs: ["npc_id"], npc_legacies: ["npc_id"], npc_memories: ["npc_id", "subject_id"], npc_mentor_profiles: ["npc_id"],
  npc_nemesis: ["npc_a_id", "npc_b_id"], npc_opinions: ["subject_id", "target_id"], npc_persona_packages: ["origin_npc_id"], npc_preoccupations: ["npc_id"],
  npc_relation_axes: ["npc_id"], npc_relations: ["npc_id", "related_npc_id"], npc_relationships: ["npc_id", "related_id"], npc_residency: ["npc_id"],
  npc_interruptions: ["npc_id"], npc_routine_state: ["npc_id"], npc_schedules: ["npc_id"], npc_scheme_accomplices: ["npc_id"], npc_schemes: ["plotter_id", "target_id"],
  npc_skill_acquisitions: ["buyer_npc_id", "seller_npc_id"], npc_skills: ["npc_id"], npc_sponsorships: ["npc_id"], npc_stress: ["npc_id"], npc_travel_intents: ["npc_id"],
  player_courtship: ["partner_id"], player_courtship_daily: ["partner_id"], player_heart_events_seen: ["partner_id"], player_marriages: ["partner_id"],
  player_pregnancies: ["partner_id"], player_social_log: ["partner_id"], population_flow_events: ["npc_id"], procedural_npcs: ["npc_id"], realm_citizens: ["npc_id"],
  rumor_carriers: ["npc_id"], rumors: ["origin_npc_id"], secrets: ["holder_npc_id", "subject_id"], skill_demonstration_log: ["witnessed_npc_id", "caster_npc_id"],
  skill_divergence_alerts: ["npc_id"], skill_evolution_unlocks: ["entity_id"], skill_experience_events: ["npc_id"], weaponise_triggers: ["npc_id"], worshippers: ["actor_id"],
});

/** Columns named after a character that are left alone, and why. */
export const LEFT_ALONE = Object.freeze({
  "black_market_listings.fence_npc_id": "a player's listing", "black_market_reputation.fence_npc_id": "a player's standing", "dungeon_instances.boss_npc_id": "a player's run",
  "letter_delivery_queue.courier_npc_id": "a player's letter", "restaurant_orders.customer_npc_id": "a player's restaurant", "world_facts.source_npc": "a fact about the world",
  "nemesis_records.npc_name": "goes with its row", "nemesis_records.npc_title": "goes with its row", "worlds.npc_count": "a number",
  "world_buildings.npc_occupant": "emptied, the building stays", "world_quests.giver_npc_id": "handled by resetQuests", "world_npcs.npc_type": "the character", "world_npcs.npc_emergent_id": "the character",
});

const has = (db, table, column) => { try { return !!db.prepare("SELECT 1 FROM pragma_table_info(?) WHERE name = ?").get(table, column); } catch { return false; } };
// Names come from the lists above, never from a person; SQLite can't bind a table or column name.
const name = (id) => { if (!/^[a-z_]+$/.test(id)) throw new Error(`bad name ${id}`); return `"${id}"`; };
const sql = (db, ...parts) => db.prepare(parts.join(" "));

/**
 * @param {{ apply?: boolean }} [how] Without `apply` it only counts.
 * @returns {{ ok: true, applied: boolean, people: number, worlds: object, rows: Record<string, number> }}
 */
export function resetConcordia(db, { apply = false } = {}) {
  const places = JSON.stringify([...CONCORDIA_WORLDS, ...RETIRED_WORLDS]), rows = {};
  const run = db.transaction(() => {
    db.exec("CREATE TEMP TABLE IF NOT EXISTS leaving (id TEXT PRIMARY KEY); DELETE FROM leaving;");
    // Our worlds, and worlds that no longer exist. Animals stay, and so does everyone in a world a person made.
    db.prepare(`INSERT INTO leaving SELECT n.id FROM world_npcs n LEFT JOIN worlds w ON w.id = n.world_id
      WHERE (w.id IS NULL OR (w.created_by IS NULL AND n.world_id IN (SELECT value FROM json_each(?)))) AND COALESCE(n.archetype, '') NOT LIKE 'creature:%'`).run(places);
    const worlds = Object.fromEntries(db.prepare("SELECT world_id, COUNT(*) AS n FROM world_npcs WHERE id IN (SELECT id FROM leaving) GROUP BY 1").all().map((r) => [r.world_id, r.n]));
    const people = db.prepare("SELECT COUNT(*) AS n FROM leaving").get().n;
    const gone = (table, result) => { if (result.changes) rows[table] = (rows[table] || 0) + result.changes; };

    for (const [table, columns] of Object.entries(ABOUT_A_CHARACTER)) {
      for (const column of columns) if (has(db, table, column)) gone(table, sql(db, "DELETE FROM", name(table), "WHERE", name(column), "IN (SELECT id FROM leaving)").run());
    }
    // Their identity and the record of the life that ends here. The next start writes both again.
    if (has(db, "emergent_registry", "origin")) gone("emergent_registry", db.prepare("DELETE FROM emergent_registry WHERE origin = 'concordia' AND emergent_id IN (SELECT 'concordia:' || id FROM leaving)").run());
    if (has(db, "dtus", "type")) gone("dtus", db.prepare("DELETE FROM dtus WHERE type = 'concordia_character' AND id IN (SELECT 'concordia_life:' || id FROM leaving)").run());
    resetQuests(db, places, gone);
    resetRealms(db, places, gone);
    // What the old cast did to each other. Player deeds are kept.
    if (has(db, "world_consequences", "actor_kind")) gone("world_consequences", db.prepare("DELETE FROM world_consequences WHERE world_id IN (SELECT value FROM json_each(?)) AND actor_kind NOT IN ('player', 'user')").run(places));
    if (has(db, "world_buildings", "npc_occupant")) gone("world_buildings emptied", db.prepare("UPDATE world_buildings SET npc_occupant = NULL WHERE npc_occupant IN (SELECT id FROM leaving)").run());
    emptyBuildings(db, places, gone);
    gone("world_npcs", db.prepare("DELETE FROM world_npcs WHERE id IN (SELECT id FROM leaving)").run());
    db.exec("DELETE FROM leaving");
    if (!apply) throw Object.assign(new Error("only counting"), { counted: { people, worlds } });
    return { people, worlds };
  });
  let done;
  try { done = run.immediate(); } catch (err) { if (!err.counted) throw err; done = err.counted; }
  return { ok: true, applied: apply, ...done, rows };
}

/**
 * The old crowd got a house for every four people and a workplace for every trade, all around 0,0 even where the city is
 * a kilometre off. The plain ones nobody owns, rents, sells or built go (the ones named only after what they are); the
 * next start puts up what the new cast needs, around the city. Named buildings are the map and stay.
 */
function emptyBuildings(db, places, gone) {
  if (!has(db, "world_buildings", "deed_dtu_id")) return;
  const old = `SELECT id FROM world_buildings b WHERE lower(replace(name, ' ', '_')) = building_type AND is_seed = 1 AND owner_type = 'world' AND owner_id IS NULL AND deed_dtu_id IS NULL AND spawned_by_user_id IS NULL
    AND npc_occupant IS NULL AND COALESCE(monthly_rent_cents, 0) = 0 AND COALESCE(for_sale_price_cents, 0) = 0 AND world_id IN (SELECT value FROM json_each(?))
    AND NOT EXISTS (SELECT 1 FROM world_npcs n WHERE n.home_building_id = b.id AND n.id NOT IN (SELECT id FROM leaving))`;
  if (has(db, "building_rooms", "building_id")) gone("building_rooms", sql(db, "DELETE FROM building_rooms WHERE building_id IN (", old, ")").run(places));
  gone("world_buildings plain and empty", sql(db, "DELETE FROM world_buildings WHERE id IN (", old, ")").run(places));
}

/** Written quests are written again at the next start. Ones a removed character made up are dropped. */
function resetQuests(db, places, gone) {
  if (!has(db, "world_quests", "authored")) return;
  const old = "SELECT id FROM world_quests WHERE authored = 0 AND giver_npc_id IN (SELECT id FROM leaving)";
  for (const table of ["quest_objectives", "quest_rewards", "player_quests", "player_quest_progress"]) if (has(db, table, "quest_id")) gone(table, sql(db, "DELETE FROM", name(table), "WHERE quest_id IN (", old, ")").run());
  gone("world_quests", db.prepare("DELETE FROM world_quests WHERE authored = 0 AND giver_npc_id IN (SELECT id FROM leaving)").run());
  gone("world_quests reopened", db.prepare("UPDATE world_quests SET status = 'available', accepted_by = NULL, completed_at = NULL WHERE authored = 1 AND status = 'giver_dead' AND world_id IN (SELECT value FROM json_each(?))").run(places));
}

/** Realms ruled by characters are seeded again with their written rulers. One a player rules stays. */
function resetRealms(db, places, gone) {
  if (!has(db, "realms", "ruler_kind")) return;
  const old = "SELECT id FROM realms WHERE ruler_kind = 'npc' AND world_id IN (SELECT value FROM json_each(?))";
  for (const table of ["realm_territories", "realm_citizens", "realm_decrees"]) if (has(db, table, "kingdom_id")) gone(table, sql(db, "DELETE FROM", name(table), "WHERE kingdom_id IN (", old, ")").run(places));
  gone("realms", db.prepare("DELETE FROM realms WHERE ruler_kind = 'npc' AND world_id IN (SELECT value FROM json_each(?))").run(places));
  for (const table of ["faction_strategy_log", "faction_strategy_state", "faction_war_npcs", "faction_wars"]) if (has(db, table, table === "faction_wars" ? "side_a" : "faction_id")) gone(table, sql(db, "DELETE FROM", name(table)).run());
}
