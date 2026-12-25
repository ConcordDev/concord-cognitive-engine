# Concordia Batch 12 handoff — boss, dungeon, mounts + Ring lands A (12)

LOCAL HELD on local/concordia-b1-held-20261224. No push/PR/merge/
deploy/live DB/money/external/spend. Money off, gore off,
Creative label enforced.

- Base: B11 head 14dfe71d35 on main 854033d3a8. Main start AND end
  854033d3a8 (ls-remote verified both, unmoved, no rebase).
  B12 head e2573bfc75 (12 commits, one per ticket).
- Patch: concordia-batch12.patch (14dfe71d35..e2573bfc75). Log:
  BATCH12-LOG.md. Status: BATCHES-status.csv batch-12 rows
  done-headless with SHAs. Generator: gen_b12.py (+ gen_b12_t*.py).
- Diff: 75 files +1726/-0, 0 deletions. New server libs
  concordia-{hollow-warden,dungeon-hold,horde-extraction,pack-horse,
  hitched-wagon,creative-throwables,tunya-settlements,
  crime-settlements,grid-settlements,bestiary-crime-grid,
  bestiary-dawn-frontier,prim-replacement}.js; pins + C# mirror/
  EditMode/meta each.
- Flags: 12 new, all default OFF; parity script-verified at 175
  flags JS+C#, only locomotionPolish/livingHub true.
- Grounding: Hollow Warden is REAL authored data (dungeon-instance
  baseHp 4000/phases/lockout) — B11 "bosses honest-empty" was the
  creature-row registry; encounter bosses exist and are now wired
  headless. Per-land dungeons honest-empty (no land field on
  encounters). Tunya 12 / Crime 7 / Grid(cyber) 7 reconcile CP-01.
  Bestiaries: crime 5, cyber 5+6 registry, frontier 3, Dawn absent
  honest-empty. Roads still disconnected (wagon route honest).
  SY-W32 mount substrate absent in server tree. Tuning-pending
  labelled throughout (waves, run duration, horse/wagon geometry,
  blast numbers, reward amounts — all caller-supplied).
- Proof: B12 pins+hello 39/39, checkpoints 5/10/12 rc0,
  fail-before byte-copy 3/3 rc1->rc0 sha-identical, regressions
  40/40; C# structural (25 .cs balanced, 24 meta guids unique),
  EditMode proof-blocked-runner; editor AR-02/05/06, AR-14
  placement, SY-W32; runner SY-C32/W33/W34 presentation.

## Gates carried (none block B13 headless build)

- Ramaj/decision: Q8 Meshy licence, Q11 gore default, money-on,
  P0-14, Q14 Tide Colossus home land (B13 SY-C33 proof-blocked-
  decision), dungeon land assignment (encounters unassigned),
  Dawn land authoring (absent), tuning numbers above.
  Editor (56, Ramaj): AR-02/05/06 culture kits + settlement
  placement, AR-14 prim replacement placement, SY-W32 mount,
  HLOD/NavMesh bakes. Runner: EditMode, boss/mount/wagon render.
  Missing content: CP-03 Grok slices, Dawn fauna/land, part-2
  capital interiors (6 queued).

## B13 readiness

Ready to stack on e2573bfc75. Re-verify ls-remote at B13 start;
if main moved, rebase conflict-free + rerun pins or stay named.
B13 = Ring lands B + main arc (per BATCHES.csv); SY-C33 Tide
Colossus has real authored encounter data (baseHp 6000, phases)
but Q14 home-land decision is Ramaj's — build framework/presenter
headless, land assignment honest-unassigned until Q14. Tunya/
Crime/Grid settlement substrate + bestiaries are B13 chain inputs.
