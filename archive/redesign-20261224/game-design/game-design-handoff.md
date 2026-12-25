# Handoff — Game Design · The Prototype Box (`redesign/game-design`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Game Design
- GitHub branch: `redesign/game-design` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `1bef68aa650c6e996110231a3d447bfa66c90e52`
- Base main: `1cabdedf5aed7d430184972efdde8999b6c49cfc`
- Approved look: `~/workspace/lens-redesign/game-design/APPROVED-LOOK.md`
- Concept picture: `concept-prototypebox.webp` in `~/workspace/lens-redesign/game-design/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/game-design-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/game-design/page.tsx` (M)
- `concord-frontend/components/game-design/PrototypeBox.tsx` (A)
- `concord-frontend/tests/game-design-lens-states.test.tsx` (M)
- `concord-frontend/tests/game-design-prototype-box.test.tsx` (A)
- `docs/lens-dossiers/game-design.md` (A)
- `server/domains/gamedesign.js` (M)
- `server/tests/gamedesign-prototype-box-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/game-design-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Game Design — The Prototype Box (Tier 1) DONE local
- Branch `local/game-design-held-20261224`, head `1bef68aa6`, base/main `1cabdedf5aed7d430184972efdde8999b6c49cfc` (ls-remote verified before commit, unmoved). Local only, no push/PR.
- 7 files: `server/domains/gamedesign.js` (+box-board/export/import/calendar beside existing games/gdd/mechanics/entities/levels/loops/narrative/balance/playtest/runtime/assets/animation/behavior/collab), `server/tests/gamedesign-prototype-box-honesty.test.js`, `components/game-design/PrototypeBox.tsx`, game-design page thin shell (warm-up probe + N focus kept; old workbench panels unmounted do-not-rewire), `tests/game-design-prototype-box.test.tsx`, lens-states contract updated to PrototypeBox, dossier created 8 sections. No shared menu/top/Home/manifest/hooks; no new font.
- Approved: Prototype Box Ramaj 2026-12-22 17:31 ET. Rooms Design · Level · Economy · Story · Playtest · Export once; slate neoprene mat/greybox tiles/lilac sole action. Score track numbered slots: finish/death/quit/timeout distinct markers drop only on recorded playtest runs, dashed slot = not recorded never quit; outcomes sum to runs, deaths tally = sum recorded deaths, completion basis stated; collectibles/hazards/spawn/exit counted from placed tiles, collected only from runs; greybox paint saves per cell server-side; economy balance table + loop net from step deltas labelled prototype numbers, balance report from design values, monetization unsurfaced (selling off); story nodes/links + graph reachability named; counts reconcile shown +N more search; export content-verified, import deduped/invalid refused, playtest runs do not travel (imported copy empty track); Calendar reminder confirmed+deduped.
- Proof: exact-final populated TEST walk 13/13 after sole-lilac polish (`box08989338`: empty honest/track not recorded → create prototype → GDD core loop/mechanic/entity → level Dock 1 paint spawn/2 chests/spike/exit/wall counts reconcile → economy prototype numbers/loop net +1/balance report → story start→ending link graph reachable → Playtest this level record completed/died/quit scoresheet 3 runs deaths tally 3 collected 3 markers + slot4 not recorded → export verified → import empty-track copy → Calendar confirmed+deduped); fresh-load true-390 every room overflow 0 (mobile screenshot shows Level + track; route needed retries under compile load, then rendered); server 90/90 across 4 game-design suites (5 new pins); frontend 23/23 across 5 suites (3 new + states/build/create/003); ESLint touched 0 errors/28 warnings; zero page errors; full typecheck not claimed.
- Critique/polish: selected project/level pills + Create level demoted from lilac so Playtest this level is sole lilac in Level room. Concept nits not reproduced: v0.9.4 masthead, invented projects/avatar, unverified Saved locally, contradicting counts, garbled track numbering, quit/not-recorded conflation, deaths/X mismatch, coins vs collectibles, duplicated rooms.
- Held/unbuilt: manifest/Home pass, concept binary for PR, in-box playable runtime (runtime macros exist, old panel unmounted — playtest records what happened), drag paint/autotile/object/collision editors, collab/assets/animation/behavior surfaces records preserved, monetization model. Calendar + Files counted; Atelier/Liner Notes/Concordia/Local link-only labelled.
- Evidence: `~/workspace/game-design-build/screenshots/00-concept-vs-build.png` + 01–08 + concept, `CONCEPT-CRITIQUE.md`, `walk.mjs`, `walk-final.log`, `export-download.json`.
- Count basis 50 incl. Restaurant: done 16, remaining 34 of 50 (Tier 1: 1, Tier 3: 33), next Agents. Not ready: later push choice after Home/stack, Ramaj merge/deploy, independent live second walk desktop + fresh 390.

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

Title: `Game Design: The Prototype Box (held redesign, money off)`

Body outline:
- One app: Game Design redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
