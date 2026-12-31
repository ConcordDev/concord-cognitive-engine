# Handoff — Analytics · The Green-Bar (`redesign/analytics`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until maintainer merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Record only.

- Lens: Analytics
- GitHub branch: `redesign/analytics` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `73ee7f57e27cf898a2c60676d1477b301c43ac9e`
- Base main: `14f742fcc768e21c6406325d00f9f91c5c419094`
- Approved look: `~/workspace/lens-redesign/analytics/APPROVED-LOOK.md`
- Concept picture: `concept-greenbar.webp` in `~/workspace/lens-redesign/analytics/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/analytics-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/analytics/page.tsx` (M)
- `concord-frontend/components/analytics/GreenBar.tsx` (A)
- `concord-frontend/tests/analytics-greenbar.test.tsx` (A)
- `concord-frontend/tests/analytics-page-analyst-link.test.tsx` (M)
- `docs/lens-dossiers/analytics.md` (M)
- `server/domains/analytics.js` (M)
- `server/tests/analytics-greenbar-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/analytics-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Analytics — The Green-Bar (Tier 3) DONE local
- Branch `local/analytics-held-20261224`, head `73ee7f57e27cf898a2c60676d1477b301c43ac9e`, base/main `14f742fcc768e21c6406325d00f9f91c5c419094` (ls-remote verified before commit, unmoved). Local only, no push/PR.
- 7 files: `server/domains/analytics.js` (+greenbar-board/run/rerun/delete-run/import/export/calendar over tracked-event tables; dashboard retention widget computed, was unknown-kind), `server/tests/analytics-greenbar-honesty.test.js` (7 pins), `components/analytics/GreenBar.tsx`, analytics page thin shell (creator/platform/bench panels unmounted, records preserved), `tests/analytics-greenbar.test.tsx` (3), `tests/analytics-page-analyst-link.test.tsx` (page contract rewritten: Green-Bar shell, no Ask-the-analyst pill while FIX-analytics-005 held), dossier §8 appended preserving B9 audit. No shared menu/top/Home/manifest/hooks; no new font (approved Doto/Libre Franklin/PT Mono held, existing stacks).
- Approved: The Green-Bar maintainer 2026-12-22 09:07 ET (header pending, final line governs). Rooms Tables · Procedures · Results · Reports · Reproduce once; pale green fanfold bars, tractor-feed holes, dot-matrix graphite, olive sole action. Sheet PROC/table/N/SEED, run date, SHA-256 input hash over exact rows+params, excluded count; REPRODUCED overstrike only on identical same-table/procedure/seed re-run, changed data prints field diff (array-recursive, hash truncated) and preserves original sheet.
- Depth/honesty: real server statistics — describe (n/mean/sample SD/SE/quartiles/counted histogram), Welch t-test + seeded bootstrap CI (2000 resamples), one-way ANOVA, OLS regression (perfect-fit JSON-safe) — plus event procedures funnel/retention/cohort (counts only, no member ids)/breakdown/range/path over the same log. Excluded missing/non-numeric/other-group rows counted never zero-filled; ambiguous/tiny groups refused named; assumptions stated NOT checked, p = model evidence not cause. Source honesty: tracked-event tables are account data on the server; bound Concord Local folder separate, raw rows never leave device there, aggregates only return — local-status/local-analyze surfaced, not-bound plain. CSV import content-hash dedupe, single track, row delete; dashboards computed widgets (retention fixed+pinned), saved funnels/cohorts, threshold alerts evaluated in-room nothing pushed, platform global counts labelled platform-wide not your tables. Export aggregates/params/seed/hash only, raw rows/distinct ids never travel, no import by design.
- Proof: exact-final populated TEST walk 25/25 (`green24857963`, after retention-widget server change + backend restart: empty honest local not-bound → CSV import 6 rows inventory reconciles → same CSV deduped → t-test sheet diff 10/Welch t(4)=6.1237/p=0.0036/seed 42/no stamp → identical re-run REPRODUCED stamp → regression spend=1+2·value r²1 → ANOVA grand mean 21 F/eta² → funnel 100% + saved → retention day0 6/6 → cohort 6 of 13 counts only → breakdown A 3 (50%) → range last7 6 vs prior 0 → path 1 journey → dashboard metric widget value 6 → alert FIRING nothing pushed → platform counts labelled → export download content-verified aggregates-only no distinctId → changed-data re-run 20-field diff n 6→7 original preserved → Calendar re-run reminder confirmed+deduped → local analyse not-bound plain refusal → fresh-load true-390 every room overflow 0 → zero page errors). Server 123/123 across 10 analytics suites (7 new pins); frontend 53/53 across 17 analytics suites (3 new + analyst-link rewritten); ESLint touched 0 errors/47 warnings; full typecheck not claimed.
- Critique/polish fixes: local-status first-paint race retry; breakdown dimensions/value shape + derived pct; path depth-prefix strip; stamp moved off SE column smaller/72% opacity; percent/summary precision rounded; diff array recursion + hash truncation; retention widget; phone sheet mono 12px. Concept nits not reproduced: invented May 2026 dates/sales_q3 counts/Group B 12%/$154.30/p=0.003, sheet wordmark, v1.4.2 hash, Local-locked claim, garbled histogram, ambiguous diff column, assumptions-checked claim, duplicate furniture.
- Held/unbuilt: manifest/Home + approved fonts, concept binary for PR, creator revenue/DTU desk, platform live desk, analyst-bench calculators (funnelAnalysis/cohortAnalysis/detectAnomalies/trendForecast), Ask-the-analyst chat (FIX-analytics-005 context scoping held, pill removed), keep-menu, world-summary (no world picker) — named, records preserved; bound-Local success path not walked (no folder bound on VM), not-bound refusal walked. Files (export download verified) + Calendar (re-run reminder confirmed+deduped) counted; Reading Room/Marketplace/Local link-only labelled, Marketplace share/selling off.
- Evidence: `~/workspace/analytics-build/screenshots/00-concept-vs-build.png` + 01–08 + concept, `CONCEPT-CRITIQUE.md`, `walk.mjs`, `walk-final.log`.
- Count basis 50 incl. Restaurant: done 22, remaining 28 of 50 (Tier 1: 0, Tier 3: 28), next Government. Quality checkpoint 5 after Government/Database/Security/Nonprofit, before Agriculture. Not ready: later push choice after Home/stack, maintainer merge/deploy, independent live second walk desktop + fresh 390.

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

Title: `Analytics: The Green-Bar (held redesign, record only)`

Body outline:
- One app: Analytics redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).

## Figma-refine pass — lens 22/50 (2026-12-28, builder; audit next)

Concept board first (local, illustrative); component spec + SVG
board + tokens under `design/` (public-safe). Archive patch 3-way:
one conflict (page shell) — Green-Bar shell kept, main's newer
MissingCause bench preserved below the sheet; no security notice.
Inventory 42 actions, UI wires 29, unsurfaced 13 named dossier §9.
Hardening: signed-out actor/platform refused (board empty),
bench calculators refuse coerced counts/points, event-track strict
types, alert/dashboard strict+atomic, seed/group/key strict,
overflow sheets refused, CSV duplicate/ragged/over-cap refused,
zero-base percent undefined, board cohorts counts-only, UI
seed/alert validation + dirty guard. Contract updates named:
bench poison pins now refusal (analytics-lens-macros).
Proof exact final: server 145/145 (13 suites incl depth+keep;
depth/keep rerun with workspace TMPDIR after /tmp SQLITE_FULL),
frontend 55/55 (18 suites), walk 26/26 TEST analytics11584984
desktop 1440 + fresh-390 every room overflow 0, zero page errors,
export content-checked. Screenshots private outside repo.
Full tsc CI-owed. Record only; no push/PR/merge/deploy/shared.
Not ready until independent audit, split PR, merge, deploy,
independent live second walk.

AUDIT-22 cure (amended): bench overflow refuses; invalid filters/
ranges/since/limit refuse across breakdown/path/cohort/dashboard/
stream; export strips raw property top-values; CSV honours
when/timestamp (else import-time disclosed), leading-zero/hex stay
text, normalized dedupe, 20-column cap; zero-base rates null;
strict funnel/cohort steps, cohort counts-only; describe n=1
SD/SE null; seed 1..4294967295; trend confidence needs fit +
regular spacing. Pins analytics-audit22-cure (6, fail-before on
265825ade); contract: unreadable trend date refuses. Proof:
server 143/143 (all analytics suites + depth), frontend 55/55
(18 suites), fresh walk 26/26 desktop + fresh-390 overflow 0,
export content-checked no topValues/distinctId. Full tsc CI-owed.
Record only; re-audit next, not ready.

AUDIT-22-PASS2 cure (amended): safe-integer count cap +
inconsistent-funnel label; strict calendar dates (no rollover),
exact-instant timezone bounds; export group labels Group 1/2;
histogram reconciles to n; undefined r/r²/eta²/F/t/p null;
tiny/huge describe significant figures; CSV special headers
case-insensitive. Pins analytics-audit22-pass2-cure (5,
fail-before on 8ab4235d9); contract: finite huge describe exact.

AUDIT-22-PASS3 cure (amended): export deep-anonymizes group
labels incl. nested history diffs/post-run labels, claim scoped
to user-chosen table/property names verbatim; infinite t/F
prints "Infinity"/∞ with true reason vs undefined 0/0 null;
bench tiny significant figures; describe true at big-base/
subnormal scale (exact on collapse, degenerate bins collapsed +
disclosed); cohort increase labelled + name strict; blank-id
CSV disclosed; underflow text stays text. Pins
analytics-audit22-pass3-cure (5, fail-before on ef4b170be);
contract: perfect-fit t "Infinity". Record only; re-audit next,
not ready.
