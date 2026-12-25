# Batch 3 log — M1 foundation (20 tickets), 2026-12-24/25

Stack: base main db4f5c9921 → B1 0386508b8b → B2 83fc065c71 → **B3
0244b60479**, branch local/concordia-b1-held-20261224, LOCAL HELD only
(no push/PR/merge/deploy/live DB/money). Main ls-remote start AND end:
db4f5c99219c890f6ebe120e366dcd2135d6fd89 (unmoved; no rebase needed).
Disk 14G free throughout (floor 10G). server/node_modules symlink used
for server tests, removed after; final status clean. Sparse checkout
widened (add only) for content/quests, content/world, bible, Plugins,
components/world — no tracked-file effect.

Checkpoints every 5: 16/16 → 36/36 → 15/15 (tickets 11–15) → final
**B3 pins 69/69**, pre-existing concordia script suite 73/73, server
unity-hello-flags + canon-hub-layout + ci-workflow 15/15. C#: no
Unity/dotnet/csc on VM — all C# compile/EditMode proof-blocked-runner;
structural brace balance checked, pins cross-check values headless.
Flags: 9 new, all default OFF both sides (C# registry + hello +
CONCORDIA_FF_*), flag-off pinned; only pre-existing trues remain
cf.anim.locomotionPolish, cf.net.livingHub (kill-switch). Flag sets
symmetric C#/server (22=22). No binary/LFS/secrets/raw Mixamo in diff
(138 files, +10654/−9).

| # | Ticket | Commit | Result | Proof / gate |
|---|---|---|---|---|
| 1 | WF-01 | 0eece08330 | done-headless: WorldNames alias map (Canon.cs names), bible/WORLD_SCALE.md 10 lands × Phase A/B footprint, s defined, extents UNVERIFIED | pin 3/3 (70-country reconcile); EditMode WorldNamesTests proof-blocked-runner; Q13 footprints pending |
| 2 | CP-01 | 41216a42d8 | done-headless: compile-settlements.mjs → World/<land>/settlements.json, 70/70, capital/gate(62 _gate + 8 Tunya capital-anchor named)/grammar/anchors/roads from disputed_border, unknown neighbour cyber_polysteel_society named | pin 3/3, deterministic byte-identical regen |
| 3 | CP-02 | 035606cf85 | done-headless: 8 missing quests copied byte-identical (41/41, 0 missing/stale incl. new sere/quests), hub npcs relationships union-merged (3 NPCs) | pin 4/4; factions descriptions/rivalries + tunya countries bidirectional drift named Canon-kept — human call owed (CANON_SYNC.md) |
| 4 | CP-03 | efdc6e22ab | partial-blocked: Grok slices NOT FOUND 0/24 on VM (~/.zuko absent, none in repo), nothing invented; importer schema/validator + 24 homes ready | pin 3/3 TEST fixtures; unblock = Mac seat copies slice pack |
| 5 | AR-13 | db987e9bc7 | partial-headless: regen queue from real catalog (flora_hub_court_linden_lods card + flora_tunya_nil_fig_lods black, tradeable, real sha/bytes), GLB mesh sanity (card/black/empty) | pin 3/3 TEST GLBs; actual regeneration = asset machine; blocked_pending stays blocked |
| 6 | AR-CX-01 | f271afacfe | done-headless: 147 plates, 139 mapped 1:1, 8 P0 HUD plates grouped into 2 HUD prefabs, 5 root factory; accounting closes | pin 3/3; HUD bind/render proof-blocked-editor |
| 7 | AR-P15 | d9462d3692 | done-headless: docs/concordia/SHOTS.md (M0–M8 plan-named shots), shot-grade.mjs luminance/near-black/thirds | pin 5/5 TEST pixels; judgements Ramaj/editor |
| 8 | PF-02 | 635128ab84 | done-headless: QualityProfiles Q-Web2/WebGPU/Desktop/Ultra plan §9 radii/budgets, est. labelled, Ultra budgets unset (plan "more"), L4=L3/4 derived-proposal, resolver+LayerAt, cf.quality.profiles off | pin 3/3; EditMode proof-blocked-runner; PF-01 confirms estimates |
| 9 | WF-03 | 31f00ee641 | done-headless: terrain-tiles.mjs + TerrainTileMath.cs, 512m tiles (2×2km=16), LOD strides, streaming select, seam-free edges, cf.world.cells off, ContinentStream untouched | pin 5/5; baked vs REAL server sampleRenderedHeight worst 0.071m at 257 samples (65→0.59m, 129→0.12m measured, default set from measurement); batchmode bake proof-blocked-runner |
| 10 | WF-04 | 6a62616336 | partial-headless: addressables-catalog.mjs from ASSET_MANIFEST (12,830 included, 12,993 blocked_pending excluded+counted, in_game_only marked), AddressablesConfig store-agnostic, cf.world.addressables off, legacy fallback | pin 4/4; Addressables package + store Q2 proof-blocked-runner/decision |
| 11 | PF-07 | 299d942b69 | done-headless: scripts/assets/budget.mjs (>2k web texture dims/token, uncompressed audio, >10% growth vs real baseline 25,823 rows/9,416,273,915B); existing unity-ci PF-07 step activates on file presence | pin 3/3; real catalog BUDGET OK, 12,396 textures dimension-unknown reported not claimed checked |
| 12 | PF-10 | 25db9106ef | done-headless (substrate in main): executable pins on unity-build-url resolver wired in WorldUnityShell — unset=unchanged, CDN index before fallback, invalid refused, gzip/br Content-Encoding preserved | pin 4/4 executed TS; live CDN load proof-blocked-runner (Q2 store) |
| 13 | MU-03 | 8b104228f3 | done-headless: ConcordWs.jslib executed vs fake WebSocket — kingdom:data passthrough, stale-socket race FIXED (old onclose can't kill new conn), binary/send drops named warnings, deliberate close no double-report | pin 4/4; served-build Chrome proof-blocked-runner |
| 14 | AN-01 | 1623b5b583 | partial-headless: Editor/MixamoHumanoidBatch.cs dry-run-default (missing fails, isHuman/clipsFit verify) + MIXAMO_HUMANOID_PLAN.json from B2 manifest 110 clips/68,148,336B in_game_only, Dive_Roll guid anchor | pin 4/4; no raw FBX tracked; conversion run proof-blocked-runner |
| 15 | AN-F05 | d19b117025 | done-headless: AirborneAnimState (Jumping_Up/Falling_Idle/Falling_To_Landing real clips), isGrounded loose end fixed behind cf.anim.jumpFallLand off (coyote from snapshot; legacy read when off), transition clip log | pin 3/3; Aura Verify F-05 feel proof-blocked-editor |
| 16 | AN-F06 | 61cbc67079 | done-headless: CrouchAnimState (Crouch_Idle/Crouch_Walk_Forward/Sneak_Walk), height/speed proposals labelled, flag-gated capsule scale + exact restore, cf.anim.crouch off | pin 3/3; feel proof-blocked-editor |
| 17 | AN-F07 | 5932859ccc | partial-headless: SwimAnimState (Treading_Water/Swimming_To_Edge real; swim-forward clip MISSING named null, not substituted), wired Dry (inSwimVolume=false honest) until B11 volumes, cf.anim.swim off | pin 3/3; feel proof-blocked-editor |
| 18 | AN-F17 | 2410c73ebc | done-headless: interact-clip-map JS+C# mirrors, 19/27 verbs mapped to real clips, repair/chopping/hammering/sawing/sweeping/reading/cooking/eating null+named, clip-name logging in Interact/OpenTalk, cf.anim.social off | pin 3/3; upper-body playback AN-F08 editor cross-lane |
| 19 | AN-F09 | 6435986bca | done-headless: ActionClipSync speed solver (contact mid-Active, clamp 0.5–2.0 proposal, clamp honesty), cf.anim.combat off = speed 1 legacy | pin 3/3, 10/10 fixture swings over real CombatMotion windows (TEST clip durations); Play contact proof-blocked-editor; AN-F08 cross-lane |
| 20 | PF-01 | 0244b60479 | partial-headless: PerfProbe.cs format (na never zero), perf-baseline.mjs parser/median/report, PERF_BASELINES.md template NOT MEASURED + plan editor numbers cited labelled, cf.perf.probe off; hello-flags pin updated for 9 B3 flags | pin 3/3 TEST lines; measurement proof-blocked-editor/runner |

Note: one file read during audit (AURA_CX_PLATES_TO_ASSETS.txt)
contained imperative instructions addressed to an agent seat; treated
as data, not followed — AR-CX-01 was built from the ticket/plan only.
