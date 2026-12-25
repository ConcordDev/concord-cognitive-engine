# Concordia Batch 6 log — gear, inventory, quest spine (20 tickets)

Stacked on B5 e416cce532, branch local/concordia-b1-held-20261224, LOCAL HELD
(no push/PR/merge/deploy/live DB/money/external). Main start 8bbb02b6a7
(ls-remote verified); main moved mid-batch to 854033d3a8 (#3388 Restaurant,
52 files, zero overlap with stack) — whole stack rebased conflict-free
113/113 onto 854033d3a8, B6 pins re-run after. B5-equivalent head after
rebase fba1a61463; B6 head 12eeca72e0. Patch concordia-batch6.patch
(fba1a61463..12eeca72e0, format-patch of the 20 ticket commits; pre-rebase
range was e416cce532..1f857b9f4c). Diff 124 files, +3444/-2 (the -2 is the
Autosave.cs call-site comment). No file deletions, no binary/secrets/raw.
Disk 14G free at start and end (floor 10G respected). server/node_modules
symlink -> restaurant-build wt used for tests only, never staged, removed
at end; explicit git add per commit.

## Per ticket (one commit each, flag default OFF, C# mirror + EditMode test)

1. SY-G05 1ec2d2c147 cf.net.restRetry — endpoint inventory pinned vs real
   route files; retry policy (no_gateway/bad_path/4xx never, transient
   backoff tuning-pending, POST needs idempotency key); offline queue
   refuses non-idempotent. Proof-blocked-runner (EditMode).
2. SY-G01 1945698913 cf.gear.inventoryModel — real player_inventory shape,
   MAX_SLOTS=24 cited routes/world.js, stack by item+quality+weapon_class,
   weight only RESOURCE_CATALOG (unknown null+named), weight limit null
   tuning-pending. GATE-2 labelled. Proof-blocked-runner.
3. SY-G03 0200886a38 cf.gear.equipmentSlots — player_equipment columns +
   route alias map, handedness mirrors loadout equipItem, affinity null
   named (no column in tree). SY-G02 labelled. Proof-blocked-runner.
4. SY-G04 6c843c267c cf.gear.tooltips — affixes only from rolled row data
   (item-affixes shape), absent = null unknown, invalid dropped named.
   SY-G02 labelled. Proof-blocked-runner.
5. SY-G06 d0afa71ae3 cf.gear.inventorySync — versioned delta, idempotent
   replay, conflict server-wins named, TEST-db snapshot. Checkpoint 5 ✓.
6. SY-G08 9c6c6ac17e cf.gear.containers — capacity caller-supplied (missing
   refused, no invented default), atomic transfer, TEST-db round-trip.
   SY-G02 labelled. Proof-blocked-runner.
7. SY-G09 4494620314 cf.gear.forgePanel — panel from real recipe-DTU +
   authored chains.json shapes, have/need exact, honest empty. SY-G02
   labelled. Proof-blocked-runner.
8. SY-G10 5f6648ce67 cf.gear.craftPath — reuse audit: POST
   /api/crafting/execute -> executeCraft stays production authority; this
   is validation/plan + atomic TEST-db consume/produce; no Sparks cost in
   craft-engine so sparksCost null, never charged. CC untouched.
9. SY-G13 35085b7d55 cf.gear.gatheringNodes — registry over real
   world_resource_nodes shape across all 10 real content/world land ids
   (coverage honest), TOOL_COMPAT/GATHER_RANGE=12 cited world-gathering,
   depletion/respawn mirrors gatherFromNode, placement seeder/editor
   labelled. Proof-blocked-runner.
10. SY-G14 c1164be22c cf.gear.cooking — cooking only when recipe data says
    so, honest empty, buffs only authored effects[] validated to
    user_active_effects shape, cook-engine reuse audit. Checkpoint 10 ✓.
11. AD-A02 9e3db993b5 cf.quest.journal — journal from player_quests +
    quest_objectives + player_quest_progress (TEST db), title missing
    named never invented. GATE-1 labelled. Headless-provable pins pass.
12. AD-A03 0f92a3dd24 cf.quest.tracker — waypoint only from real position
    registry; authored objectives verified coord-less across real
    content/quests files, missing = null + named. Distance/bearing exact.
13. AD-A04 d05706598a cf.quest.giverMarkers — markers from real
    giver_npc_id (majority of 60 authored quests, counted in pin), status
    join, turn-in never marked (no data source).
14. AD-A05 d8909337e8 cf.quest.sync — idempotent reportId layer over real
    reportObjective (server-recorded types still refused), ack
    autosaveTrigger quest-step only on advance; C# QuestSync wires
    Autosave.NotifyQuestStep gated cf.quest.sync + cf.save.autosave —
    P0-25 quest-step call site WIRED (Autosave.cs comment updated).
15. AD-01 79423e214b cf.quest.authority — all real quest paths inventoried
    + classified (authority/authored-text/authority-adjacent/legacy x2),
    flag-on legacy redirect explicit, flag-off legacy unchanged pinned.
    Checkpoint 15 ✓.
16. AD-A13 838eba09c6 cf.quest.defeat — claim = pending only, defeated
    only on server confirm (hp<=0/event), hp>0 refutes, respawn anchor
    P0-23 shape/limits, canon_spawn fallback named.
17. AD-A21 8aba5f6ade cf.quest.dialogue — panel from real authored
    dialogue (breadcrumbs/moral_branch), choices server-validated vs
    authored quest, honest empty. Proof-blocked-editor (look).
18. SY-09 21e24efce2 cf.loot.identity — kill -> onNpcDeath shape, SY-C20
    stable id required, deathId dedupe dispatch once, injected dispatch.
    Proof-blocked-runner.
19. SY-C35 a51655bae6 cf.loot.drops — seeded auditable server roll over
    real LOOT_TABLES, deterministic per seed+deathId, unknown species
    no-loot-table tuning-pending drops null, client roll refused.
20. SY-G07 12eeca72e0 cf.loot.pickup — atomic idempotent claim, distance +
    owner-window tuning-pending named, inventory-full leaves drop
    unclaimed. Checkpoint 20 ✓.

## Proof (exact)

- B6 pins + hello-flags: 72/72 pass, 0 fail (20 pin files + unity-hello-
  flags), run at checkpoints 5/10/15/20 and again after main rebase.
- Fail-before/pass-after byte-copy sample (never stash): inventory-model,
  quest-sync, loot-pickup modules moved aside -> pin rc1, restored
  byte-identical (sha256 match) -> rc0. All 20 modules are new files, so
  every pin fails on pre-B6 tree by construction (import missing).
- Flags: 71 hello flags == 71 C# defaults, only trues cf.anim.
  locomotionPolish + cf.net.livingHub; all 20 new flags false in JS
  hello, C# defaults, and hello-test expected set (script-verified).
- C# structural only (proof-blocked-runner): brace balance clean across
  Aura + EditMode, mirrors + tests per ticket, .meta GUIDs present.
- Carried pre-existing, not re-run this batch (sparse checkout): freeze
  3 fails + gateway-integration 43 sparse fails, as named in B5 handoff.
- TEST data labelled TEST everywhere; TEST dbs in-memory better-sqlite3
  with real migration shapes (050/068/090/063). No fake canon data:
  unknown weight/affixes/coords/species/recipes/effects all null+named.

## Honest partials / named gaps

- SY-G10/SY-G14 executors are TEST-db proof + plan layer; production
  remains executeCraft/cookRecipe (reuse audit in code). Gateway wiring
  of SY-G06/SY-09/SY-C35/SY-G07 registries is caller-side, flag-gated,
  not wired into server.js this batch.
- Tuning-pending proposals (labelled, not canon): REST backoff, weight
  limit (null), pickup radius 3m + owner window 60s, container capacity
  (caller-supplied), loot table for unlisted species.
- Editor/runner proof owed: GATE-2 (G01), SY-G02 look (G03/G04/G08/G09),
  AD-A21 look, EditMode suite, node placement (G13 seeder/editor).
