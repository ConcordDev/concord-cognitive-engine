# AR-CX-01 CX prefab factory re-verify (2026-12-24)

Tool: `scripts/concordia/cx-prefab-map.mjs` → `CX_PREFAB_MAP.json`.
Pin: `scripts/concordia/ar-cx-01-prefab-map.test.mjs`. Map is by
relative stem: plate `Generated/P<n>/…/CX_X.jpg` ↔ prefab
`Generated/Prefabs/P<n>/…/CX_X.prefab` (git index, sparse-safe;
`_verify` tiles excluded).

**Accounting closes exactly:**

- **147 plates** (P0 27, P1 29, P2 43, P3 19, P4 29) — matches the
  plan's 147.
- **139 mapped 1:1** to a same-stem prefab (P1–P4 complete: 29/29,
  43/43, 19/19, 29/29; P0 19/27).
- **8 plate gaps, all P0 HUD**: Court/Steel × dialogue/health/
  inventory/questtoast. These are grouped, not missing: the factory
  emitted 2 grouped prefabs `Prefabs/P0/HUD/Court.prefab` and
  `Steel.prefab` for the 8 plates.
- **146 prefabs** = 139 mapped + 2 grouped HUD + 5 root factory
  prefabs (CX_Humanoid_Female/Male, CX_Mount_Horse,
  CX_Weapon_Hatchet/Longsword) which have no single plate by design.

No prefab was created or filled headless — none is missing by this
accounting. **Proof-blocked-editor:** that the 2 grouped HUD prefabs
actually bind their 4 plates each, and that mapped prefabs render
their plate, is a Play/editor judgement (Ramaj seat). If the HUD
grouping is wrong, the fill list is exactly the 8 named plates.
