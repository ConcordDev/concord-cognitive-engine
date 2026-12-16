# CP-06 coverage census — Organic placement tables (B4, 2026-12-01)

Total organics (ORGANIC_MANIFEST.json): 125
Ruled (at least one placement row): 104
Reasoned (no row, stated reason): 21
Uncovered: 0

## Stated reasons (no placement row)

Monsters and fauna carry no OrganicKit placement row: the BindRow role
vocabulary (hero | landmark | flora) has no creature role, and creatures
place through the Evo creature systems, not OrganicKit placement. A flora
row for a creature would be a fake rule, so the done-test's stated-reason
leg is used for all 21:

- mon_sunder_griffin (monsters; worlds: Fantasy, Ruins)
- mon_tunya_reapjackal (monsters; worlds: Tunya)
- mon_ruins_crawler (monsters; worlds: Ruins)
- mon_dawn_mercy_sentinel (monsters; worlds: Superhero)
- mon_coast_billhound (monsters; worlds: Crime)
- mon_grid_sentinel (monsters; worlds: Cyber, Superhero)
- mon_sunder_basilisk (monsters; worlds: Fantasy)
- mon_ruins_wraith (monsters; worlds: Ruins)
- mon_grid_drone (monsters; worlds: Cyber, Crime, Sere)
- mon_frontier_domebreaker (monsters; worlds: Frontier)
- mon_grid_construct (monsters; worlds: Cyber, Crucible)
- mon_crucible_drift (monsters; worlds: Crucible)
- faun_sunder_wolf (fauna; worlds: Fantasy)
- faun_smog_roach (fauna; worlds: Sere)
- faun_grove_finch (fauna; worlds: Tunya, Fantasy)
- faun_pinewood_stag (fauna; worlds: Hub, Fantasy)
- faun_saltroad_hare (fauna; worlds: Hub, Fantasy)
- faun_court_pigeon (fauna; worlds: Hub)
- faun_lantern_moth (fauna; worlds: Hub)
- faun_court_cat (fauna; worlds: Hub)
- faun_wagon_horse (fauna; worlds: Frontier, Hub)

## Provenance

- 30 rows: hand-authored in the generation checkout, carried verbatim.
- 77 rows: CP-06 convention rows (marked in their notes),
  authored by the conventions extracted from the 30 (see author-bind.mjs).
- Cross-world (ix_*) pieces carry one row per worldId.
