# Handoff — Public Safety · The Dispatch Board (`redesign/public-safety`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Public Safety
- GitHub branch: `redesign/public-safety` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `27d5d2271867d4c755a6217b5099faa6c41ae849`
- Base main: `8ad5588d22bdfac2f1eecb3b4f28bd99c5479576`
- Approved look: `~/workspace/lens-redesign/public-safety/APPROVED-LOOK.md`
- Concept picture: `concept-dispatchboard.webp` in `~/workspace/lens-redesign/public-safety/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/public-safety-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/emergency-services/page.tsx` (M)
- `concord-frontend/components/emergency-services/DispatchBoard.tsx` (A)
- `concord-frontend/tests/emergency-dispatchboard.test.tsx` (A)
- `concord-frontend/tests/emergency-services-lens-states.test.tsx` (M)
- `docs/lens-dossiers/emergency-services.md` (A)
- `server/domains/emergencyservices.js` (M)
- `server/tests/emergency-dispatchboard-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/public-safety-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Public Safety — The Dispatch Board (Tier 3) DONE local
- Branch `local/public-safety-held-20261224`, head `27d5d2271867d4c755a6217b5099faa6c41ae849`, base/main `8ad5588d22bdfac2f1eecb3b4f28bd99c5479576` (ls-remote verified before build and before commit; main unmoved). Local only, no push/PR. Count basis: **29 of 50 done incl Restaurant; 21 remaining**, next Defense.
- 7 files: `server/domains/emergencyservices.js` (+dispatch-board/export/import/calendar-incident/quakes-list over the 40-macro substrate; null-coords 0,0 pin bug fixed in emHasGeo), `server/tests/emergency-dispatchboard-honesty.test.js` (8 pins), `components/emergency-services/DispatchBoard.tsx`, emergency-services page thin shell (old CAD console/EMS overview/workspace/agency mutual-aid/quake panels unmounted, records preserved), `tests/emergency-dispatchboard.test.tsx` (4), `tests/emergency-services-lens-states.test.tsx` rewritten page contract, dossier created (none existed). No shared menu/top/Home/manifest/hooks; no new font.
- Approved Dispatch Board Ramaj 2026-12-22 18:04 ET. Rooms Board · Incidents · Units · Triage · Timeline · Readiness · Quakes once + board-scope selector (personal/agency); calm light CAD board, left triage queue aggregate/search/+N more, centre schematic recorded-position map with legend + verbatim caption "A unit moves only when its status is confirmed — nothing moves on a guess", right EMS/Fire/Patrol/Support units + readiness words/rule, sole dispatch-blue Dispatch nearest unit with confirm panel, 911 banner every room, no masthead/alarm wall/green dots/"all systems normal".
- Depth/honesty: counts reconcile stated basis (open = High+Medium+Low; status/kind each sum to roster; positioned/unpositioned printed); queue score formula + board-rule breach named board rule not SLA; nearest kind-fit before distance, straight-line km+mi, ETA estimate 50 km/h basis, wanted unpositioned named, no-position incident nearest not computed; recommendation dashed/labelled, marker moves only on position record, status only via server lifecycle legal-next set, dispatch/mutual-aid/status are Concord records — no page/radio/911 message claimed; manual dispatch distance unknown when unpositioned; timeline real confirmed events only per incident (no fabricated Received/Triaged stages); readiness available÷roster thresholds printed, kind gaps demand-based, no-roster cannot derive; triage calculator training-only all inputs explicit (silent defaults refused), response band category not promise; agencies membership/role gates server-enforced, private join-by-id refused, browse/members/roles/visibility/consent/leave/delete wired, member names not in roster record (shortened ids); mutual aid consent + real incident + real available unit, commit actually dispatches, recall does not auto-stand-down and says so; unit edit/clear-position parity; deletes arm/confirm with active-unit/committed-unit refusals plain; quakes USGS sourced fetch/feed times or plain unavailable, quiet feed not all-clear, ingest DTU records source named, errors sanitised; export scoped provenance not official report, import dedupe never overwrites.
- Proof exact-final populated TEST walk **25/25** `dispatch78644606`, errors=[] (after map label/bounds second polish + unit-edit/agency-admin parity additions, exact-final rerun): empty honest → roster 2 positioned/1 unpositioned → incidents P1 positioned/P3/P5 unpositioned → queue order/bands/map counts → nearest recommendation not dispatched → confirm dispatch record-only → en route/on scene/clear resolves → timeline real events → unpositioned nearest refused + manual dispatch distance unknown → delete refusals → stand-down reopens → unit edit station + clear position unpins → Calendar follow-up verified events-list 1 event provenance+911 boundary after two sends deduped → triage formula + training calculator → readiness rule/kind counts → export verified (3 incidents/3 units) → import deduped → agencies A/B created open listing → browse/members/chief guard → throwaway agency C deleted arm-confirm → agency scope isolation + consent → mutual-aid share → commit real unit dispatched → recall not auto-stand-down → operator stand-down → USGS quakes sourced 20 of 44 + ingest 5 new → fresh-load 390 every room overflow 0, mobile screenshot inspected → zero page errors. Earlier walk assertion wording corrected to server status words (Unit dispatched/en route); transitions had succeeded.
- Tests: server **107/107** 9 emergency suites (8 new pins); frontend **17/17** 6 suites (4 new + lens-states rewritten + cad-roster/distance-note/kindfit/slice-b7); ESLint 0 errors/3 warnings (set-state-in-effect load/nearest/timeline pattern); full typecheck not claimed.
- Held/unsurfaced: manifest/Home/concept binary; no street tiles/road routing/live GPS-AVL/SMS-radio paging/911-console integration (schematic recorded positions named on board); dispatchOptimize/incidentLog/resourceReadiness artifact benches unsurfaced named (record-derived queue/readiness supersede; defaults named in dossier); map-state/EMS-dashboard aggregates board-covered; old panels unmounted records preserved. Calendar counted; Atlas/Calendar link-only beyond transfer, Messages named not wired. Evidence `~/workspace/public-safety-build/` screenshots 00 side-by-side + 01–09 + concept + export-download.json, CONCEPT-CRITIQUE.md, walk.mjs, walk-final.log, server/frontend-tests.log. Not ready until push/merge/deploy + independent live second walk.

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

Title: `Public Safety: The Dispatch Board (held redesign, money off)`

Body outline:
- One app: Public Safety redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
