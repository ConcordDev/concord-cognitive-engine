# Concordia Batch 10 handoff — adventure depth Hub + creature/interior (20)

LOCAL HELD on local/concordia-b1-held-20261224. No push/PR/merge/
deploy/live DB/money/external/spend. Money off, gore default OFF.

- Base: B9 head 1abe6bcbe9 on main 854033d3a8. Main start AND end
  854033d3a8 (ls-remote verified both, unmoved, no rebase).
  B10 head bcccb5f376 (20 commits, one per ticket).
- Patch: concordia-batch10.patch (1abe6bcbe9..bcccb5f376). Log:
  BATCH10-LOG.md. Status: BATCHES-status.csv batch-10 rows
  done-headless with SHAs. Generator: gen_b10.py (+ gen_b10_t*.py).
- Diff: 123 files +2863/-0, 0 deletions. New server libs
  concordia-{stealth-objective,time-window,branch-clue,
  craft-objectives,attend-event,hub-stories,dialogue-trees,
  npc-schedules,ambient-density,living-loop,hero-archetypes,
  character-creator,creature-rig-audit,creature-locomotion,
  creature-gore,meshy-placement,creatures-compile,
  bestiary-ruins-hub,bestiary-sundering-tunya,interior-grammar}.js;
  pins + C# mirror/EditMode/meta each.
- Flags: 20 new, all default OFF; parity script-verified hello JS
  == C# defaults == hello-test expected at 149 flags, only
  locomotionPolish/livingHub true.
- Grounding: authored stealth/time/attend/craft objectives real;
  60 quests/10 stories/92 links/9 moral/141 dialogue nodes;
  108 character rows (undead 4 strict, KayKit undead missing);
  33 species + 32 creature rows rig-audited, locomotion gaps
  named 6/9 families; Meshy 33=66 blocked_pending placed 0
  tradeable 0; creatures 32/8 worlds, dup gloom_stalker named,
  bosses honest-empty; bestiaries discovered-only (Ruins+Hub 23,
  Tunya 45, Sundering honest-empty); interior grammar over 69
  ROOM_TEMPLATES labelled layout-data. Missing named, never
  invented: Quartus mapping, perceive_clue type, CP-03 slices,
  Sundering fauna, boss flags. Tuning-pending labelled.
- Proof: B10 pins+hello 64/64, checkpoints 5/10/15/20 rc0,
  fail-before byte-copy 3/3 rc1→rc0 sha-identical; C# structural
  (41 .cs balanced, 40 meta guids unique), EditMode
  proof-blocked-runner; editor/runner labels per ticket
  (AD-A14, MA-02, AU-04/AN-F20/SY-C26/CP-INT-01 runner,
  SY-C27 editor).

## Gates carried (none block B11 headless build)

- Ramaj/decision: Q11 gore default, Q8 Meshy licence, money-on,
  P0-14, gloom_stalker duplicate-id canon call, Quartus clock
  mapping if authored. Editor (56, Ramaj): AD-A14 story
  authoring, MA-02 gore presentation, SY-C27 bestiary look.
  Runner: EditMode, creator/HUD/locomotion/bestiary/interior
  placement. Missing content: CP-03 slices, KayKit undead,
  Sundering fauna, quadruped/aquatic rig clips. Caller-side:
  quest route wiring for new objective validators (flag-gated),
  living-loop stage wiring, spawn-table consumers.

## B11 readiness

Ready to stack on bcccb5f376. Re-verify ls-remote at B11 start;
if main moved, rebase conflict-free + rerun pins or stay named.
B11 = first continents Ruins + Sundering, interiors, streaming
depth (14, CP-W12 first per BATCHES.csv; editor-heavy: 6
proof-blocked-editor, 3 runner, 5 headless). Creature/interior
foundations from B10 are the substrate; Sundering content gaps
named in B10 will surface again there — honest-empty, not filled.
