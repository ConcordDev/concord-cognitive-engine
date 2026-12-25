# Handoff — Sim · Tanks & Pipes (`redesign/sim`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Sim
- GitHub branch: `redesign/sim` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `f112e594319e937a2a4da4111805abd7a40d6dd6`
- Base main: `640e4779a09ec83cb074df28a0845211a97c57fa`
- Approved look: `~/workspace/lens-redesign/sim/APPROVED-LOOK.md`
- Concept picture: `concept-tankspipes.webp` in `~/workspace/lens-redesign/sim/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/sim-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/sim/page.tsx` (M)
- `concord-frontend/components/sim/TanksPipesBoard.tsx` (A)
- `concord-frontend/tests/sim-tankspipes.test.tsx` (A)
- `docs/lens-dossiers/sim.md` (A)
- `server/domains/sim.js` (M)
- `server/tests/sim-tankspipes-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/sim-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Sim — Tanks & Pipes (Tier 3) DONE local
- Branch `local/sim-held-20261224`, head `f112e594319e937a2a4da4111805abd7a40d6dd6`, base/main `640e4779a09ec83cb074df28a0845211a97c57fa` (ls-remote verified before build and before commit; main unmoved). Local only, no push/PR/merge/deploy.
- 6 files: `server/domains/sim.js` (+tanks-board aggregate, scenario-save/clone/delete, tanks-run, run-load/delete, tanks-export/import; model topology/unit/expression validation; distribution validation fixed/normal/uniform/triangular; seeded stock-and-flow Monte Carlo; signed elasticity; honesty basis on systemDynamics/parameterSweep/monteCarlo/sensitivityAnalysis/goalSeek/discreteEvent/agentBased/scenarioRun), `server/tests/sim-tankspipes-honesty.test.js` (10 pins), `components/sim/TanksPipesBoard.tsx`, sim page thin shell (old SimConsole/panels unmounted, records preserved, not migrated), `tests/sim-tankspipes.test.tsx` (4), dossier created. No shared menu/top/Home/manifest/hooks; no new font; money off (cash is a model stock only); separate `immersive-sim.js` untouched.
- Approved Tanks & Pipes Ramaj 2026-12-22 18:13 ET. Rooms Scenarios · Parameters · Runs · Results · Comparison · Models once; deep slate-blue bench, pale enamel cards, glass tanks cyan levels/gauge capacity, steel flow cards, sole valve-orange Run scenario, signature "Tank levels move only when a run completes — a draft changes nothing", honesty line estimates-from-assumptions not a prediction. Concept inventions not reproduced: top-bar label/avatar, saved-ago/last-run/updated clocks, Solver ConKay 2.4, "Live structure", contradictory group counts, wrong pipe topology, all-positive sensitivity, median/chart/tank disagreement, numbered draft, illustrative figures as fact.
- Depth/honesty: drafts unnumbered and move no tank; run numbers only on completion, never reused; tank levels/trajectory/histogram/percentiles/sensitivity from one completed run record with scenario/model snapshots, assumptions hash, seed/trials; edited assumptions mark scenario stale while tanks keep last completed run; flows must connect real stocks, no self-flows, unit agreement per tank, unknown expression names refused, safe evaluator no eval; distributions validated; failed/non-finite trials counted/excluded, <10 successful refuses no run; 90% range = empirical 5th–95th percentile, not a promise/confidence interval for reality; sensitivity signed elasticity (churn +, order growth − in TEST model); below-zero/above-gauge warnings, capacity not a clamp; referenced model cannot be deleted under scenarios; owner isolation pinned; agent counts reconcile to population, queue served-only averages/balked separate/unstable labelled; goal-seek residual/method basis, calibration fit-to-observed only; export provenance, import dedupe/never overwrite/wrong-kind refused, imported run-number collision renumbered preserving original.
- Ecosystem: Analytics/Docs/Files/ConKay link-only labelled, not counted as transfers; export/import JSON is the verified file path (download content-checked, import deduped in walk).
- Proof exact-final populated TEST walk **22/22** `tanks68280804`, errors=[] (rerun after footer unsurfaced-copy correction + trajectory colour off orange): empty honest rooms once/no invented tanks/runs/percentiles → model builder illustrative→TEST Tanks 3 stocks/6 flows structure only → draft scenario aggregate 1=Baseline1+0+0+0 unnumbered initial levels not a run → parameter distributions labelled, draft edit moves no tank → Run #1 tanks/trajectory/Monte Carlo 200 trials/range/sensitivity coherent, sole orange → edit churn stale, tanks still Run #1 → Run #2 clears stale → clone to TEST Stress aggregate 2=1+0+1+0 draft unnumbered → Run #3 → run history numbered completed only/delete arm-keep → Results Run #1 trajectory/table/assumptions/basis → Comparison Run #1 vs #3 Welch/Cohen d/conditional basis → SIR S+I+R=300 basis → queue stable wait/utilisation then unstable labelled → formula/goal-seek residual 0.000477/calibration RMSE/R²/points → export verified 1 model/2 scenarios/3 runs samples+basis+provenance → import deduped → dashboard populated → fresh-load true-390 new context every room overflow 0, mobile screenshot inspected → zero page errors. Earlier walk failures were assertion copy/timing (empty-state signature, saved-list wait, goal-seek residual exact value, toolkit output overwritten by calibration); empty-state signature added to product, assertions corrected to rendered copy, exact-final rerun above.
- Tests: server **97/97**, 21 suites (sim-tankspipes-honesty, sim-domain-parity, depth/sim-behavior, sim-predator-prey-capacity-005); frontend **4/4** new board suite (old SimConsole source tests not claimed as board proof); ESLint touched 0 errors/3 warnings (set-state-in-effect load pattern); full typecheck not claimed.
- Held/unsurfaced: manifest/Home/concept binary; schematic tank board not photoreal render, flow cards not routed pipe geometry; Monte Carlo trials capped 1000/run, sensitivity one-at-a-time ±10% not global variance decomposition; Euler only, dt operator assumption, feedback polarity sign heuristic; deterministic value vs sampling distribution separate inputs (uniform/triangular value edit without range edit changes deterministic run, not MC spread — labelled); agent/queue/toolkit seeded scenario models not forecasts/measured systems, goal-seek constants stated not editable; spiking LIF/STDP unsurfaced (Neuro); rule-engine scenarioRun/parameterSweep/formula monteCarlo/sensitivityAnalysis + direct systemDynamics/loadModel unsurfaced/superseded named in footer/dossier; old console artifacts/studio/repos unmounted preserved not migrated. Evidence `~/workspace/sim-build/` screenshots 00 side-by-side + 01–10 + concept + export-download.json, CONCEPT-CRITIQUE.md, walk.mjs, walk-final.log, pins-first/server/frontend/eslint logs. Not ready until push choice after Home/stack clears, Ramaj merge/deploy, independent live second walk desktop + fresh 390.
- Count basis 50 builds incl Restaurant: **32 of 50 done, 18 remaining**. Next: **Experience**. Quality checkpoint 7 due after Observe, before Telecom.

## Rebase instruction

Snapshot warning: this GitHub branch was pushed as a file snapshot
onto then-current main, carrying lens-head file contents. If main
touched any of the same files after the lens base above, the PR
diff may show reversions of main changes in those files — check
each changed file against current main and preserve main's newer
work where it does not conflict with the redesign intent.
Rebase/cherry-pick onto latest main before opening the PR (base
above may have moved). Preserve both sides on conflicts;
watch shared manifest/Home, `server/domains/index.js` registrations,
and overlapping domain files named in the build record. Re-run the
lens server/frontend tests and a live walk of affected rooms after
rebase. Held for Claude/Home pass: manifest label/tier/icon, fonts,
shared hooks, old-panel deletions named in the build record, and
the known-gaps/unbuilt list there — carry that list into the PR body.

## Draft PR

Title: `Sim: Tanks & Pipes (held redesign, money off)`

Body outline:
- One app: Sim redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
