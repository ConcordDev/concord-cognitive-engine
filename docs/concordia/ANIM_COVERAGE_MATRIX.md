# Animation coverage matrix (AN-05, generated)

Source: scripts/concordia/interact-clip-map.mjs x docs/concordia/mixamo-clips-manifest.json (110 manifest clips).
Coverage: 19/27 mapped, 8 missing (named gaps), 0 broken.
Missing = no clip in manifest, never substituted. Broken fails CI.

| Verb | Clip | Status | Note |
|---|---|---|---|
| interact | Pointing_Gesture | mapped | generic reach/point; no dedicated interact clip in manifest |
| pickup | Picking_Up | mapped |  |
| talk | Talking | mapped |  |
| repair | — | missing | MISSING: no Fixing/Hammering clip in Mixamo 110 (UAL Fixing_Kneeling is not in the manifest); route AN-03/AN-04 Q9 |
| beckon | Beckoning | mapped |  |
| lift | Lifting_Object | mapped |  |
| push | Pushing | mapped |  |
| pull | Pull_Heavy_Object | mapped |  |
| dig | Digging | mapped |  |
| open_lid | Opening_A_Lid | mapped |  |
| water | Watering | mapped |  |
| fish_cast | Fishing_Cast | mapped |  |
| fish_idle | Fishing_Idle | mapped |  |
| drink | Drinking | mapped | drinking exists; eating does not |
| write | Writing | mapped | writing exists; reading does not |
| type | Typing | mapped |  |
| sit_chair | Sitting_Idle_Chair | mapped |  |
| sit_floor | Sitting_Idle_Floor | mapped |  |
| sleep | Sleeping_Idle | mapped |  |
| climb_ladder | Climbing_Ladder | mapped |  |
| chopping | — | missing | MISSING in Mixamo 110 |
| hammering | — | missing | MISSING in Mixamo 110 |
| sawing | — | missing | MISSING in Mixamo 110 |
| sweeping | — | missing | MISSING in Mixamo 110 |
| reading | — | missing | MISSING in Mixamo 110 (Writing exists, not a substitute) |
| cooking | — | missing | MISSING in Mixamo 110 |
| eating | — | missing | MISSING in Mixamo 110 (Drinking exists, not a substitute) |
