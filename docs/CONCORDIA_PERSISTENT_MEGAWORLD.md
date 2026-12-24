# Concordia: Persistent Megaworld

**Status:** locked architecture (owner, 2026-09-12). Spine of the laws is pinned by `server/tests/concordia-megaworld.test.js`.
**Not a map generator.** The goal is: generate a giant world, let people inhabit it, and make every inhabited place become part of the world’s permanent history.

This doc is the live Concordia arc. It does **not** replace `docs/archive/LIVING_SOCIETY_PLAN.md` (labor → pay → grievance → chronicle) or `docs/CONCORDIA_UNITY_BUILD_PLAN.md` (AAA client + A/B/C). It unifies them under one topology: **one continuous physical universe**, with the existing engines as regions, settlements, memories, and a consequence→presentation pipeline.

Do not rebuild `settlements`, `world_chronicle`, `world_consequences`, `npc_memories`, `world_buildings`, `procgen-settlements`, `fauna-spawner`, `creature-needs`, `npc-needs`, `food-web`, or faction strategy. Compose them.

---

## 0. The product

Wherever the player walks, something can happen — and if people stay, the place acquires a past.

World identity is a **spatial field**, not a door to another map. Walking changes the physics. Unity **reveals** kernel state. It does not invent towns, mourners, species, founding myths, or a “−42% Magic Damage” sticker standing in for the field. Empty stays empty. Abandoned stays in the row.

---

## 1. Architectural laws

1. **One megaworld.** The named “worlds” (Hub, Ruins, Tunya, Fantasy, …) are **regions / civilizations** inside one universe, not disconnected game maps.
2. **The Concord Link is infrastructure.** Physical travel is the default. Ordinary regions do not teleport. Core-civilization Link gates are the only fast travel. Crossing a gate is entering another civilization, not loading an unrelated game.
3. **Flower Law is Hub-only.** Outside the Unburned Court: free will, local law, local culture, local politics. Live steel is allowed. Pinned: `flowerLawGoverns` in `server/lib/concordia-megaworld.js`.
4. **Geography is persistent.** A `world_seed` produces terrain/water/roads/sites once. Regenerating the same town differently on each visit is a bug.
5. **A settlement is a historical object**, not `spawnTown(x,y)`. Founding writes a row. Abandonment sets `status`, never `DELETE`.
6. **Places remember.** NPC memory (`npc_memories`) is necessary and not sufficient. The location itself keeps a chronicle.
7. **Every important act writes the consequence graph** already in `world_consequences` (`server/lib/world-consequence.js`, mig 416). Kill does not end at `hp = 0`.
8. **Inhabitation is simulated.** Land → water → food → roads → opportunity → migration → housing → families. Do not decide “here is a town, insert 30 NPCs” as the live path.
9. **Settlements grow, decline, split, or die — and remain.** Village → city, or village → abandoned. The original id stays queryable.
10. **Abandoned places stay physical.** Buildings, roads, graves, ownership history, stories. Wildlife or bandits may move in. A later faction may rebuild.
11. **Simulation must hit presentation.** Population/economy/war change what Unity shows. The renderer is not a second world.
12. **Kingdoms emerge from places.** Borders come from settlement ownership, force, geography, diplomacy, inheritance, conquest, migration, rebellion, resources, trade — not a menu that paints a map color.
13. **Dynasties attach people to places.** Who founded it, who ruled, who was murdered there, who saved it.
14. **The world is queryable.** “Why is this town here?” / “Why is this ruin abandoned?” traces real rows, or returns honest emptiness.
15. **LOD never erases history.** L0 vicinity full sim, L1 nearby detailed, L2 regional aggregate, L3 distant statistical. A distant village summarized as `population: 817` still has its chronicle when the player arrives.
16. **Cold-start and 100-hour tests are acceptance**, not slogans. They are named below. They are **not yet run** as live certification.
17. **World identity is a spatial field, not a separate map.** Every point on the megaworld has overlapping civilization influences (`fantasyInfluence`, `crimeInfluence`, …). Local rules are derived from those values. Hard borders are a presentation bug. Pinned: `server/lib/concordia-world-field.js`.
18. **Geographic effectiveness is physics, not a player debuff.** Native strength × local physics × distance from origin × environmental adaptation. The same formula applies to a player, an NPC, a boss, a dragon, a summon, a faction army, and equipment. Location is a gameplay stat because the world-field is different there.
19. **A creature is a persistent organism, not a spawn.** Genome → organism → ecology → civilization → history → presentation. Death tombstones; it does not DELETE. Missing prey / pack / territory stay empty. Pinned: `server/lib/concordia-organism.js`.
20. **A person runs the same world.** Person → needs → action → consequence → memory → place → history → presentation. The two loops meet at WorldField + `world_consequences` + place. Concordia does not have a separate “creature system,” “NPC system,” “economy system,” and “world system.” It has one living world.

---

## 2. Honest substrate map (LIVE vs GAP)

Audited 2026-09-12 against source. If this table disagrees with the tree, the tree wins — fix this doc in the same commit.

| Law | Already real | Honest gap |
|---|---|---|
| 1 Topology | Inventory is **user-global** across worlds (CLAUDE.md). Concord Link messages/items exist (`routes/concord-link.js`). CrossRing walks cargo/rumor between Unity `WorldId`s. Unity `ContinentStream` keeps civilizations on one plane. `Travel` is Bind+Teleport only; `_world.Build` is **boot-only** (never mid-session). Kernel `CURRENT_TRAVEL_MODE` is `continent_stream`. | Continuous heightmap continents are not presented — playable compression is 0.55 m/km. |
| 2 Link vs walk | Gates + CrossRing. `WorldBook.Folder` maps Hub→`concordia-hub`, Frontier→`concord-link-frontier`, etc. Ring `WorldGate` trigger teleports; walking between gates SoftEnters. | Fast travel is the Link gate. Overland is the road. |
| 3 Flower Law | Hub `steelLive = false`; every other `Canon` world `steelLive = true`. Sere law text: Flower-law is the Court only. | Law lives in Unity Canon + HUD copy. Server `flowerLawGoverns` is the kernel pin. |
| 4 Persistent geography | `world_terrain_deformations` + `world_water_cells` (mig 281) are delta-over-seed. `procgen_regions` persist. | No single `world_seed` → continent → settlement-site pipeline that stamps identity. Two settlement systems: Living Society `settlements` (mig 287) vs `procgen_settlement_npcs` (region NPC packs). |
| 5 Settlement entity | `settlements` cluster (mig 287) + identity (`status`, founders, abandoned_at — mig 446) + `region_id` (mig 447). `foundSettlement` / `abandonSettlement` keep the row. | Village→city ladder / split successor states still GAP. Food/water/security columns stay empty. |
| 6 Place memory | `world_chronicle` (mig 286) + composers. `npc_memories` (mig 417). | Chronicle is **world-scoped**, not settlement-scoped. No mill-built / charter / plague-rebuild chain on a place id. |
| 7 Consequence graph | **Shipped.** `world_consequences` (mig 416) + `recordConsequence` / `recordLeaderDeath` + `consequence-apply.js` → schedules + memories + relation axes. | Not every kill/trade/founding writes it. `location` is a string, not a settlement FK. Unity does not show “this shop has been closed since…”. Plan A8 in `CONCORDIA_UNITY_BUILD_PLAN.md` that still says “missing unifier” is **stale**. |
| 8 Inhabitation | Civilian roster, labor→`world_buildings.construction_progress_pct`, crops, scarcity, employment edges, migration mig 168, `population-migration-cycle`. **W1:** `spawnSettlementForRegion` founds or joins a `settlements` row (mig 447 `region_id`). | NPC packs are still 3–5 archetypes in a disc — wrapped, not enlarged. |
| 10 Abandon ≠ delete | `decaySettlementForRegion` tombstones `procgen_settlement_npcs` **and** `abandonSettlement` on the joined row. Buildings collapse via `applyStructuralStress`. | Unity ruin meshes are a label (`status=abandoned` / “ruins remain”), not a second building set. |
| 11 Presentation | Unity presents kernel tombs, gossip, banners, fauna genomes, LOD Real/Bulk/Virtual (`WorldClock.LodAt`). HUD shows WorldField physics language. Abandoned count from `kingdom:data`. | Growth still does not add houses the kernel does not have. |
| 15 LOD | Unity `SimLod { Real, Bulk, Virtual }` at 28m / 70m. World shards + `PER_WORLD_WRITE_TABLES`. **W4:** `regionalSummary` keeps chronicle ids; food/wealth stay empty. | Distant Virtual NPCs rewind to home; L3 statistical food/wealth still empty. |
| 16 Tests | Heartbeats exist; world continues in `WorldMemory` slices. Mechanism pin: abandoned rows survive a simulated 7-day timestamp. | 7-day / 1-year / 50-year **live** cold-start **not run**. 100-hour return **not run**. Do not claim them. |
| 17 WorldField | Kernel `fieldAt(x,z)` + `localToMegaworld` (W3-thin in-region sample). Combat samples `applyGeographicDamage`. Unity `WorldField.cs` presents the same constants. Hub is a suppression well. Streamed present metres map through `MegaworldMap.PresentToKm`. | `isAvailableIn` still **hard-forbids** magic in authored `magic_level: none` worlds (crime). The field degrades; the discrete leftover still forbids. |
| 18 Geographic effectiveness | **W7 wired.** HTTP combat + Unity dummy/HP authority sample the field. Actor-kind-blind. HUD speaks physics (`explainGeographicEffectiveness` / `WorldField.HudLine`). | Boss retreat-to-home-field is the FaunaLife habitat retreat, not a named boss AI. |
| 19 Organism | **W8:** fauna-spawner inserts stamp `species_id` and `recordOrganismBirth`. Death still tombstones. Catalog honesty (no invented Gloom Stalker prey). Unity FaunaLife reads habitat fitness. | Quota top-up still exists (now with organism ids). Morphology from genome×field is later — CreatureCompiler is the other client branch. |
| 9 Growth / death | Vacancies on NPC death. Movements / uprisings. Realm health symptoms. | No Village→Town→City ladder, no split/successor states as settlement rows, no ghost-town status. |
| 12 Kingdoms | Realms, vassalage, faction strategy, `concordia-kingdom-snapshot.js`. Overlay of kernel `status` on authored settlements. | Borders are not an emergent mesh of settlement ownership. |
| 13 Dynasties | Aging/dynasty mig 181, inheritance, Voss authored lore. | Dynasty↔place history is lore, not `founders_json` on the settlement. |
| 14 Query | Chronicle macros, realm health, consequence list. `whyPlace(settlementId)` is the spine. | Must not invent a spring/road story when beats are empty. |
| 20 Person loop | `npc-needs.js` (16 need kinds). Utility + routines. Consequence graph. Place chronicle. | Person action does not yet always write `world_consequences`. The two loops share the field in the kernel; Unity FaunaLife / NpcLife are still local presenters. |

---

## 2.1 WorldField (continuous physics)

```
WorldField { hub, fantasy, crime, cyber, superhero, frontier, tunya, sovereign, lattice, sere }
```

Hub at the origin. Gated civilizations sit on the Canon ring (`MEGAWORLD_KM.civilizationRadius`). Sere has **no Link gate** — off-ring, still a field center. Influences are gaussians. Adjacent civs share a **transition band**. Opposite civs (Fantasy ↔ Crime) do not share a border; the walk crosses neighbors and the Hub well. That is the ring, not a missing feature.

```
native strength
  × local physics     (blend of authored skill_affinity, sharpened so cores stay themselves)
  × home-field presence
  × adaptation floor
= effective
```

`explainGeographicEffectiveness` speaks in physics (“local magic is 0.12; you trained in fantasy”). It does not mint a combat-log debuff.

Live combat samples `applyGeographicDamage` (W7). Discrete `cross-world-potency.js` remains the kill-switch fallback (`CONCORD_GEOGRAPHIC_FIELD=0`). Unity present metres map through `MegaworldMap.PresentToKm` when `ContinentStream` is live. `_world.Build` is boot-only; Travel is Bind+Teleport.

---

## 2.2 One living world (organism loops)

```
Genome → organism → ecology → civilization → history → presentation
Person → needs → action → consequence → memory → place → history → presentation
```

They meet at `sharedWorldSurface(x,z)` (the field) and `world_consequences` (the graph). A Gloom Stalker walked from Fantasy toward Crime is the same catalog id; habitat fitness and magic coupling change because the **environment changed under it**. Prey stays empty until a food-web edge or catalog list exists. Pack/territory stay null until authored.

`fauna-spawner` still tops up quotas, but each insert now has a species id and writes `birth` on the existing consequence graph (W8). Do not invent prey.

Unity `FaunaLife` / `NpcLife` **reveal**. They do not invent a hunting list or a mourner. Low habitat fitness retreats toward home.

---

## 3. Hierarchy (persist at each level)

```
Megaworld (one universe, one seed)
  → continents / landmasses
    → regions (today’s WorldId / content folder)
      → kingdoms / republics / tribes
        → provinces
          → settlements          ← historical object
            → neighborhoods
              → buildings / interiors
                → inhabitants
```

Once generated, **identity is the row**. The generator may propose a site; after `foundSettlement` the coordinates and name are facts.

---

## 4. Settlement identity (target shape)

Mig 287 remains the cluster. Mig 446 adds identity columns. Do not create a second `towns` table.

```
Settlement {
  id, world_id, region_id,
  location (center_x, center_z, radius_m),
  founding_date (created_at / founded_at),
  status: active | abandoned | conquered | ghost,
  population,          -- counted, never invented
  culture, government, faction_id, realm_id,
  former_names_json, founders_json,
  abandoned_at, destroyed_at,
  buildings, households, …   -- existing world_buildings / world_npcs joins
  history                  -- settlement_chronicle
}
```

`destroyed_at` means collapsed / razed **presentation**, not missing from the database.

---

## 5. Place chronicle + consequence graph

Two stores, one story:

1. **`settlement_chronicle`** — beats that happened *here* (founded, mill, raid, charter, plague, annex, abandoned). Composers in `lib/chronicle/compose.js` may only use payload fields.
2. **`world_consequences`** — actor/action/target/location/time/witnesses/immediate/long-term. Already the cross-domain bus. New actions on the spine: `settle`, `abandon` (plus existing `kill`, `build`, `destroy`, `war`, `succession`, …).

Example (must be earned, not scripted):

```
player kills merchant
  → recordConsequence(action: "kill", location: settlementId, witnesses: […])
  → applyConsequence → npc_memories + schedule rewrite
  → settlement_chronicle beat only if the payload has the death
  → Unity shows a closed stall iff that beat exists
```

Years later, `whyPlace` can return “this stall has been closed since the killing of …” **only if those rows exist**.

---

## 6. Presentation pipeline

```
WORLD SIMULATION  →  WORLD STATE  →  CONSEQUENCE GRAPH
        →  PRESENTATION STATE  →  UNITY
```

`presentationForSettlement` reads identity + chronicle + live NPC count. It does not spawn a town because the function was called. Unity dresses **that** payload: buildings, damage, banners, graves, crowds, abandoned structures, construction, wildlife.

When W7 lands, Unity also dresses **the field**: magic density, tech density, transition weather, faction banners, weakening of *every* combatant. The renderer still does not invent the number.

Current Unity `Travel` is **continent_stream** (`ContinentStream` Bind+Teleport to Present). Walking SoftEnters. Link gates remain the only teleport. Both paths `JoinWorld` over `/unity-ws` (EnsureConnected + `scene:request`). Kernel `notePlayerWorld` stamps `player_world_state` so Concord combat, 2B, presence, and `getActiveWorldForPlayer` follow the presenter. WorldField is sampled at the feet. Overland *intent* (`intendedTravelMode`) is still link-vs-walk law, not a heightmap continent.

---

## 7. LOD

| Level | Meaning | Today |
|---|---|---|
| L0 | Player vicinity, full bodies | Unity `SimLod.Real` (< 28m) |
| L1 | Nearby settlement, detailed | `Bulk` (< 70m) — motion throttled, not a town ledger |
| L2 | Regional aggregate | **Missing** (shard ticks the full world, not a summary row) |
| L3 | Distant statistical | **Missing** |

Aggregation must store `population / food / wealth / stability / war_risk` **and** keep chronicle ids. Expanding L3 back to L0 reconstitutes from rows, it does not reroll the town.

---

## 8. Execution order (unify, don’t greenfield)

| Wave | Exit | Status |
|---|---|---|
| **W0** | Laws in code. Settlement status + abandon-not-delete. Place chronicle. `whyPlace`. `settle`/`abandon` consequences. Unity Travel labeled region-rebuild. Tests. This doc. | **This PR** |
| **W0-field** | `fieldAt(x,z)`. Hub well. Geographic effectiveness, actor-kind-blind. Authored affinities. Canon bearings. Discrete potency left as live combat. | **This PR** |
| **W0-organism** | Two loops named. `organismInField`. Gloom Stalker catalog honesty (no invented prey). Death tombstones. `birth`/`hunt` on the existing consequence graph. | **This PR** |
| **W1** | `spawnSettlementForRegion` founds or joins a `settlements` row (no second identity). Population counted from NPCs. | **This PR** |
| **W2** | Unity presents `status` (active vs abandoned ruins remain). No despawn of the settlement id. | **This PR** (HUD / kingdom overlay; no invented houses) |
| **W3** | Continuous topology: walking the region does not call `_world.Build`. Link gates remain the only fast travel. Megaworld (x,z) reaches the kernel. | **shipped** — `ContinentStream` + SoftEnter + Travel Bind+Teleport. Kernel `CURRENT_TRAVEL_MODE = continent_stream`. Heightmap still compressed (0.55 m/km). |
| **W4** | L2/L3 aggregates that retain chronicle ids. | **thin shipped** — `regionalSummary` counts + chronicle ids; food/wealth empty |
| **W5** | Cold-start: new seed, run sim 7 days (then 1 month / 1 year as capacity allows). Inspect settlements, deaths, abandonments **without authored history**. Walk it. | **not run** (mechanism pin only: abandoned rows survive a backdated timestamp) |
| **W6** | **Come back 100 hours later.** Help a farmer, leave, return. The place continued. Memories and buildings match the ledger. | **not run** |
| **W7** | Combat, NPCs, bosses, summons, faction armies sample `geographicEffectiveness`. A boss far from home is weaker too, and may retreat toward its field. Unity presents the field (no fake percent sticker). | **This PR** |
| **W8** | Fauna-spawner founds organism rows (no anonymous quota as the live path). Death/birth always hit the graph. Field-coupled habitat. Unity FaunaLife reads `organismInField`. Morphology from genome×field is later — do not fake unique GLBs. | **This PR** (quota remains; births are organisms) |

Do not claim W5/W6. Do not claim CK3 borders or 20 million NPCs.

---

## 9. Anti-patterns

- Regenerating a town on visit.
- `DELETE FROM settlements` on decline.
- Fabricating a founding myth in `whyPlace` when chronicle is empty.
- Unity spawning houses the kernel does not have.
- Treating `Travel(WorldId)` as overland.
- A second consequence table next to `world_consequences`.
- Dropping 30 NPCs as “a town” (`procgen-settlements` current spawn is the known offender — wrap it in W1, do not enlarge it).
- Flower Law outside the Hub.
- Claiming the 100-hour test passed because WorldMemory has a JSON slice.
- Treating a named WorldId as a disconnected game map.
- A player-only magic debuff. If the field does not hit a boss, it is not the field.
- A second skill-affinity table next to `content/world/*/meta.json`.
- Wiring `geographicEffectiveness` into combat and claiming Unity already walks the supercontinent.
- A HUD sticker (“−42% Magic Damage”) as a substitute for local physics.
- Topping up anonymous fauna as if that were a persistent organism (`fauna-spawner` current path — wrap in W8).
- Inventing prey / pack / territory from flavor prose (`starting_behavior`).
- `DELETE FROM world_npcs` on a creature death.
- A second creature identity table next to `world_npcs`.

---

## 10. Pins

- Topology + Flower Law + abandon-not-delete + whyPlace emptiness + W1 join + W4 summary: `server/tests/concordia-megaworld.test.js`
- WorldField + geographic effectiveness (actor-kind-blind, Hub well, authored affinities, W3-thin map, W7 combat wire): `server/tests/concordia-world-field.test.js`
- Organism loops + Gloom Stalker catalog honesty + death remains + W8 birth: `server/tests/concordia-organism.test.js`
- Discrete WorldId potency (kill-switch fallback): `server/tests/cross-world-potency.test.js`
- Consequence graph (existing): `server/tests/world-consequence.test.js`
- Settlement composition / vacancy (existing): `server/tests/settlements.test.js`
- Procgen NPC tombstone (existing decay path): same megaworld test file
- Unity Travel still rebuilds (honest current mode): `server/tests/concordia-world-life.test.js` + comment on `ConcordiaGame.Travel`
