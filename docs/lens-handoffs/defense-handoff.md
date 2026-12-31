# Handoff — Defense · Military Operations & Readiness (`redesign/defense`)

For the maintainer to open the PR from this branch. One app per PR.
**Not ready** until merge/deploy and an independent live
second walk passes (desktop + fresh-load 390px). Record only.

- Lens: Defense
- GitHub branch: `redesign/defense` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `52e4f093e3e9b5d2593f9d734251a113027f693e`
- Base main: `93106d67f495ba7c55d38e920f02b40a1b821401`
- Approved look: the build evidence folder
- Concept picture: `concept-military-v2.webp`, `concept-operationstable.webp` in the build evidence folder and the approved-looks package. Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): the build evidence folder — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/defense/page.tsx` (M)
- `concord-frontend/components/defense/BattalionBoard.tsx` (A)
- `concord-frontend/tests/defense-battalionboard.test.tsx` (A)
- `concord-frontend/tests/defense-lens-states.test.tsx` (M)
- `docs/lens-dossiers/defense.md` (A)
- `server/domains/defense.js` (M)
- `server/tests/defense-domain-parity.test.js` (M)
- `server/tests/defense-readinessboard-honesty.test.js` (A)
- `server/tests/hr-defense-domain-parity.test.js` (M)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/defense-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Defense — Military Operations & Readiness (Tier 3) DONE local
- Branch `local/defense-held-20261224`, head `52e4f093e3e9b5d2593f9d734251a113027f693e`, base/main `93106d67f495ba7c55d38e920f02b40a1b821401` (PR #3382 merged during build; Defense commit `bb9aa4c44` on `8ad5588d2` cherry-picked onto latest main, no Defense files in the move, full relevant tests + exact-final walk rerun on new base). Local only, no push/PR/merge/deploy.
- 9 files: `server/domains/defense.js`, `server/tests/defense-readinessboard-honesty.test.js` (9 pins), updated `server/tests/defense-domain-parity.test.js` + `server/tests/hr-defense-domain-parity.test.js`, `concord-frontend/components/defense/BattalionBoard.tsx`, defense page thin shell, `concord-frontend/tests/defense-battalionboard.test.tsx`, `concord-frontend/tests/defense-lens-states.test.tsx` rewritten, `docs/lens-dossiers/defense.md` (8 sections). No shared menu/top/Home/manifest/hooks; no new font; record only.
- Approved: Military operations & readiness v2, 2026-12-22 18:11 ET (v1 sand table rejected 18:06 ET, "Needs to make more sense defense think military"). Rooms Dashboard · Units · Personnel · Equipment · Training · Orders · Logistics · Intelligence · Contracts once. Olive drab/charcoal staff board, sand text, kind guidon chips HQ/CO/PLT/DET from records, status in words, sole signal-amber Confirm update, verbatim caption "A unit's status changes only when an update is confirmed — nothing changes on a guess." Boundary above every room: planning aid, not official command system, do not enter classified information, saving/acknowledging/confirming transmits nothing.
- Depth/honesty: one `readiness-board` aggregate over units/personnel/equipment/training/orders/watchlist/supply/comms/mission tasks/markers. Pillars Personnel available/all, Equipment operational-deployed/in-service, Training complete/non-cancelled, Logistics delivered/(delivered+open); overall unweighted mean of rated pillars only, missing pillars excluded+named, empty board rates nothing. Unit fill only where authorized stated; role/MOS + rank aggregates from records; equipment readiness blank = not recorded never 100, explicit blank clears readiness/coordinates, omitted fields retain; derived COP affiliation unknown, schematic recorded coordinates only, unmapped named; order/comms/supply/task/watchlist/marker edit parity preserving ack/status/history; deletes arm/confirm. USAspending DoD contracts only on search, source/fetch/window/registry total where returned/page-sum basis (returned page only, sorted amount descending, never program total or unit-support claim), plain unavailable failure. No classified markings, targeting, enemy imagery, official insignia, green dots, deadline/days-of-supply/supply-class/tasks-to-standard/qualification inventions; absent fields named absent.
- Ecosystem: Calendar counted — dated scheduled training sends populated event via existing `calendar.events-create`, verified in Calendar `events-list` count 1 with provenance + planning-aid boundary after two sends deduped; dateless training refused; clock placement is Calendar convention, no recorded start time claimed. Atlas + Calendar beyond transfer link-only labelled; Messages comms named not wired, comms log transmits nothing. Export download content-verified (3 units/4 personnel/2 assets/2 training/1 order/1 threat/2 supply/1 comms/2 tasks/1 marker) with provenance; import deduped, never overwrites, wrong kind refused.
- Proof exact-final on cherry-picked head/base: populated TEST walk **21/21**, user `battalion57515992`, errors=[] — empty honest/no invented battalion → HQ+Alpha authorized 4+Bravo authorized blank → personnel availability/role/rank/unassigned/delete arm-keep → equipment recorded vs missing readiness/unmapped → explicit blank clear + restore → training complete/scheduled → Calendar verified+deduped → order ack/edit preserving ack → comms ack/edit preserving ack/unclassified operator label → mission-task dependency waiting/edit/complete → supply delivered/open confirmed advances/edit/history → watchlist source/date/escalate/edit + marker plot/edit + schematic unmapped → dashboard pillars 75/50/50/50 overall 56 Stretched/fill 75/chain HQ-first/orders/equipment/logistics/comms/watchlist reconcile → Confirm update train→deploy sole amber → USAspending sourced live → export verified → import deduped → fresh-load true-390 new context all 9 rooms overflow 0, mobile screenshot inspected → zero page errors. Two earlier harness attempts on same code preserved (`walk-attempt-rate-limited.log`: register redirect detection resubmitted same username, 409s burned shared-IP auth bucket, mobile login 429; `walk-attempt-mobile-nav.log`: desktop 20/20 then mobile evaluate navigation race); harness fixed to session-cookie ground truth + navigation-safe mobile check, backend restarted same commit/data to clear rate bucket, final walk above is the proof. Tests on new base: server **102/102** across 8 defense/HR-defense suites (26 runner suites), frontend **25/25** across 10 suites, ESLint 0 errors/2 warnings; full typecheck not claimed.
- Critique/polish: side-by-side + the build evidence folder; headquarters-first chain, guidon chips/fill bars, role/fleet bars, ack chips, training date blocks, phase chevrons, enabled sole-amber Confirm with same-phase no-change notice, COP label stagger, amber removed from border/focus/banner/pin/unavailable note. Concept nits not reproduced: 2ND BATTALION masthead, invented unit/dates/JRTC/order numbers/contracts/MGRS/version/audit timestamp, wrong guidons/rank disagreement, aviation MOS, garbled calendar, amber/green decoration. Remaining gaps named: less dense than render, no platoon sub-cards/rank-group authorized table/14-day strip because substrate does not record those bases; right rail/personnel strength scroll below fold rather than scrunch.
- Held/unsurfaced: manifest/Home/concept binary; artifact calculators `threatAssessment`/`readinessScore`/`incidentResponse`/`resourceAllocation` unsurfaced named (strict explicit-input calculators superseded by record-derived pillars); individual reads `asset-rollup`/`threat-board`/`personnel-roster`/`supply-board`/`comms-log`/`cop-map`/`mission-plan`/`activity-feed` superseded by `readiness-board` same records; old Defense panels unmounted, records preserved. Evidence the build evidence folder screenshots 00 side-by-side + 01–06 + concept + export-download.json, CONCEPT-CRITIQUE.md, walk.mjs, walk-final.log, attempt logs, server/frontend/eslint logs. Not ready until push choice after Home/stack clears, merge/deploy, independent live second walk desktop + fresh 390.
- Count basis 50 builds incl Restaurant: **30 of 50 done, 20 remaining**. Next: **Eco**. Quality checkpoint 6 due after Eco, before Sim (Agriculture/Aviation/Public Safety/Defense/Eco).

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
rebase. Held for maintainer/Home pass: manifest label/tier/icon, fonts,
shared hooks, old-panel deletions named in the build record, and
the known-gaps/unbuilt list there — carry that list into the PR body.

## Draft PR

Title: `Defense: Military Operations & Readiness (held redesign, record only)`

Body outline:
- One app: Defense redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and record-only state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).

## Lens 30 refinement (held for independent audit)

Queue stays 29/50 until independent re-audit; no self-grade; local
only, no push/PR/merge/deploy, record only. Inventory 46 actions,
34 wired/surfaced, 12 unsurfaced named in dossier section 9.
Hardening, named contract changes, residue: dossier section 9.
Exact-final proof: probes 52/52, 23/23 and audit material 58/58,
hardening pins 9/9 (fail-before 9/9), server 111/111 (27 suites)
plus depth 19/19 (fail-before 14/19 pre-cure), frontend 32/32
(14 files) plus extra component suites 15/15, ESLint 0 errors /
2 warnings, live TEST walk 21/21 errors=[], fresh-load 390
overflow 0 every room, Calendar verified/deduped, export verified,
import deduped, contracts sourced live.
Not ready until independent re-audit, split PR, merge, deploy,
independent live second walk desktop + fresh 390.
