# Handoff — DIY · The Workbench Drawer (`redesign/diy`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: DIY
- GitHub branch: `redesign/diy` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `71a913e84f8b96d0c589aac3c15343b84e8fe664`
- Base main: `ff15714e64067496de3c6c3908dc20e2881a6469`
- Approved look: `~/workspace/lens-redesign/diy/APPROVED-LOOK.md`
- Concept picture: `concept-workbenchdrawer.webp` in `~/workspace/lens-redesign/diy/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/diy-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/components/diy/DiyWorkbench.tsx` (M)
- `concord-frontend/tests/diy-drawer.test.tsx` (A)
- `docs/lens-dossiers/diy.md` (M)
- `server/domains/diy.js` (M)
- `server/tests/diy-drawer-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/diy-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## DIY — The Workbench Drawer (Tier 1) DONE local
- Branch `local/diy-held-20261224`, head `71a913e84f8b96d0c589aac3c15343b84e8fe664`, base/main `ff15714e64067496de3c6c3908dc20e2881a6469`. Main moved during build (Home/adaptive-workspace #3377 merged, 3f9ca16c1c → ff15714e6); DIY commit cherry-picked clean onto new main (no DIY/Household files in the move), tests + exact-final walk rerun on new base. Local only, no push/PR.
- 5 files: `server/domains/diy.js` (drawer-board/settings/step-meta/measurement/export/import/trades/calendar beside existing project/step/BOM/cutlist/tool-gate/publish/fork + compute macros), `server/tests/diy-drawer-honesty.test.js`, `components/diy/DiyWorkbench.tsx` (drawer replaces Workshop-room component Household mounts; Household files untouched, `/lenses/diy` redirect unchanged), `tests/diy-drawer.test.tsx`, dossier rewritten 8 sections. No shared menu/top/Home/manifest/hooks; no new font.
- Approved: Workbench Drawer Ramaj 2026-12-22 12:33 ET. Rooms Projects · Steps · Materials · Safety · Done once; beech trays, cream/sage, workshop-orange sole primary; progress confirmed ticks only (walk 1/3=33%); step runner you-are-here/tools/safety-on-step/timer/Done-next; materials have/need + source tags + entered-price totals in operator currency; cut list operator stock + kerf stated; estimate waste/contingency basis; tool gate blocked-then-clear vs stated toolbox; safety rule checklist no score/no clear verdict; measurements user-stated with unit.
- Proof: exact-final populated TEST walk 20/20 on new main (`drawer00680489`, Trades JOB confirmed+deduped, Calendar confirmed+deduped, export content-verified, import deduped) after second polish + notice-envelope and Calendar-dispatch fixes the walk caught; fresh-load true-390 every DIY room overflow 0; server 26/26 (6 new pins + domain parity); frontend 13/13 (3 new + return-legs + build-time); ESLint touched 0 errors/35 warnings; zero page errors; full typecheck not claimed.
- Held/unbuilt: manifest/Home pass (Home now merged — recheck at push time), concept binary for PR, old library notebook DTU records + workshop/showcase panels unmounted preserved, photo uploads (URL only), retailer buy links + rental/buy estimates (money off), safety score/clear verdict refused by design, facets chips. ConKay/Marketplace/Photos link-only; Trades + Calendar counted.
- Evidence: `~/workspace/diy-build/screenshots/00-concept-vs-build.png` + 01–07, `CONCEPT-CRITIQUE.md`, `walk.mjs`, `walk-final.log`, `export-download.json`.
- Count basis 50 incl. Restaurant: done 8, remaining 42 of 50 (Tier 1: 9, Tier 3: 33), next Creator. Quality checkpoint 2 due after Creator/Voice/Fashion (5 since checkpoint 1: Whiteboard/Forecast/DIY/Creator/Voice — recount at Fashion). Not ready: later push choice, Ramaj merge/deploy, independent live second walk desktop + fresh 390.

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

Title: `DIY: The Workbench Drawer (held redesign, money off)`

Body outline:
- One app: DIY redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
