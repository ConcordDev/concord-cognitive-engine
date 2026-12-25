# Handoff — Experience · Journey Storyboard (`redesign/experience`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Experience
- GitHub branch: `redesign/experience` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `1db546fd937ebf1503c81c1964747686d8b546a4`
- Base main: `d6f8dc82fb52a978a675f23c28a0e4f521a25281`
- Approved look: `~/workspace/lens-redesign/experience/APPROVED-LOOK.md`
- Concept picture: `concept-storyboard.webp` in `~/workspace/lens-redesign/experience/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/experience-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/experience/page.tsx` (M)
- `concord-frontend/components/experience/StoryboardBoard.tsx` (A)
- `concord-frontend/tests/experience-storyboard.test.tsx` (A)
- `docs/lens-dossiers/experience.md` (A)
- `server/domains/experience.js` (M)
- `server/tests/depth/experience-behavior.test.js` (M)
- `server/tests/experience-domain-parity.test.js` (M)
- `server/tests/experience-storyboard-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/experience-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Experience — Journey Storyboard (Tier 3) DONE local
- Branch `local/experience-held-20261224`, head `1db546fd937ebf1503c81c1964747686d8b546a4`, base/main `d6f8dc82fb52a978a675f23c28a0e4f521a25281` (main moved during build: PR #3385 threads/docs archive, no Experience files in the move; commit `7ff3d434e` on `640e4779a` cherry-picked clean onto latest main, full relevant tests + exact-final walk rerun on new base). Local only, no push/PR/merge/deploy.
- 8 files: `server/domains/experience.js` (+journey-save/session/delete, persona-save/delete, storyboard-board aggregate, storyboard-export/import; consent gates on sessions/runs/invites; missing-as-null honesty across journeyMap/heuristicEval/listTests/heatmap/cardSort/surveyResults/screenPanel/prototypeAnalytics; personaBuilder invented defaults removed; composite score instrument basis + grade follows displayed score), `server/tests/experience-storyboard-honesty.test.js` (10 pins), updated depth/parity expectations (heuristic evaluated-only average, benchmark wording, invite consent), `components/experience/StoryboardBoard.tsx`, experience page thin shell (career portfolio/design-system atlas/old research suite unmounted, records preserved), `tests/experience-storyboard.test.tsx` (3), dossier created. No shared menu/top/Home/manifest/hooks; no new font; money off.
- Approved Journey Storyboard Ramaj 2026-12-22 18:14 ET. Rooms Journey · Tests · Heatmaps · Card sort · Surveys · Personas once; warm paper, ink sketch frames, sole coral primary, teal emotion curve, signature "The emotion line is drawn only from recorded sessions — a draft journey shows no line." Concept inventions not reproduced: top-bar label/avatar/bell/last-edited/duplicate search, +19-more count contradiction, panel-vs-curve satisfaction disagreement and unexplained n drop, NPS 38 arithmetic, garbled axis, selected-vs-next-step disagreement, coral data line, invented persona, blanket consent/90-day deletion claims, SUS label on a composite score.
- Depth/honesty: one counting rule studies=Tests+Heatmaps+Card sorts+Surveys, participants=Available+Invited+Invite-not-sent; every percentage with n, empty evidence null never 0/default; draft journey frames only, stage mean/rated/stalled/not-reached from consent-recorded sessions only, panel and curve same mean, next step most stalls else lowest recorded mean and selection agrees or says why not; pseudonyms in logs, names/emails only in owner panel; test completion/task success/median/range from recorded runs; clips only from owned runs, share tokens never exported/regenerated on import; composite formula + not-SUS basis, heuristic evaluated-only; heatmap target hits/grid, prototype frames/misclick null-before-evidence; card-sort agreement mean top-share over voted cards; NPS from stored responses with P/Pa/D/n, CSAT in-range scored-vs-answered; personas built profiles with source basis/completeness/missing named; panel screener qualify rate, invites arm/confirm and count only on actual Gmail send with email+consent, no-send reasons recorded; export provenance warns participant contact details are personal data, import dedupe/never overwrite/linked-record skips named/wrong-kind refused; owner isolation pinned.
- Ecosystem: App Maker/Docs/Messages/Files link-only labelled, not counted; export/import JSON verified file path.
- Proof exact-final on cherry-picked head/base: populated TEST walk **22/22** `story50948479`, errors=[] — empty honest rooms once → draft frames only/no line → session without consent refused → two recorded sessions means 4.5/3.5/3.5/2.5/5 with n, Succeed not-reached 1, next step Get stuck 2 of 2, sole coral → test two runs 1 of 2 complete, task 3 of 4 (75%), median 1m42s → clip share link + reel → composite 80/A not-SUS basis → heuristic avg 3 over 2 of 10, 2 critical → heatmap 1 of 2 in target (50%) + grid → prototype misclick 100% → card sort agreement 75% n=2 → survey NPS 25 (P2/Pa1/D1/n4) from stored responses → persona 83% missing ageRange → panel consent 1 of 2, screener 1 of 2 (50%), invite confirm sends nothing (consent-not-recorded + no-email reasons) → export verified (1 journey/2 sessions, 1 persona, 1 test/2 runs, 1 heatmap, 1 sort, 1 survey/4 responses, 2 panel, 1 clip, no shareToken) → import deduped → dashboard aggregates 4 studies/2 participants/evidence rail/next step → fresh-load true-390 new context every room overflow 0, mobile screenshot inspected → zero page errors. Earlier walk failures were notice-before-reload synchronization (run/sort/participant entries) plus composite grade rounding; product fixes: evidence-keyed recorders, notice after board reload, grade from displayed score; exact-final rerun above.
- Tests on new base: server **69/69**, 20 suites (storyboard honesty, domain parity, full-build, SUS required/scale, depth behavior); frontend **3/3** new board suite; ESLint touched 0 errors/1 warning (set-state-in-effect load pattern); full typecheck not claimed.
- Held/unsurfaced: manifest/Home/concept binary; stage panels wrap two-across at 1440 (not five-across render), schematic sketch frames, emotion curve below fold on short viewports; sessions/runs/clips operator-logged records/time ranges, no captured video/playback; prototype embed registered/recorded by frame, not loaded in-board; survey branching surveyNext unsurfaced named, tree testing no macro not claimed; invite live-send not walked (no-send paths proved, send only via operator Gmail after confirm); career portfolio/design-system atlas unmounted preserved. Evidence `~/workspace/experience-build/` screenshots 00 side-by-side + 01–10 + concept + export-download.json, CONCEPT-CRITIQUE.md, walk.mjs, walk-final.log, pins-first/server/frontend/eslint logs. Not ready until push choice after Home/stack clears, Ramaj merge/deploy, independent live second walk desktop + fresh 390.
- Count basis 50 builds incl Restaurant: **33 of 50 done, 17 remaining**. Next: **History**. Quality checkpoint 7 due after Observe, before Telecom.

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

Title: `Experience: Journey Storyboard (held redesign, money off)`

Body outline:
- One app: Experience redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
