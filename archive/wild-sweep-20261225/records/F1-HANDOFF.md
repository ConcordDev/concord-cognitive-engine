# F1 handoff — Overnight inventions (wild sweep, first pass)

For Claude finishing + independent audit. Builder does not grade itself:
this is **ready for independent audit**, not claimed generational, done,
merged, deployed, or proven live. Local held only. Money off everywhere.

## Branch / base / head

- Worktree: `~/workspace/wild-sweep/wt`
- Branch: `local/wild-sweep-held-20261225`
- Base: `730ee5e76d1540f58e6627dead4cd89c72ccf54b` (`claude/merge-train`, PR #3437 head when cut; Ramaj chose this base, rebase to main after #3437 merges)
- Head: `da7ff17becb79928d6ad15b08040fb5e4371ca31`
- Commits (5, one per logical unit):
  1. `8892eed4c0` saved runs, resumable worker, owner actions
  2. `87f0e50511` ConKay screens
  3. `3c2fee3605` walk polish: cancelled message, stacked morning cards, mm sizes
  4. `5bf045f72b` walk polish: size labels on own line
  5. `da7ff17bec` pause/cancel during finalist recheck wins over finalize
- Patch: `~/workspace/wild-sweep/f1.patch` (112,037 bytes, diff base..head, reverse-apply checked)
- Files (11): `server/migrations/555_conkay_overnight.js`,
  `server/lib/conkay/build/overnight.js`, `server/lib/conkay/build/size.js`,
  `server/domains/conkay-design.js`, `server/lib/ask-first.js`,
  `server/routes/conkay-design.js`, `server/tests/conkay-overnight.test.js`,
  `concord-frontend/components/conkay/workshop/OvernightPanel.tsx`,
  `.../OvernightPanel.test.tsx`, `.../BuildReportCard.tsx`, `.../BuildStage.tsx`
- No push, PR, merge, deploy, live DB, prod data, Tailscale, or spend.
- Dev deps note: worktree `node_modules` were borrowed (server: symlink
  overlay + locally extracted `tz-lookup`, the one package the borrowed
  tree lacked; frontend: a copy, because Turbopack refuses a symlinked
  tree outside its root). Nothing dependency-shaped is in the patch.

## Step-zero substrate verdicts (read in-tree on the base)

- Autonomy: `CONCORD_AI_INTENSITY` off/0/false/none = never; low/normal =
  unattended fixed per day; unset/typo/other = idle, only triggered.
  `runDailyJob` has a per-day cap + already-running set — deliberately
  **not** used for a person-started run (the cap would strand it); start /
  finish / cancel are recorded via `recordRun` in `autonomy_runs`
  (job `conkay-overnight`). Intensity `off` refuses start and pauses
  stepping. Existing meanings unchanged.
- `edit.js listParameters/applyEdits`: only listed params change, lengths
  validated > 0, load direction preserved. F1 variables are a strict
  subset (below).
- `size.js evaluate/sizeBuild`: evaluate is the per-version judge.
  Extended (not forked) to also return `costUsd` (mass × library
  `costPerKgUsd`, **null if any mass part is unpriced — absent price is
  never zero**), `notPriced`, `demands` (via `demandsOf`), and an
  optional receipt (via `makeReceipt`). `sizeBuild` search not reused.
- `repair.js demandsOf/weakerThan`: the anti-cheat. A version that
  carries less load, lowers a safety factor, loosens/drops a limit, or
  drops a check is refused, never passed.
- `optimize/pareto.js`: pure front; used as information/tiebreak on
  winners, goal score ranks first (walk smoke caught Pareto-first
  ordering surfacing heavier "winners" for lighter — fixed, pinned by
  the finishes-and-saves test asserting mass order).
- `iterate/receipt.js`: every tried version stores its receipt.
- `build/uncertainty.js propagate`: finalists only, 100 samples, seeded;
  unavailable is recorded as unavailable with the reason.
- **Deviation from the prompt, named:** the prompt said `conkay_design`
  actions. In-tree there are two stores — `conkay_designs` (IR + edit
  log) and `conkay_builds` (migration 518; what My Work shows and Kay
  edits/sizes, `plan.ir`). Overnight runs operate on **builds**
  (`loadBuild/saveBuild/checkBuild`), winner opens as a new build.
  Actions are still registered under the `conkay_design` domain, so Kay
  and the button call the same actions.
- Migration 555 was free on the base (top was 554; 549 exists in-tree).
  Idiom followed: one file, description, up/down, `CREATE TABLE IF NOT
  EXISTS`.

## What was built

### Migration 555
`conkay_overnight_runs` (owner, build, design name, goal, seed, cap,
status, settings, base-IR snapshot, original metrics/demands/receipt,
phase-2 centres, cursor, tried/passed/failed true totals, failure
reasons, winners, original-best flag, message, idempotency key with a
unique partial index per owner, timestamps/heartbeat) and
`conkay_overnight_versions` (run, idx unique per run, edits, SI values,
passed, mass, cost, worst utilization, score, reason, failing, checks,
receipt, is_winner, opened_build_id). Prune keeps all winners + best
500 others; run totals stay true.

### Worker / search
- Deterministic seeded search, named seams: `planSearchPoints`
  (phase 1: version 0 = starting sizes clamped, then Latin-hypercube
  spread in log space, 60% of cap), `candidateAt` (phase 2: refine
  around the best few centres, shrinking), `runVersion` (one version:
  applyEdits → evaluate with receipt → weakerThan → pass rules; the
  seam Claude replaces for a second machine). Same settings + seed +
  centres ⇒ same versions (pinned).
- `stepOvernightRun`: ~800 ms budget, saves each version
  transactionally (insert-or-ignore + counts recomputed from version
  rows, so a crash/restart never double-counts), yields between
  versions, respects pause/cancel mid-step and during finalist
  recheck (finalize guarded on still-running).
- In-process worker (`ensureOvernightWorker`, 1 s unref interval, up to
  3 running runs stepped sequentially, errors mark the run failed with
  the message, never throws). Boot resume hooked in
  `createConkayDesignRouter`. One active run per person (running or
  paused), cap default 300, max 1000, max 8 variables.
- Variables: **cross-section geometry lengths only** (thickness, wall,
  diameter, flange/web sizes, height/width…). Spans/layout lengths,
  loads, safety factors, materials, conditions can never be variables —
  refused by name. Ranges validated: parseable lengths, > 0, min < max,
  ratio ≤ 1000×, no duplicates, goal in lighter/cheaper/stronger.
- Goals: lighter = mass, stronger = worst-check utilization, cheaper =
  material estimate **only when the starting design has a real cost
  estimate**; otherwise not offered, with the unpriced materials named.
  Cost basis: part mass × indicative library `costPerKgUsd` only — no
  labour, fasteners, shipping. Labelled "material estimate … indicative
  library prices, not a quote … nothing here is for sale" on screen.
- Winners: passed versions ranked by goal score, near-identical deduped,
  top 3, Pareto-front flag shown, why-lines from real deltas + closest
  check, scatter check on finalists. Nothing-passes and original-best
  are explicit states with messages. Failure reasons counted from real
  version rows, commonest first.
- Open winner: applies the winner's edits to the **base-IR snapshot**,
  re-checks (`checkBuild`, settle false), saves a **new** build named
  "… — overnight winner"; original untouched (pinned byte-identical).
  Opening twice returns the same new build.

### Actions (button and Kay, same code)
`conkay_design.overnight-prepare | -start | -get | -list | -pause |
-resume | -cancel | -open-winner`. Owner-checked server-side on every
one (cross-account pinned). Start is ask-first for Kay
(`server/lib/ask-first.js`: `conkay_design.overnight-start`).
Double-start with the same idempotency key returns the same run
(pinned; panel mints one key per press intent).

### Screens
`OvernightPanel` in the saved build's Design section ("Improve
overnight", open by default so a running/morning state is visible on
return; setup sheet collapsed behind one button until asked):
- Start sheet: sizes that may change with current values + range inputs
  (defaults ¼×–4×, same unit), goal radio (cheaper disabled with the
  server's why when unpriced), versions-to-try (default 300), honest
  intensity-off message, will-not-change list (loads / safety factors /
  materials) with the refusal rule stated.
- Running strip: real tried/cap, passed, failed counts (bar width is
  that same real fraction), pause/resume/cancel, "keeps going if you
  close this page". Status re-read every 1.5 s **only while running** —
  a polling exception, named: no realtime channel exists for this
  panel yet; it reads saved totals, never animates progress.
- Morning: message, starting design card beside up to 3 winner cards
  (stacked full rail width — side-by-side crushed in ConKay's narrow
  design rail, walk-caught), real mass/estimate/closest-check, sizes in
  mm, why-lines, scatter result, failure reasons with counts,
  "passed the checks we ran — not a guarantee" + estimate labelling,
  Open as a new design (opens the new build on the table).
- History: earlier runs on this design, click to reopen any run's
  morning/cancelled state. Empty states honest; no fake data anywhere.
  Copy never says safe/certified/guaranteed.

## Tests (exact)

- New server `tests/conkay-overnight.test.js`: **18/18** — migration
  up/down/up; prepare variables/will-not-change/cheaper gating;
  nonsense + forbidden variables refused by name (load, safety factor,
  material, span, inverted/zero/1000× ranges, duplicates, bad goal,
  cap bounds); finishes+saves (winners mass-ordered and lighter than
  original, receipts on all 20 versions, failure reasons sum to failed,
  autonomy started+done, original byte-identical, open winner new build
  + idempotent reopen); restart-halfway resume (cursor + centres saved,
  each idx exactly once); determinism (same seed same points, different
  seed differs, all inside ranges); cross-account get/pause/resume/
  cancel/open/start refused, list empty; double-start one run +
  one-active + start-after-cancel; pause/resume/cancel status rules +
  cancelled message; paused-near-end resume finishes; nothing-passes
  says so with reasons; original-best says so; cheaper refused unpriced
  / ranked by estimate priced; stronger from a failing start;
  weakerThan anti-cheat refusal; intensity off refuses start and
  stepping; prune keeps winners + ≤500 others (fabricated TEST rows,
  labelled in the test); lens actions owner-checked + ask-first present.
- Touched existing server suites with the new file: **114/114**
  (`conkay-overnight`, `conkay-build-size`, `conkay-build-uncertainty`,
  `conkay-design-surface`, `conkay-design-routing`,
  `conkay-design-graph`, `autonomy-proof-run`).
- New frontend `OvernightPanel.test.tsx`: **5/5** (start sheet + cheaper
  disabled + will-not-change + start payload/idempotency key; running
  counts + pause/resume/cancel; morning original/winner/reasons/history/
  open-winner callback; nothing-passes + original-best; refused prepare
  honest error). With `BuildStage.test.tsx`: **12/12**.
- Lint: changed frontend panel+test clean; changed server files clean.
  (BuildReportCard/BuildStage carry pre-existing warnings; 0 errors.)
- Frontend typecheck: scoped to the 4 changed frontend files
  (`tsc -p` temp config extending the app tsconfig) **exit 0**. Full-app
  `tsc --noEmit` could not complete on this VM: heap 8192 setting was
  system-OOM-killed (exit 137), heap 3072 hit the V8 heap limit
  (exit 134) — the app needs > 3 GB heap and ~3.3 GB was available.
  Environment limit, no type errors observed; Claude/CI should run the
  full typecheck where memory allows.

## Live walk (dev servers on this VM, isolated TEST DB)

Backend :5050 with `DB_PATH`/`DATA_DIR` under `~/workspace/wild-sweep/f1/devdata`,
`CONCORD_AI_INTENSITY=idle`; frontend :3000 (Turbopack). Signed-in TEST
account `f1overnighttest`; seed design via the real build route with the
deterministic brief "steel I-beam 200 mm deep, 100 mm flange width, 8 mm
flange thickness, 5 mm web thickness, span 4 m, carrying 10 kN at
midspan" (no model; headline "all 2 checks pass"). Scripts:
`f1/walk.mjs`, `f1/walk390.mjs`; raw logs `f1/walk.out`, `f1/walk390.out`.
Screenshots (webp) in `f1/screenshots/`: desktop-1440 design, start-sheet,
running, morning, paused, cancelled-history, winner-open; phone-390
design, run-history, morning, start-sheet (fresh-load new context,
drawer handle tapped; overflow scrollWidth = innerWidth = 390 on every
screen).

Walk evidence (run 1, cap 20, lighter, default ranges):
- 20/20 tried, 20 passed, 0 failed. Starting design 79.1 kg, estimate
  $87.04, closest check 23% of its limit.
- Winner 1 (version 17, Pareto front): 34.2 kg, $37.59, closest 56%;
  height 175 mm, flange width 34.9 mm, flange thickness 12.8 mm, web
  thickness 1.31 mm; "lighter by 45.0 kg (56.8%)"; scatter 100 samples,
  none failed, under 3.0%.
- Run 2 (cap 300, TEST settings so controls could be pressed): paused at
  59/300 (50 passed, 9 failed), resumed, cancelled at 116/300 (97
  passed, 19 failed) with the cancelled message + failure reason
  "load: M1 von Mises ≤ Fy / 1; load: M2 von Mises ≤ Fy / 1 ×19";
  history listed both runs; reopening the done run from history showed
  the morning again.
- Open winner: table switched to "Steel I-Beam — Overnight Winner",
  4000 × 175.1 × 34.9 mm, all 2 checks pass. Original build unchanged.
- Walk-caught defects, fixed + re-walked exact-final: cancelled run had
  no message; winner cards crushed in 4 columns inside the rail; winner
  sizes in raw metres; size labels truncated beside range inputs
  (desktop rail + 390). Final start-sheet re-shot desktop + 390 after
  the last polish; morning/cancelled/history/winner shots are from the
  code that shipped except the label-stack change (start sheet only).
- Not walked: Kay starting a run through chat (brains offline on this
  VM; ask-first + action pinned by test instead), nothing-passes /
  original-best screens live (pinned by server + component tests),
  cheaper/stronger live (pinned by server tests; cheaper was offered
  live for steel, not pressed).

## Claude seams (named in code comments too)

1. Smarter search behind `planSearchPoints`/`candidateAt` (current:
   seeded Latin-hypercube spread + refine-around-best; simple on purpose).
2. Heavier finalist recheck where `propagate` is called in finalize
   (solid stress / independent recompute on winners before morning).
3. Second machine behind `runVersion` (pure function of IR + settings +
   values + original demands; receipts already travel with versions).
4. Final security/look pass: multi-instance worker behaviour (today:
   in-process interval; version insert-or-ignore + recomputed counts +
   finalize guard make double-stepping wasteful rather than corrupting,
   but duplicate autonomy "done" records are possible if two processes
   finalize — audit this), rate limits on start, look polish vs ConKay.

## Unsurfaced / gaps (named, not hidden)

- No notification when a run finishes (morning screen waits on the
  design; no email/push). Prompt didn't ask; Claude may add.
- History is per-design in the panel; `overnight-list` without buildId
  (all my runs) exists server-side but has no screen yet.
- Polling status read while running instead of realtime (above).
- Opening a winner doesn't update the `?build=` URL param (existing
  `openBuild` behaviour, not F1-specific).
- Variables are cross-section lengths only, max 8; a design with none
  gets an honest "nothing to search" sheet.
- Cheaper judges material estimate only (basis above).
- Uncertainty is 100-sample finalist scatter, not a heavier recheck.
- Guest/unsaved builds: panel mounts only on a saved build; prepare
  refuses honestly otherwise.

## Audit asks

Re-run the 18 + 5 tests; try cross-account and double-start against a
dev server; pause/cancel during finalist recheck; restart the server
mid-run and confirm resume from cursor; check cheaper gating on an
unpriced-material design; confirm original build byte-identical after
open-winner; 390 fresh-load the drawer path. Then refinement pass 2
per Ramaj's order (multiple passes per feature until generational) —
builder's suggested pass-2 list: Kay live start, notification on done,
global runs inbox, realtime instead of polling, heavier finalist
recheck, search quality on a design where phase-1 spread wastes tries.

---

# Pass 2 (2026-12-25, after F1-AUDIT-1) — ready for independent re-audit

Head `b0ff0418fd` on `local/wild-sweep-held-20261225`, base `730ee5e76d`,
pass-1 head `da7ff17bec`. Local held: no push/PR/merge/deploy/live DB.
Not claimed generational. Patches: `f1.patch` cumulative base..head
(177,701 bytes, 12 files, +2,664/−7, reverse-apply checked),
`f1-pass2.patch` pass-1..head (143,417 bytes, 7 files, +1,286/−261,
reverse-apply checked). Screenshots `f1/screenshots/pass2/` (9 png+webp).
Probe: `f1/pass2-probe.mjs`, fail-before `f1/pass2-probe-before.json`.
Walk: `f1/walk-pass2.mjs` + `walk390-pass2.mjs`, log `f1/walk-pass2-log.json`.

## Commits

- `6c761584f4` worker lease, exact counts, goal-first mornings, fresh seeds
  (overnight.js, repair.js, size.js, migration 555, server tests)
- `5a83b9307b` screens: active vs displayed, plain checks, seed and cap UX
  (OvernightPanel.tsx + test)
- `6ca5f7c74b` plain failure reason said once, not per load case (walk-caught)
- `5820fabf60` cap absurd utilization display at "over 10,000 %" (walk-caught)
- `b0ff0418fd` active-elsewhere banner copy

## What changed vs pass 1

- Worker single-flight in-process + DB lease (`lease_owner`/`lease_until`,
  30 s, renewed per version/finalist, released in finally). Overlapping
  step returns `waiting: "already_running"` and touches nothing. Finalize
  requires lease ownership; exactly one finalize and one autonomy `done`
  record. Step budget checked between versions; finalize yields between
  finalists and defers if the step already spent its budget. One slow
  synchronous version/finalist cannot be interrupted — named limitation.
- Counts/reasons recomputed from kept version rows + pruned baseline in
  the same transaction as the version insert, even if cancel/pause landed
  mid-version. Cursor `MAX(next_index,?)` never regresses. Prune (winners
  + ≤500 others) on finalize, cancel and fail; totals/reasons stay true.
  Failure reasons keep count + closest utilization, plain + raw.
- Open-winner conditional claim (`opening_claim`, 120 s); concurrent
  losers poll and return the winner's one build; sequential reopen
  idempotent; original untouched. Expiry-takeover duplicate-save path
  returns the existing winner if present — cost named, claim TTL minutes
  vs checkBuild seconds.
- Will-not-change shows loads, safety factors, materials, conditions
  (aero/cooling/battery/conduction/water-chemistry/tipping) and
  requirement limits, merged from `ir.requirements` + evaluated
  `demands.limits` by id — shown and enforced from the same source.
  Probe-found defect fixed in `repair.js`: compiled `{si,dim}` limit
  bounds made `weakerThan` compare NaN and refuse valid versions;
  `limitValue()` handles `{si,dim}`, unit strings, bare numbers.
- Goal-first why-lines: stronger leads closest-check % of limit vs
  original + headroom; cheaper leads material-estimate delta; lighter
  leads mass. Secondary deltas honest context; mass % omitted over
  200 %. No "heavier by 901 %" lead.
- Fresh stored seed per run (`crypto.randomInt`) unless the user sets
  one; seed shown in run header, history, active banners; explicit seed
  reproduces the same winners (pinned). Improve-again explores new
  versions by default.
- Panel active-vs-displayed separation: active run on another design is
  a banner (design, status, tried/cap, seed, open-that-design), never
  rendered as this design's card; history click while active keeps setup
  disabled with reason and polling tracks the active run. Setup blocked
  whenever any run is active. Polling: visible-tab only, backoff
  1.5→3→6→10 s while tried unchanged — named exception, no overnight
  realtime event exists server-side (`useLensRealtime` has nothing to
  subscribe to for this).
- Idempotency fingerprint (build, goal, cap, explicit seed, sorted
  variables with SI bounds): same key + same payload returns the prior
  run incl. cancelled (documented same-press semantics); same key +
  different payload refuses `idempotency_key_reused` by name. One-active
  partial unique index + immediate transaction; cross-process conflicts
  converted to prior/active answers, no throw leak.
- Failed worker runs: `failOvernightRun` conditional transition, prune,
  autonomy `failed` record with reason/tried/cap, exactly once. Intensity
  semantics unchanged (`off` refuses; person-triggered not daily-capped).
- Morning: per-check plain list on original + winners (raw secondary),
  original failing list plain, failure reasons plain-led with raw +
  count + closest. >8 variables: client cap = server max 8, default
  selection capped, count shown, filter (chosen stay visible), group
  headings, untick frees a slot, Start never dead from the cap.
  Panel text ≥14 px, inputs/checkbox rows/summary ≥40 px tap.
- Phase-2 centres: passed by goal score, else closest-to-passing by
  lowest worst utilization. `evaluate()` cost/demands opt-in
  (`{cost:true}`/`{demands:true}`); `sizeBuild` loop no longer pays.
- Migration 555 amended in place (created this sweep, unmerged): run
  `fingerprint`/`lease_owner`/`lease_until`, version
  `opening_claim`/`opening_claim_until`, one-active partial unique
  index. `ensureOvernightSchema` idempotently upgrades pass-1 DBs,
  sets `busy_timeout`, and if legacy duplicate active runs block index
  creation it skips the index and continues — named limitation.

## Evidence

- Fail-before probe on pass-1 head reproduced: will-not-change missing
  limits/conditions; 6 concurrent steps reasons summed 12 ≠ 10 failed;
  concurrent open-winner builds 2→4; stronger led "heavier by 0.665 kg
  (901 %)"; default seed repeated; idempotency mismatch silently
  returned old cancelled run; prune-on-cancel kept 600. Pass-after:
  kinds incl. condition+limit; 30/20/10 reasons sum 10, rows 30, one
  done record; builds 2→3 same id both callers; stronger leads 27 %
  vs 958 %; fresh seeds differ; mismatch refused; prune kept 500.
- Tests exact-final: server overnight 31/31 (18 pass-1 + 13 pass-2
  pins); touched server suites 128/128 (7 files: overnight, build-size,
  build-uncertainty, design-surface, design-routing, design-graph,
  autonomy-proof-run); frontend OvernightPanel 9/9 + BuildStage 7/7 =
  16/16. ESLint clean on changed server + frontend files. Scoped tsc
  (panel + test, app config) clean; full-app tsc still owed CI/memory.
- Live walk exact-final, isolated TEST DB (`f1/devdata-pass2`) + TEST
  account `f1pass2test`, backend 5050 `CONCORD_AI_INTENSITY=idle`,
  frontend 3000: 23/23 assertions. UI cheaper cap-20 (seed shown,
  estimate-led why, per-check plain list), UI stronger cap-20
  (closest-check-led, heavier secondary without %), action-seeded
  nothing-passes (0/10, plain reasons + closest, capped display) and
  original-best (originalBest=true) rendered in UI, idempotency
  mismatch refused by name at action level, active-elsewhere banner +
  setup disabled + no foreign controls, history-while-active banner +
  setup still disabled (active run paused for determinism — cap-300
  beam run can finish inside one page load; polling-while-running is
  pinned by frontend tests). Fresh-load 390: morning from top +
  start sheet, overflow 390/390 both. No "Server busy" in backend
  logs. Console errors were expected: 409 re-register, 401 pre-login
  probes, 400 the deliberate idempotency refusal.
- Kay live chat start NOT walked: brains offline on this VM (backend
  `ollama:false`, "Brains offline" in UI). Ask-first + shared-action
  path pinned by server tests; walk exercised the same lens actions
  Kay calls and labels it action-level.

## Remaining seams / gaps for Claude + re-audit

- Smarter search behind `planSearchPoints`/`candidateAt`; heavier
  finalist recheck at the uncertainty seam; second machine behind
  `runVersion`; final security/look review.
- Start rate limits beyond one-active + cap; no finish notification;
  no global runs inbox screen (server list without buildId exists).
- Polling instead of realtime (no overnight socket event); opening a
  winner doesn't update `?build=` (existing `openBuild` behaviour).
- Variables cross-section lengths only, max 8; cheaper = indicative
  material estimate only; uncertainty = 100-sample finalist scatter.
- Guest/unsaved builds and `conkay_designs`-only designs cannot run;
  runs operate on `conkay_builds`, actions under `conkay_design` so
  button and Kay share them (audit-judged correct, named deviation).
- Winner lineage = version row + run build id + brief text; no
  structured parent/provenance field yet (F2 will want it); winner
  `ir.design.id` remains the original id with name suffixed.
- Legacy duplicate active runs can block one-active index creation
  (runtime upgrade skips index, lease still guards stepping).
- Opening-claim expiry takeover cost; one slow synchronous
  version/finalist cannot be interrupted mid-unit.
- Full-app frontend typecheck owed in CI / adequate memory.

---

# Pass 3 (2026-12-25, after F1-AUDIT-2) — ready for re-audit defects only

Head `2d97d0d52e` on `local/wild-sweep-held-20261225`, pass-2 head
`b0ff0418fd`, base `730ee5e76d`. Local held: no push/PR/merge/deploy/
live DB/Tailscale, money off. Not claimed generational. Patches:
`f1.patch` cumulative base..head (203,741 bytes, 12 files,
+3,083/−7, reverse-apply checked), `f1-pass3.patch` pass-2..head
(48,368 bytes, 5 files, +492/−73, reverse-apply checked).
Screenshots `f1/screenshots/pass3/` (6 png+webp). Probe
`f1/pass3-probe.mjs`, fail-before `f1/pass3-probe-before.txt`,
pass-after `f1/pass3-probe-after.txt`. Walk `f1/walk-pass3.mjs`,
log `f1/walk-pass3-log.json`, raw `f1/walk-pass3.out`.

## Commits

- `5bb31f3db1` opened-state source of truth, claim-renew check,
  legacy reasons, dim guard (overnight.js, repair.js, server tests)
- `9aa4a339e0` screens: distinct morning states, reasons expand,
  uncertainty notes, seed fit (OvernightPanel.tsx + test)
- `2a261eec47` + `2d97d0d52e` walk polish: seed input width —
  plain class concatenation left base `w-[5.5rem]` winning over
  `w-36` at 390 ("fresh see"); `cn()` merge makes the width real
  (measured 104 → 144 px, placeholder fully visible in shot).

## Audit-2 defects closed

1. Concurrent different-winner opens: `runView` derives each
   winner's `openedBuildId` from version rows (single source of
   truth); `openOvernightWinner` no longer maintains the copy inside
   `winners_json` (the stale-snapshot overwrite). Pin: concurrent
   w0+w1+w0 → exactly 2 builds, view `[A, B, null]` exact.
   Fail-before probe view was `[null, null, C]`.
2. Claim-expiry takeover duplicate: pre-save renew change count
   checked (`AND opened_build_id IS NULL` too). Lost claim saves
   nothing: returns takeover's build if landed, else loops to
   wait/re-claim (deadline-bounded, `opening_in_progress` named).
   Renew→save→record is synchronous. Pin via `_testHooks.beforeSave`
   seam (lens actions never pass it): takeover-landed → returns
   theirs, builds delta 0; takeover-died (150 ms claim) → re-claim,
   exactly 1 build.
3. Original failing checks plain: `withPlainChecks(original.failing)`
   at start write and in `runView` (legacy rows too); panel line
   leads plain, raw secondary — same shape as checks list.
4. Nothing-passes contradiction: finalize `originalBest` requires
   ≥1 passed + feasible original + best score; `runView` gates
   legacy rows on passed>0 + winners present; panel heading
   distinct states — "already the best" (passed>0 only),
   "no version passed" (done, 0 passed; takes precedence when the
   original also fails, failing line below says so), "does not
   pass yet" (failing original with winners). Pins server + FE
   all three states.
5. Legacy terminal stale reasons: `ensureOvernightSchema` one-time
   `upgradeLegacyTerminalRuns` recomputes terminal counts/reasons
   from kept rows + pruned baseline; unrecoverable pruned remainder
   stored as `baselineUnknown` and rendered as a named reason
   ("versions pruned before their reason was kept (older run
   format)", raw `legacy pruned baseline unknown`) so counts +
   baselineUnknown = failed always. Pin: pass-1 fixture 999 vs
   failed 433, 503/650 rows → kept 286 + unknown 147 = 433,
   totals 650/217/433, second ensure (fresh connection) rewrites
   nothing. Note: ensure is once per DB handle — upgrade lands on
   next process/connection, the real upgrade path.
6. Polish: ensure ALTER duplicate-column tolerated (concurrent
   upgraders), index skip only for unique-constraint with named
   `console.warn`, non-legacy index errors throw (all pinned,
   incl. racing-exec wrapper). Seed placeholder "fresh seed",
   input 144 px at 390 fully visible. Failure reasons >6:
   "showing 6 of N reasons" + Show all/fewer toggle, no silent
   slice (FE pin). Limit display unit word from dim
   (`at most 20 kg`, `at least 0.5 m`, unknown dim words spelled
   out, never "(SI)"). `weakerThan` refuses dim-mismatch limits
   (`limitDim`: compiled dim or authored unit; bare numbers state
   no dim and compare numerically as before) with regression pins;
   assembly-repair suite green in touched run. Uncertainty
   warnings + method rendered plain under the scatter line
   (FE pin; live winners carried no warnings this walk).

## Evidence exact-final

- Fail-before probe reproduced: view `[null,null,C]`, original
  failing raw-only, nothing-passes `originalBest=true`, legacy
  reasons sum 999 ≠ 433, dim-mismatch `weakerThan` null,
  limit `at most 20 (SI)`. Pass-after all closed (probe-after).
- Tests: server overnight **37/37** (31 + 6 pass-3 pins); touched
  suites **148/148** (overnight, build-size, build-uncertainty,
  design-surface, design-routing, design-graph, autonomy-proof-run,
  assembly-repair); frontend OvernightPanel 12 + BuildStage 7 =
  **19/19**. ESLint clean changed server + frontend. Scoped tsc
  (panel + test) exit 0; full-app tsc still owed CI/memory, named.
- Live walk exact-final head `2d97d0d52e`, isolated TEST DB
  `f1/devdata-pass3`, TEST account `f1pass3test`, backend 5050
  intensity idle, frontend 3000: **18/18 assertions**. Concurrent
  opens action-level (same actions button+Kay call): w0/w2/w0 →
  two distinct builds + same-winner same build, view opened ids
  exact `[A, null, B]`, morning shows 2× "Open the saved winner".
  Nothing-passes 0/10 heading "no version passed", no already-best.
  Original-best 10/10 `originalBest=true` heading "already the
  best". Failing original (weak beam, 2 of 2 checks fail, closest
  1777 %): original.failing plain "stress in the material
  (von Mises)" + raw retained; stronger run 0/10, heading
  "no version passed" with plain failing line below.
  Fresh-load 390: morning + start sheet overflow 390/390, seed
  input 144 px placeholder "fresh seed" fully visible (shot
  viewed). Console errors exactly expected set (409 re-register
  on walk rerun, 401×5 pre-login). Kay chat not walked (brains
  offline; action-level labelled, ask-first pinned).
  Walk-caught: seed placeholder still clipped after first width
  fix (base width utility won) — cn-merge fix, full walk rerun
  exact-final. Servers stopped after walk; tree clean
  (`next-env.d.ts` dev rewrite restored, not committed).

## Remaining seams / gaps (unchanged unless noted)

Claude seams: smarter search, heavier finalist recheck, second
machine behind `runVersion`, realtime status event, finish
notification, global runs inbox, start rate limits, final
security/look, full-app typecheck in CI, structured winner
lineage for F2. Cross-process claim window: renew→save→record
synchronous in-process; a takeover landing inside that window
cross-process returns the recorded winner, unrecorded save is
the named cost bounded by renewed 120 s claim. Legacy upgrade
runs once per DB handle on ensure (next process/connection).
Polling exception, cross-section-only variables, indicative
material-only cost, 100-sample scatter — as pass 2.
