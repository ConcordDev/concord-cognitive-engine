# One asset catalog (P0-07)

## The catalog of record

`apps/concordia-living-world/unity-client/ASSET_MANIFEST.json` is the
single catalog of record for Concordia asset files: 25,823 rows
(12,155 `tradeable` · 675 `in_game_only` · 12,993 `blocked_pending`,
counted 2026-12-24 from the manifest itself). Every row carries
`license_class`, sha256, bytes, family, and source. Enforcement:
`scripts/assets/catalog-check.mjs` (pinned by
`scripts/concordia/p0-07-one-catalog.test.mjs`) — duplicate paths,
missing provenance, unknown licence classes, and dishonest LOD values
fail the check. Source lists (HubKit, FreePacks, organic/Meshy/Tripo
manifests) are inputs to `scripts/assets/build-manifest.mjs`, not rival
catalogs; `ASSET_ORPHAN_REPORT.json` accounts for every swept file the
catalog does not row (skipped duplicates and on-disk-not-listed, each
with its explanation), and Mixamo metadata manifests under
`docs/concordia/` (clips P0-05, characters P0-06) record sets whose raw
bytes never enter git.

## 953 vs 400 — counts basis, resolved

There were never two file catalogs. The Grok-era authoring catalog is a
**prompts catalog** (assets specified, "No meshes."), held in two
byte-identical copies (working copy + in-tree
`Assets/Concordia/Generated/AssetCatalog/`):

- **953** = final PROMPTS_INDEX count (cycle 2) — prompts authored.
- **400** = an intermediate count in the same lineage (cycle-0 history:
  "763 (was 354, then 400, then 408, …)") — an earlier snapshot of the
  same growing index, not a second inventory.
- **517** = that catalog's own category entries in `CATALOG_INDEX.json`.

Basis rule going forward: quote a count with its basis — prompts
specified (953), category entries (517), or files rowed in the catalog
of record (25,823). Never mix bases in one number.

## lod_tier rule

`lod_tier` is filled-or-honest-null: a non-empty tier string where the
family actually has LOD builds (158 rows filled, e.g. Meshy `_lods`
derivatives), `null` where it has none (25,665 rows). Empty string,
"unknown", or an invented tier is a catalog error — missing data never
silently becomes a fabricated value.
