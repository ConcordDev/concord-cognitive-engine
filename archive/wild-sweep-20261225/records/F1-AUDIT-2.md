# F1 independent re-audit 2 — Overnight inventions pass 2

Auditor did not build this. Read-only: tests rerun, adversarial probes in
`/tmp/f1-audit2-probe.mjs` + `/tmp/f1-audit2-probe2.mjs` (in-memory and
/tmp file TEST DBs, cross-connection and cross-process), walk DB read
read-only, screenshots viewed. No code changed, nothing
pushed/merged/deployed, no Tailscale.

Head audited: `b0ff0418fd`, pass-1 head `da7ff17bec`, base `730ee5e76d`.
Pass-2 diff 7 files +1,286/−261; cumulative 12 files +2,664/−7.
Patches `f1.patch` 177,701 B and `f1-pass2.patch` 143,417 B both
reverse-apply clean (auditor-checked). Worktree clean.

## Verdict

**Trust it — small pass-3 list, then F2. Not quite generational yet,
nothing material.** Every audit-1 must-fix defect is closed under
adversarial execution, including the ones pass 2 could have faked:
cross-connection lease takeover mid-version and mid-finalize,
cross-process idempotency and one-active races, cancel during
finalize, prune/reason reconciliation on fabricated rows. What remains
is one executed morning-state defect (stale `winners_json` on
concurrent opens of *different* winners), one code-read duplicate-save
path in claim-expiry takeover, and honesty polish items. None corrupts
counts, creates duplicate runs, or misstates a solver result. A focused
pass 3 (below) closes them; F2 should start after it so the family
tree does not inherit the winners-state pattern.

## Reruns exact

- Server overnight **31/31**; touched suites **128/128** (7 named files);
  frontend OvernightPanel 9 + BuildStage 7 = **16/16**. All exact-final.
- ESLint clean on all 7 pass-2 files (server + frontend).
- Scoped tsc (panel + test, app config) exit 0, auditor-run. Full-app
  tsc still owed CI/memory — named, unchanged.
- Greps cumulative diff: no checkout/payout/royalty/provider/secret;
  "certified/guaranteed" only in a negative test assertion. Money off;
  estimate labelled indicative/not-a-quote everywhere.
- Walk log `f1/walk-pass2-log.json`: **23/23 assertions pass**, console
  errors exactly the named expected set (409, 401×5, deliberate 400).
  Walk DB exact-final runs reconcile by seed: cheaper 230109060
  20/18/2, stronger 1407021688 20/18/2, nothing 1853525113 10/0/10,
  original-best 1640427798 10/10/0, active-elsewhere 898161011
  cancelled 1/300 — each with exactly one started + one terminal
  autonomy record. (The DB also holds pass-1-era runs; autonomy
  done×38/started×25 totals include those pre-guard rows — exact-final
  per-run records are clean.) No "Server busy" in any pass-2 backend
  log (grep 0/0/0).

## Adversarial execution (auditor probes, beyond builder pins)

Concurrency / lease / counts:
- Lease expiry takeover **mid-version, second DB connection**: second
  stepper claimed and finished the run; first stepper's insert was
  ignored; final 20 tried / 13 passed / 7 failed, reasons sum 7, rows
  20 distinct idx, cursor 20, autonomy exactly [started, done].
- Lease expiry takeover **mid-finalize, second connection**: both
  callers returned done views; exactly one finalize landed, winner
  rows 3, autonomy [started, done] once.
- Same-handle concurrent steps/ticks: in-process guard returns
  `waiting:"already_running"`; 3 concurrent ticks (no worker state)
  still reconcile 30 tried, reasons sum = failed 10, one done record.
- Cancel during finalize: status cancelled, counts = rows 12,
  resume refused `wrong_status`, late fail returns false, autonomy
  [started, cancelled] only.
- Pause→resume inside `onVersionComputed` + second step: second waits
  on lease, run completes 20/20 rows exact, one done record.
- Boot lease: future lease from dead owner blocks with
  `already_running` tried 0; expired lease resumes and finishes.
- Fail exactly once: second fail false, cancel after fail
  `wrong_status`, autonomy [started, failed] once.
- Prune fabricated 650 rows (217 passed / 433 failed, 3 winners):
  dropped 147, kept 503 (3 winners + 500), totals 650/217/433,
  reasons sum 433, second prune drops 0 and changes nothing.

Open / idempotency / one-active:
- 5 concurrent opens same winner: builds 2→3, one buildId for all.
- Claim held by another, opened_build_id appears during poll: returns
  existing build, builds delta 0.
- Idempotency: same payload, variable order swapped, and
  unit-equivalent bound (`25 mm` vs `2.5 cm`) return prior run;
  cap/goal/seed-change/seed-omitted-after-explicit/bound/build changes
  all refuse `idempotency_key_reused` by name.
- **Cross-process** (3 node processes, barrier release, file DB):
  same key → one created, two `alreadyStarted`, same runId, one row,
  no throws. Different keys → one created, two `active_run_exists`
  naming the winner, one row. The immediate transaction + partial
  unique index hold outside one process.
- Legacy pass-1 schema (auditor-built): ensure adds
  fingerprint/lease columns, duplicate active runs block the one-active
  index (skipped, as named), start for the duplicate owner still
  refuses `active_run_exists` via the transaction check, other user
  on owner's build `not_found`, second-connection ensure idempotent.
- Migration 555 down drops tables (data-loss rollback, named in
  audit 1, idiom-consistent), up again clean with lease columns.

Honesty / goal / limits:
- `weakerThan`: `{si,dim}` vs `"20 kg"` same bound passes, loosened
  `{si:21}` refused, NaN bound refused (fail-closed), min string
  loosening refused. **Dim mismatch passes**: before
  `{si:20,dim:"mass"}`, after `{si:19,dim:"length"}` → null. In the F1
  flow both sides compile from the same requirements so dims cannot
  drift via variable edits; `repair.js` generally should refuse
  incomparable dims. Small hardening, not an F1 hole.
- Will-not-change limit display: `at most 20 (SI)` — shown and
  same-source, but no unit/dim word for the person. Thin.
- `evaluate` opt-in: default cost/demands null, notPriced [];
  opt-in cost real, demands keys exact, mass/worst identical.
  `sizeBuild` result shape never exposed cost/demands; no regression
  surface found (build-size suite green in the 128).
- Plain names map correctly incl. fallback (`mystery check at most 3`);
  raw retained secondary in panel and reason rows.
- Seed edges: explicit 0 / −5 / 4294967303 stored as given and
  reproducible by re-entering the same seed (rng truncates to 32-bit;
  displayed seed is the person's input, honest enough).

## Defects found (pass-3 list, prioritized)

1. **Concurrent opens of different winners lose one `openedBuildId`
   in `winners_json` (executed).** Two winners opened concurrently:
   builds correct (one each), version rows correct, but run view
   showed `[bld_A, null, bld_C]` — winner 2's opened id overwritten by
   the stale-snapshot `winners_json` update in `openOvernightWinner`.
   Morning then offers "Open as a new design" for an already-opened
   winner; pressing it returns the same build (no duplicate), so this
   is wrong state, not corruption. Fix properly: derive
   `openedBuildId` in `runView` from version rows (single source of
   truth) instead of maintaining it inside `winners_json`. Pin:
   concurrent different-winner opens, view shows both.
2. **Claim-expiry takeover can still save a duplicate build
   (code-read).** The pre-save claim renew
   (`UPDATE … WHERE opening_claim = ?`) ignores its change count. If
   `checkBuild` outlived the 120 s claim and another caller took over
   and landed, the renew touches 0 rows and this caller saves anyway,
   then returns the winner — leaving an orphan duplicate build in
   My Work. Handoff names the expiry cost, but the comment claims the
   renew prevents it; it does not. Fix: check renew changes; if the
   claim is lost, re-read and return/wait instead of saving. Pin via
   claim manipulation around a stubbed slow check or a seam.
3. **Original failing checks have no plain name (executed).**
   `runView.original.failing[0]` carries raw
   `tip: M1 von Mises ≤ Fy / 3` with no `plain` field, so the panel's
   "Starting design does not pass:" line renders solver jargon —
   audit-1 polish item only half-closed (checks list above it is
   plain). Fix: `withPlainChecks(original.failing)` in start/runView.
4. **Nothing-passes morning contradicts itself (screenshot).**
   Message says "Nothing passed…" while the card heading says
   "Starting design — already the best" (`originalBest` true when no
   version passed). Technically the original outscored failures;
   to a person it reads as a contradiction. Fix: heading/`originalBest`
   only when at least one version passed, or heading words for the
   nothing-passed case.
5. **Legacy terminal runs keep stale reason counts (executed).**
   A pass-1 terminal row with plain-object reasons summing 999 vs
   failed 433 still renders 999 after ensure-upgrade; recomputation
   only happens on writes. Feature is unmerged so real exposure is
   dev DBs, but "upgrades pass-1 DBs" should include a one-time
   recompute of terminal runs (or runView recomputes when stored
   counts disagree with failed). Pin with fabricated legacy row.
6. **Ensure-schema race (code-read).** Two processes upgrading a
   pass-1 DB simultaneously can both pass the column check and one
   `ALTER TABLE` throws duplicate-column uncaught; index creation
   catch-all also swallows non-legacy errors silently. Fix: tolerate
   duplicate-column, log/throw non-legacy index errors. Low odds,
   cheap fix.
7. Polish, named not blocking: seed placeholder clipped in rail
   ("fresh ea…", start-sheet screenshot); failure reasons silently
   sliced to 6 with no "and N more"; uncertainty warnings/method
   still not rendered; phone morning/start shots show panel content
   running under the floating Ask-Kay bar (scrolls, overflow 0
   asserted — evidence framing, not a defect); stronger winner at
   504 kg is honest goal-chasing within person-set ranges, why-lines
   now lead with headroom correctly.

## Acceptance vs audit 1

All nine must-fix items closed and independently executed above:
single-flight+lease+recomputed reasons+monotonic cursor; cancel
counts exact; concurrent open one build; limits+conditions shown
same-source; goal-first why-lines (walk: cheaper leads estimate,
stronger leads closest-check 2 % vs 23 %, heavier secondary without
%); fresh stored seed shown in header/history/banners, explicit
reproduces; active-vs-displayed separation with setup blocked and
polling tracking the active run (walk assertions + FE test);
prune on cancel/fail with true totals; idempotency fingerprint +
one-active constraint cross-process; failed-run autonomy record
exactly once. Polish items closed: plain per-check morning,
plain failure reasons with raw+count+closest, >8 cap/filter/count
UX, 14 px text / 40 px tap rows in code and screenshots,
visible-tab backoff polling named in code (still a polling
exception vs house realtime rule — no overnight socket event exists;
Claude seam, honestly documented), finalize yielding, evaluate
opt-in, closest-to-passing centres, cheaper/stronger/nothing/
original-best walked live. Kay chat start still not walked (brains
offline, action-level labelled, ask-first pinned) — boundary
unchanged, not a pass-3 blocker.

## Seams vs must-fix

Claude seams correct as-is: smarter search, heavier finalist
recheck, second machine behind `runVersion`, realtime status event,
finish notification, global runs inbox, start rate limits, final
security/look, full-app typecheck in CI, structured winner lineage
for F2 (version row + run build id traceable today).
Must-fix pass 3: items 1–5 above (6 if touching ensure anyway).
Estimated small: runView derivation + claim-renew check + plain
failing + originalBest heading + legacy recompute, each with a pin,
exact-final walk of morning/open states, then re-audit defects only.

## Numbers for parent

Verdict: trust + small pass 3, then F2; not generational yet,
nothing material. Reruns: server 31/31, touched 128/128, frontend
16/16, lint clean, scoped tsc 0, patches reverse-clean, walk 23/23
log + DB seed-reconciled. Adversarial holds: cross-connection lease
takeover mid-version and mid-finalize (counts exact, one done
record), cross-process same-key (1 created/2 already) and one-active
(1 created/2 refused), cancel-during-finalize, prune 650→503 totals
true. Executed defects: winners_json stale overwrite on concurrent
different-winner opens; original failing raw-only; legacy reasons
999≠433; dim-mismatch limit passes weakerThan. Code-read:
claim-expiry duplicate-save path, ensure-schema ALTER race.
