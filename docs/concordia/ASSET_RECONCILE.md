# Concordia asset reconcile — P0-06

**Seat:** B4 (build), under the founder ruling of 2026-12-01 (P0-06 + P0-07
seated at B4 in dependency order). **Date:** 2026-12-01.
**Method:** read-only inventory of the Mac-side sets (Gate-0), every count
taken from the file or manifest named beside it. Counts are recorded as
found; nothing was bent to the plan figures.

**Where the sets live.** The generation checkout is
`/Users/dutch/concord vs code/concord-cognitive-engine` (identified from a
Tripo metadata file's own recorded paths). The fleet worktrees under
`~/concord-wt/` are sparse checkouts whose binary assets are Git LFS
pointer stubs (131–132 B); every count below is from the generation
checkout, where the files are real, unless stated otherwise.

## The headline question: 953 vs 400

There are not two rival catalogs. There is **one** Grok-era authoring
catalog, held in two copies with byte-identical index files:

- `~/.zuko/asset-catalog/` (the working copy), and
- `apps/concordia-living-world/unity-client/Assets/Concordia/Generated/AssetCatalog/`
  (the in-tree copy) — `CATALOG_INDEX.json` is 40,174 B in both, the
  mission report 39,493 B in both.

It is a **prompts catalog, not a file catalog**: every slice of
`FULL_ASSET_MISSION_REPORT.md` closes with "No meshes." Its numbers:

- **953** = the final PROMPTS_INDEX count (cycle 2, 2026-09-25) — assets
  *specified*, prompts authored against
  `~/.zuko/native-bible/aura/PROMPTS_INDEX.json`. The catalog header
  (`prompts_index_count: 953`) and `ASSET_STATE.json` agree; the run was
  paused by Ramaj on 2026-09-26 with slices A01–A22 complete (A23 died on
  a 402).
- **517** = the catalog's own category entries in `CATALOG_INDEX.json`
  (characters 124 · architecture 122 · audio 44 · terrain 42 · creatures
  39 · props 38 · vehicles 36 · ui 29 · vfx 19 · weapons 18 · animations
  6 · world_forge 0).
- **400** = an intermediate count in the same lineage: the mission
  report's cycle-0 history reads "763 (was 354, then 400, then 408, …)".
  The "953 vs 400" discrepancy is two snapshots of one growing prompts
  index, not two inventories of files.

## The generated sets (files that exist)

All under `Assets/Concordia/Models/` in the generation checkout, except
Tripo. The server's own consumers name these paths
(`server/scripts/register-external-assets.mjs`,
`server/lib/asset-gen/organic/generate-organic.js`).

| Set | Manifest | Assets in manifest | Files on disk | Notes |
|---|---|---|---|---|
| Organic (FLUX.1-schnell → TRELLIS) | `Models/Generated/ORGANIC_MANIFEST.json` (260,916 B) | **125** | **125 .glb** (real, MB-scale) | Per-row license: FLUX.1-schnell (Apache-2.0) concept; TRELLIS/TRELLIS.2 (MIT). Rows carry `lodsFile` + `conceptFile`. |
| Meshy (text-to-3D, PBR refine) | `Models/Meshy/MESHY_MANIFEST.json` (67,661 B; its own `count` field: 33) | **33** (28 fauna + 5 bosses) | **66 .glb** = 33 source + 33 `_lods` derivatives | License per the manifest header: Meshy paid-plan output, commercial use per Meshy ToS for the account holder. |
| Tripo | one `<name>_metadata.json` per model (Tripo task records, 2026-09-18) | **12** | 12 folders in `Assets/Generated_Models/` (FBX + PBR textures, via LFS) | The "separate unlocated set" of the older notes: located — it was in the tree the whole time. |

**The 125 / 66 / 33 / 12 settlement.** The dossier's figures were file
counts; the manifests count assets:

- 125 FLUX/TRELLIS on disk = 125 organic assets (files = assets here,
  because each asset's on-disk GLB is its `_lods` build).
- 66 Meshy on disk = 33 assets × 2 files (source + LODs build). The
  dossier's "56 fauna / 10 bosses" is the same doubling at category
  level (28×2 / 5×2).
- **170 = 125 + 33 + 12** — the generated total, confirmed independently:
  the HubKit manifest's `Concord-generated (owner)` license class counts
  exactly 170 entries, authored 125 organic + 33 Meshy + 12 Tripo.

## HubKit

`Assets/StreamingAssets/HubKit/MANIFEST.json` (244,532 B) is a **union
catalog of 966 GLB entries**, each row carrying stem, file, license,
author, source:

- Authors: Kenney 368 · Poly Haven 345 · Quaternius 80 · Meshy 33 ·
  Concord organic 125 · Tripo 12 · Kay Lousberg 2 · Mixamo 1.
- Licenses: CC0 795 · Concord-generated (owner) 170 · Mixamo 1.

On disk in the generation checkout, `StreamingAssets/HubKit/` holds
**789 real .glb files**. The 966 − 789 = 177 delta is: the 170 generated
entries, which live under `Models/` rather than in the HubKit folder,
plus 7 further entries with no file in the folder — the per-file diff is
enumerated mechanically by P0-07's orphan report rather than by hand
here. (In the fleet worktrees the same folder reads as 789 LFS pointer
stubs; the binaries exist only where LFS objects were fetched — the
generation checkout.)

## CX plates

`Assets/Concordia/Generated/CX_MANIFEST.md` is a coverage audit of
**142 unique `CX_` photoreal plates** (+5 tile verification images).
These are images, not meshes; they enter the rail manifest under their
own family in P0-07 so the count is carried, not lost.

## FreePacks

`Assets/Concordia/FreePacks/` holds 13 pack folders (ambientCG · Audio ·
Fauna · FoozleUI · GameIcons · Kaykit · Kenney · KenneyUI · Nature ·
Polish · Props · Quaternius · TinyRPGUI) plus its own index,
`AURA_MANIFEST.json` (24,476 B), which P0-07 reads as the family's source
list.

## The rail's first set (already manifested)

`apps/concordia-living-world/unity-client/ASSET_MANIFEST.json` (P0-04)
carries **223 rows**, all family `animations/mixamo`, all source
`backup/aura-wt-20261103`, all `license_class: in_game_only`, each with
sha256 + bytes. That set is carried forward unchanged by P0-07.

## The rail store

The store root is configuration only (`--store` flag or
`CONCORDIA_ASSET_STORE`; `docs/concordia/ASSET_RAIL.md`). **No
`objects/<sha256>` store directory was located on this Mac** in the
Gate-0 inventory (home, ops tree, worktrees, generation checkout). The
store is build-machine state from the P0-04 work; the in-git manifest
above is the rail's record of truth for the 223 — every file on the rail
carries its hash there, which is this ticket's done-test. Rebuilding a
store from the working tree is a `push-assets` run against the
regenerated manifest, not a reconcile input.

## What P0-07 consumes from this reconcile

`scripts/assets/build-manifest.mjs` regenerates the single
`ASSET_MANIFEST.json` from: the 223 Mixamo rows (carried forward) ·
ORGANIC_MANIFEST.json (125) · MESHY_MANIFEST.json (33, source GLBs; the
`_lods` builds ride as each row's LOD tier) · the 12 Tripo metadata
records · HubKit MANIFEST.json (966, with on-disk presence settled per
file) · FreePacks' AURA_MANIFEST.json · CX_MANIFEST.md (142 plates) —
plus an orphan report: files on disk in the swept folders that no source
list names, and source-list entries with no file, each explained class
by class. License classes follow the plan table (Mixamo in_game_only;
Meshy blocked_pending until Q8 resolves; HubKit per its manifest rows;
CC0 packs tradeable).

## Batch-2 remainder (2026-12-24): Mixamo characters manifested

The reconcile above left the Mixamo character set unsettled. It is now
recorded metadata-only, same rail discipline as the clips (P0-05):

- **108 Mixamo characters**, 3,836,034,400 bytes total (50 under
  `Generic_Bodies/`, 58 named characters at the set root), hashed
  2026-12-24 from the operator's local set with
  `scripts/assets/mixamo-metadata.mjs`.
- Record: `docs/concordia/mixamo-characters-manifest.json` — every row
  family `characters/mixamo`, `license_class: in_game_only`, sha256 +
  bytes; `guid: null` on all rows (the local set carries no Unity .meta
  files; GUIDs are assigned when Unity first imports, not invented here).
- **No raw Mixamo file enters this public repo** (redistribution ban);
  the manifest is the rail record a future store pull verifies against.
- Blocked stays blocked: Meshy/Tripo-class rows in `ASSET_MANIFEST.json`
  remain `blocked_pending`; nothing in this remainder reclassifies them.
- Durable store home for the raw bytes: proof-blocked-decision (Q2) —
  undecided, no account/spend created; the rail stays store-agnostic.
