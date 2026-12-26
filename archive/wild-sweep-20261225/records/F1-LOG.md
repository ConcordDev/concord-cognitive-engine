# F1 log — Overnight inventions, first pass (2026-12-25)

Base `730ee5e76d` (`claude/merge-train`, PR #3437) → head `da7ff17bec`,
branch `local/wild-sweep-held-20261225`, worktree `~/workspace/wild-sweep/wt`.
Local held only; nothing pushed/merged/deployed. Detail: `F1-HANDOFF.md`.

## Sequence

1. Step-zero read in-tree: autonomy intensity/runs, edit/listParameters,
   size evaluate, repair demandsOf/weakerThan, pareto, receipt,
   uncertainty, conkay actions + frontend workspace. Found two design
   stores; runs operate on `conkay_builds` (what My Work/Kay use),
   actions under `conkay_design` domain. Migration 555 free.
2. Backend: migration 555, evaluate extension (cost/demands/receipt),
   `overnight.js` core, 8 lens actions, ask-first start, boot resume.
   Smoke (in-memory, TEST aluminum post) caught Pareto-first winner
   ordering surfacing heavier winners for lighter → goal score ranks
   first, Pareto is flag/tiebreak. Committed `8892eed4c0`.
3. Server tests 17/17 first run; touched suites 114/114.
4. Frontend `OvernightPanel` + mount in BuildReportCard design section,
   `onOpenBuild` through BuildStage. Component tests 5/5, with
   BuildStage 12/12. Lint clean on new files (own warnings fixed:
   press-key purity, set-state-in-effect). Committed `87f0e50511`.
5. Frontend typecheck: full-app `tsc --noEmit` OOM both attempts on
   this VM (heap 8192 system-killed exit 137; heap 3072 V8 heap limit
   exit 134; app needs > 3 GB heap, ~3.3 GB available). Scoped
   typecheck of the 4 changed frontend files (temp tsconfig extending
   the app config): exit 0. Full typecheck owed where memory allows.
6. Live walk setup friction (environment, not product): borrowed server
   deps lacked `tz-lookup` (only missing package of 50) → symlink
   overlay + extracted package; Turbopack refused symlinked frontend
   deps → copied tree; webpack compile OOM-killed frontend once;
   Turbopack + killing the postcss pool after compile kept memory
   survivable. Backend isolated TEST DB under `f1/devdata`.
7. Desktop walk (TEST account, deterministic steel I-beam, cap 20):
   20/20 passed; original 79.1 kg/$87.04/23% → winner 34.2 kg/$37.59/
   56%, scatter none failed in 100. Run 2 cap 300 (TEST settings):
   pause 59/300, resume, cancel 116/300, history, reopen morning,
   open winner (new build on table, checks pass, original unchanged).
8. Walk-caught defects fixed + re-walked: cancelled message missing;
   winner cards crushed 4-across in the rail → stacked; winner sizes
   raw metres → mm (`3c2fee3605`); size labels truncated → own line
   (`5bf045f72b`, desktop + 390 start sheets re-shot exact-final).
9. Fresh-load 390 (new context, drawer handle): design, run-history,
   morning, start-sheet; overflow 390/390 on every screen. First 390
   attempt timed out because the panel lives behind the phone drawer
   handle — probe confirmed count 0 until tapped; that is the existing
   phone layout, not an F1 defect.
10. Self-review race fix: pause/cancel during finalist recheck now wins
    over finalize (guarded update, winners marked only on landing);
    +1 test (18/18). Committed `da7ff17bec`.
11. Screenshots converted png → webp (sharp, quality 82), 11 files in
    `f1/screenshots/`. Patch regenerated, reverse-apply checked.
    Servers stopped.

## Counts (basis named)

- Server new tests 18/18; touched server suites 114/114 (7 files incl.
  new); frontend new 5/5, with BuildStage 12/12.
- Diff base..head: 11 files, ~1,640 insertions. Patch 112,037 bytes.
- Walk run 1: 20 tried / 20 passed / 0 failed. Run 2: cancelled at
  116/300, 97 passed / 19 failed. 390 overflow 0 on 4 screens.

## Not done / owed

Independent audit, then refinement passes per Ramaj's order. Kay live
start not walked (brains offline). Full-app typecheck owed (VM memory).
Nothing
pushed; archive branch comes at sweep end per Ramaj's Concordia-style
order. Next feature F2 starts from this head after F1 audit/refinement.

## Pass 2 (2026-12-25, post F1-AUDIT-1)

Audit verdict was "trust it with a named refinement list — send back
for pass 2, not generational yet". Pass 2 closed the must-fix list:
worker lease/single-flight + exact recomputed counts, cancel/fail
prune bound, concurrent open-winner claim, will-not-change
limits+conditions same-source, goal-first why-lines, fresh stored
seed shown everywhere, panel active-vs-displayed separation,
idempotency fingerprint + one-active DB constraint, failed-run
autonomy record. Polish: plain per-check morning, plain failure
reasons with raw+count+closest, >8-variable cap/filter UX, 14 px /
40 px panel, visible-tab backoff polling (named, no realtime event),
phase-2 closest-to-passing centres, evaluate cost/demands opt-in.
Probe-found extra defect: `{si,dim}` limit bounds → NaN refusals in
`repair.js weakerThan`, fixed with `limitValue()`.

- Fail-before probe (`f1/pass2-probe.mjs`,
  `f1/pass2-probe-before.json`) reproduced 7 audit defects on
  `da7ff17bec`; pass-after all closed (numbers in F1-HANDOFF pass-2
  section).
- Commits `6c761584f4`, `5a83b9307b`, then walk-caught polish
  `6ca5f7c74b` (plain reason repeated per load case), `5820fabf60`
  (2,615,674 % display → "over 10,000 %"), `b0ff0418fd` (banner copy).
  Head `b0ff0418fd`.
- Tests exact-final: server overnight 31/31; touched suites 128/128
  (7 named files); frontend 16/16 (OvernightPanel 9 + BuildStage 7);
  eslint changed files clean; scoped tsc clean, full tsc owed CI.
- Walk exact-final (`f1/walk-pass2.mjs`, log
  `f1/walk-pass2-log.json`): 23/23 assertions, isolated TEST DB
  `f1/devdata-pass2`, TEST account. Cheaper + stronger through UI;
  nothing-passes + original-best action-seeded, UI-rendered;
  idempotency mismatch refused by name; active-elsewhere and
  history-while-active (paused active for determinism); fresh 390
  morning-from-top + start sheet, overflow 390/390. Two walk-script
  bugs caught and fixed en route (nothing-passes ranges too kind;
  idempotency keys regenerated per call) — not product defects.
  Kay chat start not walked, brains offline; action-level labelled.
- Screenshots `f1/screenshots/pass2/` 9 png+webp. Patches
  `f1.patch` cumulative 177,701 B + `f1-pass2.patch` 143,417 B,
  both reverse-apply checked. Servers stopped after walk.
- State: ready for independent re-audit. Not generational, F2 not
  started on top until re-audit passes or Ramaj/parent directs.

## Pass 3 (2026-12-25, F1-AUDIT-2 list)

- Fail-before probe (`f1/pass3-probe.mjs`,
  `f1/pass3-probe-before.txt`) reproduced all executed defects on
  `b0ff0418fd`: concurrent different-winner view `[null,null,C]`,
  original failing raw-only, nothing-passes originalBest=true,
  legacy reasons 999≠433, dim-mismatch weakerThan null,
  limit "at most 20 (SI)". Pass-after probe all closed.
- Commits `5bb31f3db1` (runView openedBuildId from version rows,
  winners_json maintenance removed; claim-renew change-count with
  wait/re-claim loop + `_testHooks.beforeSave` pin seam; original
  failing plain at write + view; originalBest gated ≥1 passed in
  finalize + view; legacy terminal recompute with baselineUnknown
  named reason, idempotent; ensure ALTER race tolerated, index
  skip logged, non-legacy throws; limit unit word; repair.js
  limitDim dim-mismatch refusal), `9aa4a339e0` (panel distinct
  headings, failing plain+raw, reasons expand count, uncertainty
  warnings/method, seed placeholder), walk polish `2a261eec47` +
  `2d97d0d52e` (seed width cn-merge; base width utility was
  winning at 390). Head `2d97d0d52e`.
- Tests exact-final: server overnight 37/37; touched 148/148
  (8 files incl. assembly-repair); frontend 19/19; eslint clean;
  scoped tsc 0, full tsc owed CI.
- Walk exact-final (`f1/walk-pass3.mjs`, log
  `f1/walk-pass3-log.json`): 18/18, isolated TEST DB
  `f1/devdata-pass3`. Concurrent opens w0/w2/w0 action-level →
  view `[A,null,B]` exact, morning saved-winner buttons ×2;
  nothing 0/10 heading distinct; original-best 10/10 heading;
  failing weak beam plain failing line, stronger 0/10;
  fresh 390 morning + start sheet overflow 0, seed 144 px
  placeholder visible (shot viewed). Errors expected 409+401×5.
  Kay chat not walked, brains offline, action-level labelled.
- Screenshots `f1/screenshots/pass3/` 6 png+webp. Patches
  `f1.patch` cumulative 203,741 B + `f1-pass3.patch` 48,368 B,
  both reverse-apply checked. Servers stopped, tree clean.
- State: ready for re-audit defects only. Not generational claim;
  F2 after re-audit verdict.
