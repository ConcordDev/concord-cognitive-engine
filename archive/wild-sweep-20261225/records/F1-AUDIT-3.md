# F1 independent re-audit 3 — Overnight inventions pass 3 (defects only + fresh sample)

Auditor did not build this. Read-only: suites rerun, adversarial probe
`/tmp/f1-audit3-probe.mjs` (in-memory + /tmp file TEST DBs, cross-process
child openers and concurrent ensure), walk log + walk DB read read-only,
screenshots viewed. No code changed, nothing pushed/merged/deployed,
no Tailscale.

Head audited: `2d97d0d52e`, pass-2 head `b0ff0418fd`, base `730ee5e76d`.
Pass-3 diff 5 files +492/−73; cumulative 12 files +3,083/−7.
Patches `f1.patch` 203,741 B and `f1-pass3.patch` 48,368 B both
reverse-apply clean (auditor-checked). Worktree clean.

## Verdict

**GENERATIONAL for F1's headless scope — F2 starts. Stop the F1 loop;
no pass 4.** Every F1-AUDIT-2 defect is closed under auditor execution
beyond the builder pins, including cross-process claim takeover landing
during a slow check (parent saved nothing, returned the child's build,
exactly one build total) and concurrent opens of all three winners
with duplicates (8 calls → 3 builds, view exact). What remains is
trivial named residue in manually-corrupt or unreachable states
(below), plus the standing boundaries that were never F1-pass
closable: full-app typecheck in CI/memory, Kay chat start with brains
offline (action-level, ask-first pinned), Claude seams (smarter
search, heavier finalist recheck, second machine, realtime event,
notification/inbox, rate limits, structured lineage for F2).
Continuing to loop F1 would repaint; the family tree should not wait.

## Reruns exact

- Server overnight **37/37**; touched suites **148/148** (8 files:
  overnight, build-size, build-uncertainty, design-surface,
  design-routing, design-graph, autonomy-proof-run, assembly-repair).
- Frontend OvernightPanel 12 + BuildStage 7 = **19/19**.
- ESLint clean on all 5 pass-3 files (server + frontend). Scoped tsc
  (panel + test, app config) exit 0, auditor-run. Full-app tsc still
  owed CI/memory — named, unchanged.
- Cumulative diff greps: no checkout/payout/royalty/provider/secret;
  "certified/guaranteed" only in a negative test assertion. Money off;
  estimate labelled indicative/not-a-quote.
- Walk log `f1/walk-pass3-log.json`: **18/18 assertions**, console
  errors exactly the named expected set (409, 401×5). Walk DB holds
  four walk reruns (16 runs); final set reconciles by seed with the
  log — main 1840279535 20/17/3 opened rows 2, nothing 1608630716
  10/0/10, original-best 1432596847 10/10/0, weak-stronger
  1728990707 10/0/10 — rows = tried, row-passed = passed on every
  run, autonomy exactly 16 started + 16 done.
- Screenshots viewed: desktop concurrent-open morning (20/17/3,
  seed shown, plain checks), nothing morning ("Starting design — no
  version passed", no already-best), failing original (plain failing
  line + raw secondary, 1777 %), phone 390 start sheet (seed input
  wide, "fresh seed" placeholder fully visible), phone 390 morning
  (mid-scroll under Ask-Kay bar; overflow 390/390 asserted in log —
  evidence framing, not a defect).

## Adversarial execution (auditor probe, beyond builder pins)

Opens / claim:
- 8 concurrent opens across all 3 winners with duplicates: builds
  delta exactly 3, same winner → same build every call, distinct
  winners → distinct builds, `runView` opened ids exact per winner,
  original IR byte-identical after.
- **Cross-process takeover landed during slow check:** parent claim
  expired inside `beforeSave`, child process claimed and landed;
  parent renew touched 0 rows, saved nothing, returned child's build
  `alreadyOpened`, total builds delta **1**. This is the audit-2
  duplicate-save path, closed across processes, not just via stub.
- Cross-process child waits on live claim while parent checks slowly
  (400 ms): child returns parent's build, delta 1.
- Builder pins additionally cover takeover-died 150 ms reclaim
  (exactly 1 build) and deadline-bounded `opening_in_progress`.

Plain original / heading matrix:
- Legacy-shaped row (original.failing raw-only, no plain): runView
  derives plain "stress in the material (von Mises)", raw retained.
  Start-write path plain pinned by builder test; walk weak beam
  plain + raw in UI.
- originalBest matrix (fabricated rows): passed 0 → false in all
  four combinations (winners/no winners × feasible/infeasible);
  passed 5 + winners + feasible → true; passed 5 + no winners →
  false. One unreachable cell: passed 5 + winners + **infeasible**
  original + stored best flag → view true, panel heading would say
  "already the best" above a failing line. Unreachable via pass
  1–3 finalize (all required feasible original); trivial named
  below, panel could gate on feasible if touched.

Legacy terminal upgrade:
- Recoverable pruned baseline: kept rows 10 (4 pass/6 fail) + pruned
  baseline 5 versions/2 passed/3 reasons, stored counts wrong 999 →
  totals 15/6/9, reasons 6 kept + 3 pruned = 9, second ensure
  (fresh handle) stored bytes identical.
- No version rows at all (650/217/433, plain reasons 999): totals
  preserved exactly (pruned inferred from stored true totals),
  reasons = one named unknown 433. No invented split.
- Cancelled stale row reconciles 4/2/2 reasons sum 2.
- **Concurrent ensure, two processes** on the 503/650 legacy file:
  both exit clean, both read 650/217/433 reasons sum 433.
- Corrupt structured baseline (pruned counts 999 vs failed 4):
  reasons sum 1001 ≠ 4 and upgrade rewrites the same bytes on every
  ensure (stored identical, so no churn visible, but "rewrites
  nothing" is false for this state). Only reachable by hand-corrupting
  a structured baseline pass-2 code writes from removed rows;
  trivial named below.

Ensure schema:
- Builder pins: ALTER duplicate tolerated via racing wrapper,
  duplicate-active index skip logged by name, non-legacy index
  error throws. Auditor extra: pre-existing **non-unique** index
  with the one-active name silently satisfies `IF NOT EXISTS` —
  unique index absent, no warning. Manual/dev-DB state only; start
  immediate-transaction active check still guards (cross-process
  proven audit 2). Trivial named below.

weakerThan dims / limit display:
- Refused: min-bound mass→length, authored "500 mm"→mass,
  force→mass. Kept correctly: "44 lb"→"19 kg" tightened,
  loosened "21 kg" refused, unknown dim same-both-sides kept.
- Passes (named): "50 %" (ratio) → mass bound and bare "20" →
  mass compare numerically — `limitDim` deliberately returns null
  for ratio/bare, so a ratio-to-dimensioned drift is not refused.
  In the F1 flow both sides compile from the same requirements;
  repair.js general hardening if touched. Dim case "Mass" vs
  "mass" false-refuses — fail-closed direction, canonical dims
  are lowercase.
- Display: force "at most 500 N", pressure "at most 2000000 Pa",
  unknown dim spelled "moment of inertia", authored min+max
  "at least 5 kg, at most 20 kg", temperature K, no-dim bare
  number, no "(SI)" anywhere.

Fresh acceptance sample (no regression):
- Owner: intruder open refused `not_found`; idempotency same
  key+payload returns same run, different goal refused
  `idempotency_key_reused`.
- Restart across DB handles: partial 5 → close → reopen → finish
  20/20, idx 20 unique, winners all lighter than original,
  reasons sum = failed 7.
- Goal/honesty states walked live pass 3 (nothing 0/10, best
  10/10, failing-original stronger 0/10) and pinned server + FE;
  reasons >6 expand with count and uncertainty warnings/method
  render (FE pins; live winners carried no warnings, named).

## Trivial named residue (not looped, fold into F2/Claude if touching)

1. Corrupt structured pruned baseline (counts > failed) renders
   reasons sum ≠ failed; upgrade rewrites identical bytes each
   ensure. Cap/reconcile in `recomputeTotals` if touched.
2. Ratio/bare-number limit → dimensioned limit passes `weakerThan`
   numerically; dim strings case-sensitive (false-refuse only).
3. Pre-existing non-unique index with the one-active name silently
   blocks the unique index, no warning. Verify index SQL in ensure
   if touched.
4. Legacy-shaped originalBest + passed + winners + infeasible
   original heading precedence (unreachable via any shipped
   finalize). Gate panel heading on feasible if touched.
5. Reasons-expand state persists across history runs; duplicate
   uncertainty warning strings share a React key. Cosmetic.
6. Standing boundaries: full-app tsc CI/memory; Kay chat start
   brains-offline action-level; polling exception (no realtime
   event); cross-section-only variables; indicative material-only
   cost; 100-sample scatter; Claude seams as handoff lists.

## Stopping recommendation

Explicit: **stop F1 refinement, start F2 Family tree of inventions
from head `2d97d0d52e`** (migration 556 recheck at boundary).
Audit-1's nine must-fix and audit-2's five-plus-polish are all
closed under independent execution; fresh sample shows no
regression in owner/idempotency/restart/goal/honesty. Remaining
items are corrupt-state residue, unreachable heading cell, and
named Claude seams — a pass 4 would repaint. F2 note from audit 2
stands: structured winner lineage/provenance field is F2's to add;
version row + run build id are traceable today, and the
opened-state source-of-truth pattern (derive from rows, never
maintain a JSON copy) is the one to inherit.

## Numbers for parent

Verdict: GENERATIONAL (F1 headless scope), F2 starts, no pass 4.
Reruns: server 37/37, touched 148/148, frontend 19/19, lint clean,
scoped tsc 0, patches reverse-clean, walk 18/18 log + DB
seed-reconciled. Adversarial holds: 8 concurrent opens → 3 builds
view exact; cross-process takeover-landed → parent saved nothing
delta 1; child waits live claim → same build delta 1; legacy
recoverable/no-rows/cancelled/concurrent-ensure all reconcile
650/217/433 class exact; dim mismatch refused min+max+authored.
Trivial named: corrupt pruned baseline sum, ratio→dim weakerThan,
non-unique index name squat, unreachable infeasible-best heading,
expand-state persistence. Boundaries: full tsc CI, Kay brains
offline, Claude seams.
