# Concordia Batch 7 log — combat depth, Creative bridge, spell/firearm, mature (20 tickets)

Stacked on B6 head 12eeca72e0, branch local/concordia-b1-held-20261224,
LOCAL HELD (no push/PR/merge/deploy/live DB/money/external/spend).
Main start 854033d3a8 and main end 854033d3a8 (ls-remote verified both;
unmoved, no rebase needed). B7 head 444ee7706d (20 commits, one per
ticket). Patch concordia-batch7.patch (12eeca72e0..444ee7706d).
Diff 125 files, +3064/-26 (deletions are the named SY-10
CombatDefenseEvaluator removal + Hostile.cs comment). No binary/
secrets/raw. Disk 14G free at start, 13G at end. server/node_modules
symlink used for tests only, explicit git add per commit, never staged.
Money off: CC record-only untouched, Sparks never charged (SY-C17 pins
sparksCharged=0/ccCharged=0). Creative items labelled non-physics
Concordia designs, licence gate enforced (CI-08). Mature gore default
OFF, Q11 undecided: every mature presentation gated cf.mature +
matureEligible + explicit gore setting; Court/Hub suppressed always.

## Per ticket (flag default OFF, C# mirror + EditMode test each)

1. CI-08 3b206198b6 cf.creative.conkayBridge — bridge contract over
   conkay/inhabit manifest verdict classification; Creative label +
   licence gate; verdict-claiming Creative design refused; CK-SC-10
   labelled pending-cross-plan-confirmation; record-only.
   Proof-blocked-decision (CK-SC-10) + runner.
2. SY-C36 75e95ca056 cf.combat.firearms — CI-08-validated design only;
   ammo/reload state; hitscan + projectile reuse SY-C25; absent stats
   null tuning-pending. Proof-blocked-runner.
3. SY-C37 dc9aafdb3e cf.combat.spellcasting — real content/skills.json
   resource_bar/bar_cost rows (dtu_lattice_arc_v1 mana 18); cooldown
   only from row data else named tuning-pending; empty spellbook
   honest; projectile reuse SY-C25. Proof-blocked-runner.
4. SY-G11 6dbd6b1112 cf.creative.gunsmithingBench — real
   GunsmithingContracts slots/DTO shape; recipe validation
   (required/caliber/action/condition); empty catalog honest empty;
   assembled design CI-08 labelled+licenced, absent stats null.
5. SY-G12 954d1b3848 cf.creative.spellcraftingDesk — real
   SpellcraftingContracts slots; compatibility validation; cast cost
   only from real cost row else castRow null (SY-C37 refuses).
6. MA-05 7fa0e2ae54 cf.mature.ragdolls — impulse derivation from
   HitResolver AttackContext.Impulse shape; full mature stack gate,
   Q11 safest default = death-anim fallback; editor physics
   proof-blocked-editor.
7. MA-06 a840524b9d cf.mature.corpses — corpse registry idempotent by
   deathId, decay stages (durations tuning-pending named),
   presentation fade/no-gore default, Court/Hub suppressed.
8. SY-C17 a503a77439 cf.mature.deathRespawn — AD-A13 server-confirmed
   defeat + P0-23 anchor via concordia-defeat; penalty ONLY from
   death-respawn-flow computeDeathEvent (10% XP, rep, hub refusal),
   applied once; Sparks/CC 0; presentation gated.
9. SY-C38 22c47d10b3 cf.combat.skillSheetCounts — counts derived from
   SY-C21-shaped combat events, deduped; per-skill only when event
   carries skillId, else unattributed; empty = honest zero.
10. AN-F24 c26518c6eb cf.anim.validationPass — validator over real
    AN-05 matrix rows x mixamo manifest + controller text; broken
    fails, missing named gap; editor pass proof-blocked-editor.
    Checkpoint 10 ✓ (also 5).
11. MA-10 2b5ea41b5d cf.mature.courtHubGoreGuard — guard choke point;
    sweep pins every zone/gore/eligibility/flag combination in
    Court/Hub = fade/gore off; MA-02 proof-blocked-editor.
12. SY-01 bc097d8df8 cf.core.contentPacks — registry/manifest
    validation; GameplayCore module list pinned vs real dirs;
    missing pack/file named honest, traversal refused, duplicates
    refused.
13. SY-10 c286decdf5 cf.combat.unifiedDefense — caller audit: zero
    code callers in Assets/**/*.cs (definition+comments/docs only);
    CombatDefenseEvaluator DELETED (named deletion, this ticket);
    unified resolver = Core.HitResolver, outcome map recorded;
    flag-off legacy unchanged (was disconnected).
14. SY-03 6f9b76f43d cf.core.tunyaSliceVerify — headless harness pins
    GoldenSliceRuntime canonical ids + tunya data presence; drift
    caught by name; runtime proof-blocked-editor, no runtime claim.
15. AU-P04 3bc410f2da cf.audio.combatMixer — buses + ducking/recovery
    (tuning-pending), settings clamp/mute; combat clips
    missing-honest (only Footsteps oggs in tree, pinned present).
    Checkpoint 15 ✓.
16. AR-P02 b6348de374 cf.combat.weaponTrails — ribbon derivation from
    tip/base samples, age fade, degenerate dropped; ReducedMotion
    suppresses; SY-C04 labelled; look proof-blocked-editor.
17. AD-A06 b3bbb15f54 cf.quest.observeObjective — authored observe
    objectives from real content/quests; world/target match;
    position check only when server knows positions (radius
    tuning-pending), else position-unverified named; cooldown reuses
    REPORT_COOLDOWN_MS. Headless-provable.
18. AD-A07 a7912f021b cf.quest.relicAnyOfTravel — any_of authored
    branches (onboarding) complete on first satisfied, unauthored
    refused, target-only any_of honest-unresolvable; travel only on
    server liveWorldId==target, distance summed from real samples;
    relic requires server inventory holding named relic.
    Headless-provable.
19. AD-A32 74571d93f8 cf.play.progressionSlot — level derived via
    skill-progression curve (L10=162XP pinned), exp-to-next inverts
    same curve; slots only for real skills.json rows, orphan exp
    named; Play look proof-blocked-editor. Headless-provable.
20. AU-P13 444ee7706d cf.ui.colorblindPalettes — Okabe-Ito palette
    data, WCAG luminance/contrast computed+tested (black/white=21),
    per-role contrast vs background with failing named; unknown mode
    refused; no medical claims; SY-C24 labelled. Checkpoint 20 ✓.

## Verification

- Pins + hello: 88/88 exact (20 B7 pin files + unity-hello-flags),
  checkpoints 5/10/15/20 green (pins + hello each).
- Flag parity script-verified: hello JS == C# defaults == hello-test
  expected, 91 flags (71 + 20 new, all default OFF); only
  cf.anim.locomotionPolish + cf.net.livingHub true.
- Fail-before byte-copy sample 3/3: CI-08 licence gate, MA-06/MA-10
  Court/Hub suppression, AD-A07 travel arrival — semantic mutation
  rc1 (1 fail each) -> byte-copy restore sha256-identical -> rc0.
  No stash used.
- Regression spot: SY-C18 + AD-A13 + SY-C25 + SY-C21 pins 9/9.
- C# structural only: 43 new/changed .cs brace-balanced, 40 .meta
  guids unique; EditMode proof-blocked-runner.
- Carried pre-existing sparse fails (freeze 3, gateway-integration
  43) not re-run, unchanged by this batch's file scope.
- Honest gaps named in code: CK-SC-10 pending, Q11 gore default,
  tuning-pending (firearm/spell cooldowns where data absent, ragdoll
  cap/mass, corpse decay durations, observe radius, mixer ducking,
  trail lifetime), no parts/component/combat-audio catalogs in tree,
  target-only any_of branches not authored in data.
