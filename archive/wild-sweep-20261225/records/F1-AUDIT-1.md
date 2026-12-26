# F1 independent audit 1 — Overnight inventions

Auditor did not build this. Read-only audit (tests + scratch probes in
`/tmp/f1-audit-probe.mjs`, walk DB read read-only); no code changed, nothing
pushed/merged/deployed, no Tailscale.

Head audited: `da7ff17bec` on base `730ee5e76d`, 5 commits, 11 files,
+1,638/−6. Patch `f1.patch` 112,037 bytes reverse-apply checked by auditor.

## Verdict

**Trust it with a named refinement list — send back for pass 2, not
generational yet, do not start F2 on top of the worker as-is.**
The core is real: real solvers judge every version, anti-cheat refuses
weakened questions, owner checks hold cross-account, original untouched,
winners are real ranked versions with receipts, honesty copy is strong.
What keeps it from generational is not the idea or the screens — it is
worker concurrency/count integrity (executed defects below), a few
acceptance surfaces that are thin (limits in will-not-change, per-check
morning list, stronger why-lines), and repeat-run/UX state modelling.
All are fixable in one focused refinement pass; none requires redesign.

## Executed evidence (auditor reruns)

- Server new tests **18/18** rerun exact.
- Touched server suites **115/115** rerun (handoff claimed 114/114;
  +1 somewhere in the touched set — count basis drift, all green).
- Frontend OvernightPanel 5/5 + BuildStage 7/7 = **12/12** rerun exact.
- Lint changed frontend panel+test clean; changed server files clean.
- Patch reverse-apply clean. Diff 11 files, deletions 6 lines total,
  shared-file edits minimal and named (size.js evaluate extension,
  conkay-design domain +29, ask-first +1, routes boot hook +5,
  BuildReportCard/BuildStage mount wiring).
- Greps: no checkout/payout/royalty/provider-key/trademark strings;
  "guarantee" appears only as "not a guarantee"; "Claude seam" comments
  are prompt-sanctioned. Money off; estimate labelled indicative/not a
  quote/nothing for sale everywhere it appears.
- Walk DB (`f1/devdata/concord.db`, read-only) verifies run 1 numbers:
  cap 20, 20/20 passed, winners marked 3. It also contains the defects
  in §1–2 below in real walk data.
- Full-app `tsc` OOM claim plausible: `f1/typecheck.out` shows V8 heap
  death at 3,072 MB; VM has ~8 GB total/~2 GB available at audit time.
  Scoped typecheck output empty (exit 0 claimed). Full typecheck still
  owed in CI/Claude — named, not hidden.

## Material defects (executed, pass 2 must fix)

### 1. Worker ticks overlap; concurrent steps corrupt failure-reason counts
`ensureOvernightWorker` fires `tick()` every 1 s with no in-flight guard;
a tick stepping up to 3 runs × 800 ms (plus finalize uncertainty) routinely
outlives the interval, so the same run is stepped concurrently in one
process. Auditor probe: 6 concurrent `stepOvernightRun` on one cap-30 run
finished done with tried/passed/failed exact (30/20/10, rows 30) but
**failure-reason counts summed to 12 against 10 failed** — reasons are
incremented from a stale row snapshot per concurrent step, unlike
tried/passed which are recomputed from rows. Walk DB shows the pre-guard
form: **21 autonomy `done` records for 3 finished runs** (11 for run 1);
the final-commit finalize guard now prevents duplicate done records
(probe: 1), but concurrent finalize still repeats 3×100-sample
uncertainty work, and concurrent version steps still double-count reasons
and can regress the cursor (`next_index = index+1` unconditional).
Fix: single-flight per run (in-process set + a DB claim/lease so
multi-instance is safe too), reasons recomputed from version rows like
counts, cursor update monotonic (`MAX(next_index, ?)`), finalize claimed
once. Pin: concurrent-step test asserting reasons sum == failed.

### 2. Cancel/pause mid-version inserts a version the counts deny
Version insert is unconditional; only the counts update is guarded on
`status='running'`. Cancel during `runVersion` ⇒ row inserted, tried/
passed/failed/message stale. Executed twice: auditor probe cancelled at
"11 of 300 (6 passed, 5 failed)" with **12 version rows, 6 passed**;
walk DB cancelled run says 116/97/19 with **117 rows, 98 passed, max
idx 116**. The morning/cancelled screen therefore understates real work
by one and `keptVersions` disagrees with `tried`. Fix: insert inside the
transaction only if still running (or count it honestly), and derive
message counts after the step settles. Pin: cancel-during-step test.

### 3. Double-open winner race creates two builds
Sequential reopen is idempotent (pinned), but two concurrent
`openOvernightWinner` calls both pass the `opened_build_id` check across
the `checkBuild` await and both save. Probe: builds 2 → 4, two different
buildIds returned. Panel busy-state hides it for one tab; Kay + button,
or two tabs, hit it. Fix: claim `opened_build_id` conditionally
(placeholder/unique update) before saving, or save-then-claim with loser
deleting/returning winner's build. Pin: concurrent-open test.

### 4. "Will not change" omits limits (and conditions)
Prompt: loads, safety factors **and limits** shown as will-not-change.
`willNotChange()` lists load/safety-factor/material only. Probe: design
with a `requirements` mass limit prepared with kinds
`[load, safety factor, material]` — the limit is enforced by
`weakerThan` but never shown. Conditions (flight speed, temperatures,
carried masses beyond dim=mass) likewise unlisted. Fix: list requirements
limits with label/min/max and condition parameters; pin in prepare test.

### 5. Stronger winners explain themselves badly
Why-lines are goal-blind: mass delta first, cost second, closest check
third. Probe stronger run (failing post): winner why leads
**"heavier by 0.665 kg (901 %)"** and "material estimate $2.07 against
$0.21", never stating the actual win — closest-check use fell from
958 % to 27 % of limit. A person asking for stronger is told mainly that
it got heavier and pricier. Fix: goal-first why-line (lighter→mass delta,
cheaper→estimate delta, stronger→closest-check delta vs original), other
deltas after. Pin per goal.

### 6. Fixed default seed makes "improve again" repeat itself
Default seed is constant `20261225`, panel exposes no seed. Same design +
same ranges + same cap ⇒ identical versions and identical winners every
run; the copy even says "same ranges and seed try the same versions"
without letting the person change or see the seed. Determinism is
correct per prompt; the default should be a fresh stored seed per run
(shown in history/morning), explicit seed still reproducible. Pin:
two default starts get different seeds; explicit seed reproduces.

### 7. Panel run-state model confuses active vs displayed run
- `overnightPrepare` returns the owner's active run on **any** design;
  opening a different design shows that run's card + controls in this
  design's panel (designName is shown, but placement misleads, and setup
  is hidden).
- Clicking a history run while another run is active replaces the
  displayed run; `active` derives from the displayed run, so setup
  reappears and Start walks into a server `active_run_exists` refusal;
  polling also stops tracking the real active run.
Fix: separate `activeRun` (global, banner + link to its design) from
displayed/history run; setup disabled with reason while any run active.

### 8. Prune bound only applies on finalize
Prompt: keep winners + at most 500 others per run, totals true.
`pruneVersions` runs only in finalize. Probe: cancelled run with 600
version rows kept **600**. Failed runs likewise. Cap is 1000, so storage
is bounded, but the stated bound is not kept. Fix: prune on
cancel/fail too (and/or during stepping past 500). Pin.

### 9. Idempotency key ignores payload
Same key + different build/goal returns the old run `alreadyStarted`
(probe: stronger-on-post with shelf run's key returned the cancelled
shelf run). Panel mints per-press keys so the button path is safe; Kay
retries with a reused key silently get the wrong run. Fix: store a
payload fingerprint with the key; mismatch ⇒ named refusal. Related:
concurrent same-key starts across processes hit the unique index as an
uncaught throw (check-then-insert), and one-active has no DB constraint
(multi-instance race; in-process it is synchronous-safe). Fix with the
§1 claim work: catch conflict → return prior; partial unique index on
active-per-owner if SQLite idiom allows.

## Acceptance, bullet by bullet

| Prompt bullet | Verdict |
|---|---|
| Press Improve overnight on a design | Met, thin: section open by default but setup behind an extra "Set up an overnight run" press; panel only on saved builds (named) |
| Pick what may change + ranges | Met: cross-section lengths only (geometry dims minus `length`, loft sections), defaults ¼×–4×; >8 default-checked possible on many-part designs → server refusal with no client-side cap/count warning (thin) |
| Goal lighter/cheaper/stronger; will-not-change shown | Thin: goals real, cheaper gated on real estimate; limits/conditions missing from will-not-change (§4), list collapsed in `<details>` |
| Start, close page | Met: server worker, boot resume hooked at router creation (server.js mounts router at boot), cursor+centres saved |
| Morning: original beside ≤3 winners, real numbers, checks passed, tried/failed/commonest reasons | Thin: stacked cards in rail (walk-justified, numbers real and DB-verified), but per-check list not rendered (count + closest only, data present in winner.checks), failure reasons are raw solver jargon ("load: M1 von Mises ≤ Fy / 1") not plain-check words, original-failing reasons not shown |
| Open winner = new design, original unchanged | Met sequentially (byte-identical pinned); concurrent race §3; lineage is brief-text + version row, no structured parent field (F2 will want it) |
| Pause/resume/cancel, earlier runs | Met with §2 count defect; history per-design only, global list unsurfaced (named) |
| Saved runs migration 555, winners + ≤500 others, true totals | Thin: schema/idiom good, totals true except §2; prune §8; down() drops tables (data-loss rollback, idiom-consistent but name it) |
| Worker small steps, yield, time limit, restart resume, one active, cap 300 | Thin: 800 ms budget checked between versions — one slow `runVersion` or finalize uncertainty (3×100 propagate) is unbounded synchronous-ish work; probe step(800 ms) took 964 ms including finalize; tick overlap §1; "Server busy. Retrying in 2s…" banner visible in desktop morning screenshot |
| Actions owner-checked, Kay same actions, ask-first start | Met: cross-account executed in tests + auditor read of every action (runRow owner-scoped, loadBuild owner-scoped, signedIn gate, anon refused); ask-first registry entry wired through chat-agent approval-card path + bridge risk; Kay live start not walked (brains offline, named) |
| Screens start/running/morning/history, ConKay look, 1440+390 | Met-thin: coherent ConKay rail look, design is biggest thing on page, 390 fresh-load overflow 0 on 4 screens (walk390 DONE; combined-script 390 timeout superseded, disclosed in log); text 11–12.5 px and range inputs/checkbox tap targets under 40 px (buttons are 40 px); phone morning shot is mid-scroll with winner mass clipped — evidence quality, re-shoot in pass 2 |
| Simple seeded search, named seam | Met: LHS log-space + refine centres, determinism pinned, `planSearchPoints`/`candidateAt`/`runVersion` seams commented; phase-2 centres fall back to first failed rows when nothing passed phase 1 (not closest-to-passing) — search quality thin |
| Tests prompt-listed | Met: all six prompt tests present + more; missing pins are exactly §1/2/3/8 races |
| Cheaper only with existing estimate; original-best says so; nothing-passes says so | Met, executed in tests; cheaper basis = mass × library costPerKgUsd, same basis as make.js, null never zero (read + test); material-override costs are person-stated, labelled indicative |
| Intensity: off unless allowed, daily-job + record every try | Met-thin, deviation justified: person-triggered run correctly not daily-capped; off refuses start + stepping (executed); recordRun start/done/cancel — worker **failed** runs record nothing in autonomy_runs; duplicate done pre-guard (§1) |
| Anti-cheat weakerThan | Met: loads total (1 % tolerance), safety factor, limits, dropped solver all refuse; variables cannot be loads/factors/materials/spans by construction (listParameters geometry dims only); geometry width/height on some parts is layout-ish but checks + demands still judge it |
| Uncertainty finalists | Met-thin: 100-sample propagate, unavailable honest; warnings/method returned but not rendered in panel |

## Deviation judgment: builds vs designs

**Correct call, not a scope miss.** `conkay_builds` is what My Work shows
and Kay edits/sizes; actions remain under `conkay_design` so button and
Kay share them; deviation named in handoff with reasoning. Costs to name
in pass 2: designs living only in `conkay_designs` store cannot run
overnight (prepare refuses honestly); winner lineage for F2 is
`conkay_overnight_versions.opened_build_id` + run.build_id + brief text —
traceable server-side, but a structured parent/provenance field on the
winner build would make F2's tree honest without text parsing. Winner
`ir.design.id` is unchanged from original (name suffixed) — check F2
assumptions against that.

## Thinning sample

Of 18 server tests: all assert real behaviour (no tautologies found);
the thin spots are coverage-shaped, not assertion-shaped — races,
cancel-during-step, concurrent open, prune-on-cancel, limits in
will-not-change, stronger why-lines, seed repeat. Frontend 5 tests cover
states honestly; no test for >8 checked, active-on-other-design, or
history-while-active. Walk evidence is real but pre-final-guard for
morning/cancelled shots (server-only change after; start sheets
exact-final), Kay/cheaper/stronger/nothing/original-best not walked live
(named). Handoff honesty is high: gaps list matches auditor findings
except §1–9 above, which it partially anticipates as "multi-instance
audit this" — auditor verdict: it is single-instance too.

## Refinement pass 2 list (prioritized)

**Must fix now (integrity):**
1. Worker single-flight per run + DB claim; reasons recomputed from rows; monotonic cursor; concurrent-step pin (reasons sum == failed, one done record).
2. Cancel/pause during version: counts/message/keptVersions agree; pin.
3. Concurrent open-winner: one build; pin.
4. Will-not-change includes limits + conditions; pin.
5. Goal-first why-lines (stronger delta stated); pin per goal.
6. Fresh stored seed per default run, shown; explicit seed reproducible; pin.
7. Active-vs-displayed run state separated; setup blocked with reason while any run active; active-on-other-design banner/link.
8. Prune on cancel/fail; pin. Idempotency fingerprint mismatch refusal; conflict-catch return-prior.
9. Worker failed runs recordRun `failed` with reason.

**Generational polish (same pass if capacity, else pass 3):**
10. Morning per-check list in plain-check words; failure reasons translated; original-failing reasons shown.
11. >8 variables: client count + cap enforcement before Start; group/search long variable lists.
12. Tap targets ≥40 px for inputs/checkbox rows; text floor review vs ConKay rail norms; re-shoot phone morning from top.
13. Polling: useLensRealtime if a channel can carry run status, else visibility-aware backoff polling with the exception documented in code (house AGENTS.md says realtime, not polling timers).
14. Finalize/step budget: yield between finalists; per-version slow-design guard named; evaluate() cost/demands opt-in so sizeBuild's inner loop doesn't pay for them.
15. Phase-2 centres from closest-to-passing (worst utilization) when nothing passed.
16. Live-walk Kay ask-first start (brains permitting), cheaper, stronger, nothing-passes, original-best; full-app typecheck in CI memory.
17. Global runs inbox + finish notification (builder-named gaps) — generational morning experience, not integrity.

**Leave for Claude (seams correct as-is):** smarter search behind
planSearchPoints/candidateAt, heavier finalist recheck, second machine
behind runVersion, final security/look review, start rate limits
(one-active + cap bound it meanwhile).

## Numbers for parent

Verdict: trust + refinement pass 2, not generational, F2 waits.
Tests rerun: server 18/18, touched 115/115 (claimed 114), frontend
12/12, lint clean both. Executed defects: reasons 12≠10 concurrent,
cancel 12 rows vs 11 tried (walk DB 117 vs 116), double-open 2 builds,
limits missing, stronger why "heavier by 901 %", prune-on-cancel 600
kept, idempotency wrong-run return. Walk numbers verified in DB;
autonomy done×21 pre-guard, guard verified working in probe.
