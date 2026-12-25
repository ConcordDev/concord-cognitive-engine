# Handoff — Expedition · The Field Journal (`redesign/expedition`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Expedition
- GitHub branch: `redesign/expedition` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `cf12474c653ffcdcb7f4648b05d2346e411bdbe0`
- Base main: `8b5226fda446e90a476074b10e2d14b4ab735aab`
- Approved look: `~/workspace/lens-redesign/expedition-journal/APPROVED-LOOK.md`
- Concept picture: `concept-fieldjournal.webp` in `~/workspace/lens-redesign/expedition-journal/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/expedition-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/expedition-journal/page.tsx` (M)
- `concord-frontend/components/expedition-journal/FieldJournalBoard.tsx` (A)
- `concord-frontend/tests/expedition-field-journal-board.test.tsx` (A)
- `concord-frontend/tests/expedition-journal-lens-states.test.tsx` (M)
- `docs/lens-dossiers/expedition-journal.md` (M)
- `server/domains/expedition-journal.js` (M)
- `server/tests/expedition-field-journal-honesty.test.js` (A)
- `server/tests/expedition-journal-domain-macros.test.js` (M)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/expedition-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Expedition — The Field Journal (2026-12-24)
- Branch `local/expedition-held-20261224`, head `cf12474c653ffcdcb7f4648b05d2346e411bdbe0`, base/main `8b5226fda446e90a476074b10e2d14b4ab735aab` (ls-remote rechecked before commit, unmoved). Local only, no push/PR/merge/deploy; branch-handoff pass deferred until queue done per Ramaj 2026-12-24 14:01 ET.
- Approved The Field Journal Ramaj 2026-12-22 12:56 ET. Rooms Route · Days · Finds · Party · Map. 8 files: expedition-journal page thin shell (room hotkeys 1–5 supersede ]/S, DepthBadge/CrossLensRecents preserved), `FieldJournalBoard.tsx` 867 lines (StageCards preserved Days, ExpeditionSummary Party, BaseCampAlmanac Map), board test (3), lens-states test rewritten to Field Journal contract (4: rooms once/empty/preserved/error/loading), domain additions, honesty test (10 pins, pins-first 0/10), existing macro test XP assertion updated, dossier rewritten 8 sections. No shared menu/top/Home/manifest; no new font; money off, Marketplace selling not open.
- Substrate: six canon worlds, 23 authored stages objectives+XP, per-user progress/entries/photos/rewards/summary preserved. Additions field-board aggregate (basis/percentBasis/nextStage/counts reconcile/partyByRole), find-add/list/delete, party-add/list/delete (roles, dedupe name+role, search count/total), journal-export/import (photo images excluded metadata only, dedupe, progress restored without XP, wrong kind refused), entry-to-docs dedupe; basis on mark-stage/rewards/summary, entry stamp note, photo stage validation. Honesty fix: XP once per stage ever — unmark/re-mark previously farmed XP (existing test documented it), now pinned no-farm; badges historical, expeditionComplete current; level formula stated. Unsurfaced named: no geography/coordinates/weather substrate, no party presence/invite/chat, DTU ownership not verified, Atlas/Darkroom/Marketplace/Messages link-only.
- Honesty: stages objectives not days, percent = completed stages / total authored stages printed (walked 1 of 23 = 4% = 1 + 22), schematic route over illustrative contours not surveyed map, Stage XP profile not elevation, stamp only after server save with save date, finds DTU recorded not verified + selling not open, party aggregate by role sums to total with presence not tracked/no online counts, export provenance photo images excluded. Concept inventions not reproduced: Mara avatar, duplicated invented place names, weather chips, 53.6 km/1,240 m, Day 7 of 14 at 48%, duplicate Day 3, elevation-distance profile, garbled word count, 48 party/online counts, finds for sale.
- Ecosystem: Docs stamped-entry counted transfer — entry text/mood/stamp/basis caveats via existing dispatch, verified receiving page blocks, deduped by title. Atlas/Earth, Darkroom/Photography, Marketplace (selling not open), Messages link-only labelled not counted; export download content-verified (1 entry/1 find/2 party/1 progress/photo metadata imageExcluded, no base64), import deduped.
- Proof exact-final populated TEST walk **11/11** `field28574965`, errors=[] — empty rooms once schematic honesty → stamp entry draft cleared stamp box → stamp stage 25 XP once counts/next objective → Days entries + stage cards + Docs send/dedupe/receiving verified → photo via stage substrate + find recorded selling-not-open → party scout+carrier aggregate sum 2/2 no online, summary preserved → search 1 of 2 → Map worlds/almanac preserved/export verified/import deduped → Cyber switch next objective counts unchanged → fresh-load true-390 all 5 rooms overflow 0, desktop+mobile inspected. Screenshot polish before exact-final: sparse schematic → contour peaks/forest/river/stage titles; rewalked.
- Tests: server **65/65**, 17 suites (field-journal honesty 10 + domain macros/parity/envelope/seam); frontend **11/11**, 3 files (board 3 + lens-states 4 + remainder 4); ESLint 0 errors/1 warning (load effect); full typecheck not claimed.
- Held/unsurfaced: manifest/Home (already SIM_GRADE_A Simulated caption preserved)/concept binary; schematic illustrative only; preserved panels dark re-skin held; almanac live-answered lookup second walk owed (presence/framing walked); party/find/DTU limits above. Evidence `~/workspace/expedition-build/` screenshots 00 side-by-side + 01–09 + concept + export.json, CONCEPT-CRITIQUE.md, walk.mjs/log, pins/server/frontend/eslint logs. Not ready until push choice after Home/stack clears, Ramaj merge/deploy, independent live second walk desktop + fresh 390.
- Count basis 50 builds incl Restaurant: **46 of 50 done, 4 remaining**. Next: **Ledger**, after quality checkpoint 9.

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

Title: `Expedition: The Field Journal (held redesign, money off)`

Body outline:
- One app: Expedition redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
