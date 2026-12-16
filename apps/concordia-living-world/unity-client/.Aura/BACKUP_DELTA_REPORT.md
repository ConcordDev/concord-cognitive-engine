# P0-17 — backup/aura-wt-20261103 delta report

**What this is.** CONCORDIA_PLAN.md row 926 (P0-17): the delta of the backup
worktree snapshot `backup/aura-wt-20261103` against the Aura programme's source
of record `aura/gameplay`, with every file assigned to a slice or dropped with
a reason. Nothing in this report lands code — the assignments are the
deliverable; the landings happen in their slices.

**Refs.** backup `51908c2565e8005c0e70762c6af8d3d7d264d0ef` ·
aura/gameplay `60b7ab9f8cdccb68fb3252d00d50673c34991f9e` · diff taken
2026-12-03 by B5 (MST-W3-11 P0-17).

**The delta, verified.** 250 files changed, +13,986 insertions, −46 deletions
(229 added · 17 modified · 2 deleted · 2 renamed) — the plan's own figures
(line 110) reproduced exactly. Statuses below are git's (A/M/D/R).

**Assignments, in summary.**

| Assignment | Files | Note |
|---|---|---|
| P0-05 rail (Mixamo) | 224 | All of `Assets/Concordia/Animations/**` (222 files under Mixamo/ + Mixamo.meta) plus the R057 rename whose target is `Animations.meta`. Per plan line 110, Mixamo goes through the P0-05 rail; this report does not land it. |
| DROP (reason per file) | 18 | Generated outputs, superseded duplicates, regenerable captures, tooling artefacts. |
| L7 follow-up (P0-15) | 1 | `Scripts/HubResidents.cs` — the backup variant differs from the file L7 landed (66 diff lines); reconciliation is a desk call. |
| NEW SLICE — proposed L9 (NPC life + presence) | 4 | ModularPerson · NpcLife · StreamNpcPresence · StreamNpcSim (all modified vs aura/gameplay; none belongs to a landed slice's named set). |
| NEW SLICE — proposed L10 (hub scene reconciliation) | 1 | `Scenes/ConcordiaHub.unity` — scene merges are Unity-side work, never text-landed. |
| NEW SLICE — proposed L11 (render settings reconciliation) | 2 | URP-Renderer.asset · UniversalRenderPipelineGlobalSettings.asset. |

The proposed slices are proposals: their numbering and seating sit with the
office/desk. The two renames (R057, R075) are both performance-test artefact
metas (`Assets/Resources/PerformanceTestRun*.json.meta`) whose targets are
Animations metas; they are counted on the P0-05 line because the metas belong
to the Animations folders, and the artefact class itself is dropped with the
other performance-test files below.

**Every file.** Status · path (relative to `unity-client/`) · assignment · drop reason where applicable.

| Status | File | Assignment | Reason |
|---|---|---|---|
| M | `.Aura/Skills/concordia-nonstop/SKILL.md` | DROP | Superseded: L1 landed this file from aura/gameplay, the source of record (P0-09) |
| R057 | `Assets/Concordia/Animations.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Angry_Gesture.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Angry_Gesture.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Bayonet_Stab.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Bayonet_Stab.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Beckoning.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Beckoning.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Belly_Dance.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Belly_Dance.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Block.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Block.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Box_Walk_Arc.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Box_Walk_Arc.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Breathing_Idle.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Breathing_Idle.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Cheering.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Cheering.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Chicken_Dance.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Chicken_Dance.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Clapping.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Clapping.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Climbing_Ladder.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Climbing_Ladder.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Crawling.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Crawling.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Crouch_Idle.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Crouch_Idle.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Crouch_Walk_Forward.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Crouch_Walk_Forward.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Crying.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Crying.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Dancing_Ballet.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Dancing_Ballet.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Digging.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Digging.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Dive_Roll.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Dive_Roll.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Double_Dagger_Stab.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Double_Dagger_Stab.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Drinking.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Drinking.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Driving.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Driving.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Drunk_Walk.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Drunk_Walk.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Dual_Weapon_Combo.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Dual_Weapon_Combo.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Entering_Car.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Entering_Car.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Falling_Back_Death.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Falling_Back_Death.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Falling_Idle.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Falling_Idle.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Falling_Idle_Variant.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Falling_Idle_Variant.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Falling_To_Landing.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Falling_To_Landing.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Fast_Run.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Fast_Run.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Firing_Rifle.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Firing_Rifle.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Fishing_Cast.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Fishing_Cast.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Fishing_Idle.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Fishing_Idle.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Flying.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Flying.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Getting_Up.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Getting_Up.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Getting_Up_From_Prone.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Getting_Up_From_Prone.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Great_Sword_Slash.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Great_Sword_Slash.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Grenade_Throw.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Grenade_Throw.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Guitar_Playing.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Guitar_Playing.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Hit_Reaction.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Hit_Reaction.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Injured_Walking.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Injured_Walking.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Jumping_Up.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Jumping_Up.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Laughing.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Laughing.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Left_Strafe_Walk.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Left_Strafe_Walk.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Lifting_Object.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Lifting_Object.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Livershot_Knockdown.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Livershot_Knockdown.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Looking_Around.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Looking_Around.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/MANIFEST.md` | P0-05 rail (Mixamo) | — |
| R075 | `Assets/Concordia/Animations/Mixamo/MANIFEST.md.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Macarena_Dance.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Macarena_Dance.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Male_Sitting_Pose_Facepalm.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Male_Sitting_Pose_Facepalm.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Mutant_Roaring.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Mutant_Roaring.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Mutant_Run.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Mutant_Run.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Old_Man_Walk.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Old_Man_Walk.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/One_Hand_Sword_Combo.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/One_Hand_Sword_Combo.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Opening_A_Lid.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Opening_A_Lid.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Picking_Up.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Picking_Up.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Pointing_Gesture.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Pointing_Gesture.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Praying.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Praying.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Prone_Idle.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Prone_Idle.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Pull_Heavy_Object.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Pull_Heavy_Object.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Punch_Combo.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Punch_Combo.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Pushing.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Pushing.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Quick_Formal_Bow.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Quick_Formal_Bow.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Reloading.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Reloading.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Rifle_Aiming_Idle.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Rifle_Aiming_Idle.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Right_Strafe_Walk.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Right_Strafe_Walk.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Roundhouse_Kick.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Roundhouse_Kick.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Running_Slide.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Running_Slide.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Salute.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Salute.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Scared.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Scared.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Shaking_Hands.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Shaking_Hands.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Shooting_Arrow.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Shooting_Arrow.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Shooting_Pistol.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Shooting_Pistol.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Shrugging.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Shrugging.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Singing.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Singing.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Sitting_Idle_Chair.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Sitting_Idle_Chair.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Sitting_Idle_Floor.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Sitting_Idle_Floor.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Sleeping_Idle.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Sleeping_Idle.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Sneak_Walk.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Sneak_Walk.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Standing_1H_Cast_Spell_01.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Standing_1H_Cast_Spell_01.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Standing_2H_Cast_Spell_01.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Standing_2H_Cast_Spell_01.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Standing_2H_Magic_Attack_01.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Standing_2H_Magic_Attack_01.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Standing_Dodge_Backward.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Standing_Dodge_Backward.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Standing_Draw_Arrow.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Standing_Draw_Arrow.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Standing_Melee_Attack_Downward.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Standing_Melee_Attack_Downward.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Standing_React_Large_From_Front.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Standing_React_Large_From_Front.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Standing_React_Small_From_Right.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Standing_React_Small_From_Right.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Standing_Thumbs_Up.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Standing_Thumbs_Up.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Stomp.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Stomp.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Swimming_To_Edge.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Swimming_To_Edge.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Swing_Dancing.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Swing_Dancing.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Swing_To_Land.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Swing_To_Land.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Sword_And_Shield_Block_Idle.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Sword_And_Shield_Block_Idle.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Sword_And_Shield_Impact.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Sword_And_Shield_Impact.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Taking_Cover.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Taking_Cover.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Talking.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Talking.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Terrified.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Terrified.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Thinking.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Thinking.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Treading_Water.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Treading_Water.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Turning.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Turning.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Typing.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Typing.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Unarmed_Run_Forward.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Unarmed_Run_Forward.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Vault_Over_Box.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Vault_Over_Box.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Walking.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Walking.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Walking_Backwards.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Walking_Backwards.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Walking_With_Shopping_Bag.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Walking_With_Shopping_Bag.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Watering.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Watering.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Waving_Gesture.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Waving_Gesture.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Writing.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Writing.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Ymca_Dance.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Ymca_Dance.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Zombie_Attack.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Zombie_Attack.fbx.meta` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Zombie_Walk.fbx` | P0-05 rail (Mixamo) | — |
| A | `Assets/Concordia/Animations/Mixamo/Zombie_Walk.fbx.meta` | P0-05 rail (Mixamo) | — |
| M | `Assets/Concordia/Generated/BuildAssets/used-paths.txt` | DROP | Build-generated output (used-paths / heartbeat / stage stamps) — regenerated by the build |
| M | `Assets/Concordia/Generated/play-heartbeat.txt` | DROP | Build-generated output (used-paths / heartbeat / stage stamps) — regenerated by the build |
| M | `Assets/Concordia/Generated/runtime-stage.txt` | DROP | Build-generated output (used-paths / heartbeat / stage stamps) — regenerated by the build |
| A | `Assets/Concordia/Input.meta` | DROP | Superseded duplicate: ConcordiaControls.inputactions landed at its canonical Resources path in L3 (P0-11) |
| A | `Assets/Concordia/Input/ConcordiaControls.inputactions` | DROP | Superseded duplicate: ConcordiaControls.inputactions landed at its canonical Resources path in L3 (P0-11) |
| A | `Assets/Concordia/Input/ConcordiaControls.inputactions.meta` | DROP | Superseded duplicate: ConcordiaControls.inputactions landed at its canonical Resources path in L3 (P0-11) |
| M | `Assets/Concordia/Scripts/HubResidents.cs` | L7 follow-up (P0-15) | Backup variant differs from the landed L7 file (66 diff lines) — reconcile at the desk |
| M | `Assets/Concordia/Scripts/ModularPerson.cs` | NEW SLICE — proposed L9 (NPC life + presence) | — |
| M | `Assets/Concordia/Scripts/NpcLife.cs` | NEW SLICE — proposed L9 (NPC life + presence) | — |
| M | `Assets/Concordia/Scripts/StreamNpcPresence.cs` | NEW SLICE — proposed L9 (NPC life + presence) | — |
| M | `Assets/Concordia/Scripts/StreamNpcSim.cs` | NEW SLICE — proposed L9 (NPC life + presence) | — |
| M | `Assets/Concordia/Shots/concordia-play-cyber.png` | DROP | Regenerable capture: a still of its moment (evidence artefact), retaken by AuraShots each pass |
| M | `Assets/Concordia/Shots/concordia-play-frontier.png` | DROP | Regenerable capture: a still of its moment (evidence artefact), retaken by AuraShots each pass |
| M | `Assets/Concordia/Shots/concordia-play-plaza.png` | DROP | Regenerable capture: a still of its moment (evidence artefact), retaken by AuraShots each pass |
| M | `Assets/Concordia/Shots/game-view-now.png` | DROP | Regenerable capture: a still of its moment (evidence artefact), retaken by AuraShots each pass |
| M | `Assets/Concordia/Shots/person-now.png` | DROP | Regenerable capture: a still of its moment (evidence artefact), retaken by AuraShots each pass |
| D | `Assets/Resources/PerformanceTestRunInfo.json` | DROP | Generated Unity performance-test artefact / folder meta — regenerated, never source |
| D | `Assets/Resources/PerformanceTestRunSettings.json` | DROP | Generated Unity performance-test artefact / folder meta — regenerated, never source |
| M | `Assets/Scenes/ConcordiaHub.unity` | NEW SLICE — proposed L10 (hub scene reconciliation) | Scene merges are Unity-side work, never text-landed |
| M | `Assets/Settings/URP-Renderer.asset` | NEW SLICE — proposed L11 (render settings reconciliation) | — |
| A | `Assets/StreamingAssets/HubKit/meshy.meta` | DROP | Folder .meta only — HubKit content is identical across the delta; Unity regenerates folder metas on import |
| A | `Assets/StreamingAssets/HubKit/organic.meta` | DROP | Folder .meta only — HubKit content is identical across the delta; Unity regenerates folder metas on import |
| A | `Assets/StreamingAssets/HubKit/tripo.meta` | DROP | Folder .meta only — HubKit content is identical across the delta; Unity regenerates folder metas on import |
| M | `Assets/UniversalRenderPipelineGlobalSettings.asset` | NEW SLICE — proposed L11 (render settings reconciliation) | — |
| A | `ProjectSettings/ProjectAuditorSettings.asset` | DROP | Editor tooling artefact (Project Auditor package config), created by opening the project |
