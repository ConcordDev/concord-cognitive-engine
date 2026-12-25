# Concordia Batch 11 handoff — first continents Ruins+Sundering, interiors, streaming (14)

LOCAL HELD on local/concordia-b1-held-20261224. No push/PR/merge/
deploy/live DB/money/external/spend. Money off, gore default OFF.

- Base: B10 head bcccb5f376 on main 854033d3a8. Main start AND end
  854033d3a8 (ls-remote verified both, unmoved, no rebase).
  B11 head 14dfe71d35 (14 commits, one per ticket).
- Patch: concordia-batch11.patch (bcccb5f376..14dfe71d35). Log:
  BATCH11-LOG.md. Status: BATCHES-status.csv batch-11 rows
  done-headless with SHAs. Generator: gen_b11.py (+ gen_b11_t*.py).
- Diff: 89 files +2303/-0, 0 deletions. New server libs
  concordia-{ruins-settlements,sundering-settlements,room-props,
  capital-interiors,hlod-impostor,scatter-instancing,nav-tiles,
  water-coasts,street-grid,regional-roads,grok-quest-import,
  activity-density,wilderness-pois,boss-presenter}.js; pins + C#
  mirror/EditMode/meta each; dry-run bake scripts wf-06/wf-08
  (refuse --execute).
- Flags: 14 new, all default OFF; parity script-verified at 163
  flags, only locomotionPolish/livingHub true.
- Grounding: Ruins 6 / Sundering(fantasy) 8 settlements reconcile
  with CP-01 specs; Sundering fauna = 5 authored fantasy rows,
  sundering-keyed sources absent-named; capital interiors 8/14
  part-1 + 6 part-2 queue; HLOD 921 catalogued/3619 blocked
  excluded/104 impostor; scatter 29 flora->464 instances; nav
  graph 16 tiles baked:false; water TEST level labelled estimate;
  roads honestly disconnected (Ruins 5, Sundering 7 unreachable
  pairs); CP-03 NOT FOUND honest-empty import, authored 123 quests
  classified; density 70 settlements, missing sources null-named,
  no 4.11 target table in tree; POI midpoints derived-unverified;
  bosses honest-empty. Tuning-pending labelled throughout.
- Proof: B11 pins+hello 46/46, checkpoints 5/10/14 rc0,
  fail-before byte-copy 3/3 rc1->rc0 sha-identical, regressions
  26/26; C# structural (29 .cs balanced, 28 meta guids unique),
  EditMode proof-blocked-runner; editor labels WF-06/07/08/11,
  CP-W21, WF-W23; runner CP-W12/W13, WF-W24, SY-C31 (+SY-C24).

## Gates carried (none block B12 headless build)

- Ramaj/decision: Q8 Meshy licence, Q11 gore default, money-on,
  P0-14, gloom_stalker duplicate canon call, water level canon,
  density targets (4.11 table absent), road connectivity authoring
  (declared roads leave pairs unreachable), wilderness POI
  authoring. Editor (56, Ramaj): HLOD/impostor bake, NavMesh bake,
  scatter render, water look, capital interior + street placement.
  Runner: EditMode, settlement/road/boss presentation.
  Missing content: CP-03 Grok slices, Sundering-keyed fauna,
  boss flags, part-2 capital interiors (6 queued, B12+ candidate).

## B12 readiness

Ready to stack on 14dfe71d35. Re-verify ls-remote at B12 start;
if main moved, rebase conflict-free + rerun pins or stay named.
B12 = Boss, dungeon, mounts + Ring lands A (per BATCHES.csv);
boss presenter (SY-C31) + honest-empty boss registry and the
Ruins/Sundering settlement/road/POI substrate are its inputs —
boss content gaps will surface there, honest-empty not filled.
