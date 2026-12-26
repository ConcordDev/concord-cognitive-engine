# Mixamo clips dossier (P0-05)

- Set: 110 FBX animation clips, 68,148,336 bytes total — verified
  2026-12-24 by hashing the operator's local set with
  `scripts/assets/mixamo-metadata.mjs` (metadata only).
- Record of truth in git: `docs/concordia/mixamo-clips-manifest.json`
  (name, relPath, bytes, sha256, Unity GUID, family
  `animations/mixamo`, `license_class: in_game_only` on every row).
  All 110 rows agree by name/sha256/bytes with the
  `animations/mixamo` FBX rows of
  `apps/concordia-living-world/unity-client/ASSET_MANIFEST.json`
  (223 rows incl. .meta), pinned by
  `scripts/concordia/p0-05-mixamo-clips.test.mjs`.
- GUID anchor: `Dive_Roll.fbx` GUID `2de3ff1ed23114c649922daae736e9e0`
  (from its .meta); all 110 clips carry a GUID in the manifest.
- Licence: Mixamo content is `in_game_only` — usable inside the game,
  never sold/redistributed as raw assets. **No raw FBX is committed to
  this public repo, ever.** CI-17's gate refuses raw Mixamo listings.
- Store home for the raw bytes (asset rail Q2) is still undecided:
  proof-blocked-decision. The manifest hashes are what a future store
  pull verifies against; nothing here creates an account or spend.
