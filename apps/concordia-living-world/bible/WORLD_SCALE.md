# WORLD_SCALE — WF-01 world scale + canonical names

Derived 2026-12-24 from code and data in tree, not invented: canonical
names from `Canon.cs` GateDef `name` (Hub/Sere from `Canon.Get(id).title`),
folders from the real `Resources/Concordia/Canon/` directories, country
counts counted from each land's `countries.json`, footprints from
CONCORDIA_PLAN §4.2 (Phase A/B proposals — **Q13 approval pending**, named
here, not asserted as settled). Code: `Scripts/WorldNames.cs`, pinned by
EditMode `WorldNamesTests` and `scripts/concordia/wf-01-world-names.test.mjs`.

| WorldId | Folder | Canonical name | Aliases | Phase A | Phase B | Countries |
|---|---|---|---|---|---|---|
| Hub | concordia-hub | The Unburned Court | Hub, the Court, Concordia Hub | 4.0 × 4.0 km | 4.0 × 4.0 km | 0 (5 cities) |
| Cyber | cyber | The Grid | Cyber | 2 × 2 km | 4 × 4 km | 7 |
| Ruins | sovereign-ruins | Sovereign Ruins | Ruins | 2 × 2 km | 4 × 4 km | 6 |
| Fantasy | fantasy | The Sundering | Fantasy | 2 × 2 km | 4 × 4 km | 8 |
| Tunya | tunya | Tunya | — | 2.5 × 2.5 km | 4.5 × 4.5 km | 12 |
| Frontier | concord-link-frontier | The Frontier | Frontier, Concord Link Frontier | 2 × 2 km | 4 × 4 km | 6 |
| Crime | crime | Crime World | Crime, Iron Coast (deprecated) | 2 × 2 km | 4 × 4 km | 7 |
| Superhero | superhero | The Permanent Dawn | Dawn, Aegis (deprecated), Superhero | 2 × 2 km | 4 × 4 km | 7 |
| Crucible | lattice-crucible | The Crucible | Crucible, Lattice Crucible | 1.5 × 1.5 km | 3 × 3 km | 6 |
| Sere | sere | Sere | — | 2 × 2 km | 4 × 4 km | 11 |

Total countries 7+6+8+12+6+7+7+6+11 = **70** (CP-01 compiles them).

## Scale

Canon frame (kept): Hub at origin, eight gated lands on a ring at
`MegaworldMap.CivilizationRadiusKm = 400` km at the GateDef angles; Sere
off-ring at Crime angle + 0.35 rad, 1.35× radius, no Link gate. The
400 km between lands is never walked; travel is Crown Road → link gate.

Per-land scale **s = playable_side / canon_extent**. Canon extents are
**UNVERIFIED** (no measured extent exists in tree), so no numeric `s` is
asserted per land: `WorldNames.Scale(id, measuredExtentM)` computes it
only from a caller-supplied measured extent and returns NaN otherwise.
The legacy walkable compression (`PresentMetersPerKm = 0.55`,
ContinentStream chunks) stays untouched as the legacy path.

Any rename beyond this table is Q12 (Ramaj lore call), not a code edit.
