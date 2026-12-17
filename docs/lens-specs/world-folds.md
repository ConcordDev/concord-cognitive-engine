# Concordia (world): lenses that move in

Concordia (the `world` lens) has no product sheet yet. When it gets one, that sheet absorbs this page. Each lens below leaves the shelf and becomes a place inside Concordia. Places named here: the world menu (Esc, which today holds Resume, Settings and accessibility, Advanced OS tools and Leave), the Advanced OS tools tabs (Hub, District, Explore, Streams), and in-world stations (`lib/station-lens-registry.ts`, a building that opens a lens inside the world).

## Folded lenses

### codex (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Browse the canon by world, kind, text and tag, with related entries by shared tag: `lore.list`, `lore.facets` | World menu, Codex, Browse canon |
| The load-bearing events: `lore.spine` | World menu, Codex, The Pillars |
| One entry by link: `lore.get`, the `?id=` deep link | Opens over the world as a Codex page; quest and NPC lore links land here |
| Bookmarks (per-user `codex` / `bookmark` records) | World menu, Codex, Bookmarks |

### crafting (from STANDALONE_APPS_SORT)

Concordia already has the place: the station "The Workshop" (building `workshop`) opens `crafting`.

| Capability | Where it lives |
|---|---|
| Pieces on the bench: design, rename, delete, publish, project record (materials, steps, status, photo, notes) through `/api/crafting/design`, `/api/crafting/recipes`, `/api/lens/crafting` | The Workshop, Bench |
| Assembly grid patterns: `grid_save`, `grid_list`, `grid_delete` | The Workshop, Assembly Grid |
| Recipe discovery: `discovery_combine`, `discovery_list` | The Workshop, Discovery |
| Batch crafting: `queue_add`, `queue_list`, `queue_remove`, `queue_craft_all` | The Workshop, Craft Queue |
| What I can make now: `craftable_now` | The Workshop, Craftable Now |
| Quality and crit rolls: `quality_tiers`, `quality_roll` | The Workshop, Quality Tiers |
| Gathering list netted against inventory: `gather_plan` | The Workshop, Gather Plan; gather-node hints show as map pins |
| Favorites and history: `favorite_toggle`, `favorite_list`, `history_list`, `history_clear` | The Workshop, Favorites & Log |
| Forge against the player's inventory: `/api/crafting/recipes`, `/api/crafting/execute` (the unmounted `ForgePanel`) | The Workshop, Forge |
| Crafting skills and training: `/api/crafting/skills`, `/api/crafting/skills/train`, `/api/worlds/skills/mine` (the unmounted `SkillsPanel`) | The Workshop, Skills |
| Character level and resource bars: `/api/crafting/character`, `/api/crafting/resource-bars`, `/api/crafting/upgrade-bar` | The player status HUD |
| Personal recipe locker and cooking: `/api/personal-locker/dtus`, `/api/world/cook` (the unmounted `MinePanel`) | The Workshop, Locker |
| Recipe authoring (the unmounted `AuthorPanel`, `RecipeLedger`) | The Workshop, Author |
| Selling and buying recipes and goods for CC: `/api/personal-locker/dtus/:id/list-on-marketplace`, `/api/marketplace/purchaseWithRoyalties` | Concordia's in-world market; waits on money work (CC is the USD-pegged coin) |

Dropped: `list`, `counts` (the locker returns more), `marketplace_browse` (a second, inconsistent browse path), `forge_preflight` (weaker than the Forge's own have-versus-need check).

### narrative-walk (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| The story trail over the 11 bundled cinematics: begin, next, back, start over, walk again (client director `playSequence`, no server actions) | World menu, Story trail; each step plays in the world through the cinematic director |
| Steps walked and the open step (kept on the device) | World menu, Story trail, progress line |
| Keep a record of the trail (`KeepRecordActions`) | World menu, Story trail |

Nothing dropped. The manifest marks its data `SIM_GRADE_A` (authored, not real data), which suits a game story.

### world-creator (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Drafts from blank or a template: `templates`, `draft-create`, `draft-list`, `draft-get`, `draft-update`, `draft-delete` | World menu, Make a world, Drafts |
| Place things on the map: `prop-place`, `prop-move`, `prop-remove`, `spawn-add`, `spawn-move`, `spawn-remove`, `zone-add`, `zone-move`, `zone-remove`, `npc-place`, `npc-move`, `npc-remove` | Make a world, scene editor |
| Factions: `faction-add`, `faction-remove` | Make a world, scene editor, Factions panel |
| Biomes and climate preview: `biomes`, `biome-preview` | Make a world, scene editor, Biome panel |
| Ready check, publish and playtest: `playtest-check`, `draft-publish`, `POST /api/worlds` | Make a world, Playtest (mints the world and drops the player into it) |
| Public worlds to visit: `discover` | Advanced OS tools, Explore (with the sub-worlds the merge map also moves in) |

Dropped: the Inspiration tab (a Reddit worldbuilding feed, not a job).
