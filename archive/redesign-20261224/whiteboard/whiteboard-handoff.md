# Handoff — Whiteboard · The Glass Wall (`redesign/whiteboard`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Whiteboard
- GitHub branch: `redesign/whiteboard` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `3bf5797ad36a2452167befdd29b3152b03b37628`
- Base main: `3f9ca16c1cf962a4d595775849ec293654db462a`
- Approved look: `~/workspace/lens-redesign/whiteboard/APPROVED-LOOK.md`
- Concept picture: `concept-glasswall-v2.webp`, `concept-glasswall.webp` in `~/workspace/lens-redesign/whiteboard/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/whiteboard-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/whiteboard/page.tsx` (M)
- `concord-frontend/components/whiteboard/GlassWall.tsx` (A)
- `concord-frontend/tests/whiteboard-glasswall.test.tsx` (A)
- `docs/lens-dossiers/whiteboard.md` (M)
- `server/domains/whiteboard.js` (M)
- `server/tests/whiteboard-glasswall-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/whiteboard-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Whiteboard — The Glass Wall (Tier 1) DONE local
- Branch local/whiteboard-held-20261224 head 3bf5797ad36a base main 3f9ca16c1c (ls-remote verified before commit, unmoved)
- Files (6): server/domains/whiteboard.js (+glass-* macros on existing boards/sharedBoards/ACL grants/presence/templates substrate; per-board versions/comments/votes/timer/receipts), server/tests/whiteboard-glasswall-honesty.test.js, concord-frontend/app/lenses/whiteboard/page.tsx (thin shell; old studio/workbench/collab panels unmounted do-not-rewire), components/whiteboard/GlassWall.tsx, tests/whiteboard-glasswall.test.tsx, docs/lens-dossiers/whiteboard.md. No shared menu/top/Home/manifest/hooks; no new font.
- Walk 23/23 exact-final after second polish, populated TEST account: honest empty glass rooms once dots/no-autosave → board Onboarding ideas → 3 sketch stickies + clean shape, unsaved labelled → explicit Save 4 elements/3 stickies counts reconcile → version v1 → comment pin open → resolve counts → vote Buddy then move to Guided (one vote, winner unique, bars sum to 1) → timer server-end derived → stop → shared-word cluster labelled not AI, summary draft quotes winner → Calendar confirmed+deduped → Make cards Projects ONBO-1 + dedupe → card verified in Projects receiving UI (first-run picker handled) → share copy 2 can open real grant, nobody notified → presence 1 here real ping → template retro scaffold frames → search guided matched element → import 1/1 deduped/1 rejected → export content-verified (provenance, 4 elements, tally 1 winner Guided, no voter/participant ids), fresh-load true-390 new context all 5 rooms overflow 0, zero page errors. Evidence ~/workspace/whiteboard-build/screenshots/ 00 side-by-side, 01–07 + 03b Projects receiving + concept; CONCEPT-CRITIQUE.md; walk.mjs; walk-final.log + walk-final-run.log; export-download.json.
- Tests: server 135/135 all 16 whiteboard suites (9 new glass honesty + 126 existing acl/blueprint/brain/parity/error/honest-save/keep/publish/room/soft-delete/counts/store/scope/voting); frontend 37/37 (2 new glasswall + 35 existing stale-autopick/keep-menu/music-removal/selection/sharing/studio-owner/w120-load); eslint touched 0 errors/37 any-warnings. Full typecheck not claimed.
- Honesty: dots only on recorded votes, one per person re-vote moves dot, shapes not vote options, tie/no-vote no winner and Make cards refuses; winner circled from single tally source; explicit save only, blank/unknown/out-of-range elements refuse whole save; templates scaffold labels only; versions saved-canvas only with Before-restore; comments pin real elements notify nobody; grouping deterministic shared words labelled not AI, summary draft joins only as reviewed unsaved edit; timer derived from server endsAt; share adds participants immediately real edit grant not a link, private original stays owner's, view grants refused at writes, board id is not membership; presence aggregate real 30s pings no invented cursors; soft delete exact title, duplicate elements only; export excludes voter/participant ids; import dedupe/rejections, no votes/comments/versions invented; legacy elements normalize on read; cross-user isolation pinned.
- Held: manifest label/tier/icon Home pass; concept picture binary for PR (concept-glasswall-v2.webp); Docs write-up link-only labelled (Projects + Calendar counted transfers).
- Unsurfaced/unbuilt named: freehand pen drawing, image uploads, realtime co-editing cursors beyond presence pings, AI generate/summarize/cluster macros, vision/shape-detect/layout analysis, publish-as-blueprint, reactions, presentation build, connector/embed/frame macro panels, ops/CRDT sync, raster export planning, old studio/workbench/collab/moodboard panels, signed-out board viewing.
- Remaining after Whiteboard: 44 of 50 (Tier 1: 11, Tier 3: 33). Next: Forecast.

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

Title: `Whiteboard: The Glass Wall (held redesign, money off)`

Body outline:
- One app: Whiteboard redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
