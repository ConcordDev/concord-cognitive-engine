# Handoff — Language · The Phrasebook (`redesign/language`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Language
- GitHub branch: `redesign/language` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `0de2d7fbca1f04ea7084735371a0d6ae592d93db`
- Base main: `3f9ca16c1cf962a4d595775849ec293654db462a`
- Approved look: `~/workspace/lens-redesign/language/APPROVED-LOOK.md`
- Concept picture: `concept-phrasebook.webp` in `~/workspace/lens-redesign/language/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/language-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/linguistics/page.tsx` (M)
- `concord-frontend/components/linguistics/Phrasebook.tsx` (A)
- `concord-frontend/tests/linguistics-a11y-bundle.test.tsx` (M)
- `concord-frontend/tests/linguistics-lens-states.test.tsx` (M)
- `concord-frontend/tests/linguistics-open-text-target.test.tsx` (M)
- `concord-frontend/tests/linguistics-phrasebook.test.tsx` (A)
- `docs/lens-dossiers/language.md` (M)
- `server/domains/linguistics.js` (M)
- `server/tests/linguistics-phrasebook-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/language-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Language — The Phrasebook (Tier 1) DONE local
- Branch local/language-held-20261224 head 0de2d7fbca1f base main 3f9ca16c1c (ls-remote verified before commit, unmoved)
- Files (9): server/domains/linguistics.js (+phrase-* macros on existing linguistics vocab/decks state; route stays /lenses/linguistics), server/tests/linguistics-phrasebook-honesty.test.js, concord-frontend/app/lenses/linguistics/page.tsx (thin shell; old notebook/analysis/lookup/learning/workbench panels unmounted do-not-rewire), components/linguistics/Phrasebook.tsx, tests/linguistics-phrasebook.test.tsx, tests/linguistics-lens-states.test.tsx (rewritten to Phrasebook four-state contract), tests/linguistics-a11y-bundle.test.tsx (select count 6→7), tests/linguistics-open-text-target.test.tsx (page contract), docs/lens-dossiers/language.md. No shared menu/top/Home/manifest/hooks; no new font (system serif/sans/mono, Gentium/Noto not claimed).
- Walk 30/30 exact-final after second polish, populated TEST account: honest empty/settings English→Portuguese goal10 → phrase pencil/IPA as entered → duplicate source refused → confirm ink → edit returns pencil → reconfirm → blank IPA named not invented → search filters → translate chars derived, machine unavailable honest nothing fabricated → manual segment confirm ink → blank-target segment cannot ink → cards inked-only (pencil excluded) reveal Again level0/Good level1/Easy level2 → lexicon deck+word counts, dictionary unavailable honest nothing invented → vocab card Easy → progress 5 reviews/4 correct/80%/goal10 no streak/points → Calendar confirmed+deduped → import 1 imported pencil/1 deduped/1 rejected named → aggregate 5 phrases/3 inked/2 pencil/1 word → export download content-verified (provenance, pencil labelled, counts, no secrets), fresh-load true-390 new context all 5 rooms overflow 0, zero page errors. Evidence ~/workspace/language-build/screenshots/ 00 side-by-side, 01–09; CONCEPT-CRITIQUE.md; walk-final.log via walk-final-run.log; export-download.json.
- Tests: server 67/67 relevant (8 new phrasebook honesty + linguistics build/domain-parity/lens-macros/vocab-parity); frontend 19/19 relevant (3 new phrasebook + 4 lens-states + 3 a11y + 2 open-text + 1 notebook-title + 6 remainder); eslint touched 0 errors/26 any-warnings. Full typecheck not claimed.
- Honesty: pencil→ink signature server-confirmed only, machine/import/dictionary suggestions stay pencil labelled suggested, machine unavailable fabricates nothing, edit returns to pencil, duplicate source refused, IPA/example/audio never invented (device voice labelled), cards inked phrases+legacy vocab only, Again/Good/Easy Leitner mastered level5 only, progress graded-review log only, manual vocab no auto-fetch, dictionary external pencil-or-unavailable, legacy vocab/decks read through, export provenance/pencil labelled, import dedupe/rejections named, cross-user isolation pinned.
- Held: manifest label/tier/icon + Language-vs-Linguistics naming Home pass; concept picture binary for PR (concept-phrasebook.webp); Gentium/Noto font loading if wanted with tests/setup.ts; Messages/Reading Room link-only labelled (Calendar counted transfer; Translation dispatch into pencil segment only).
- Unsurfaced/unbuilt named: sentiment/morphology/frequency/readability panels, generated quiz, points/badges/streak, Datamuse/pronunciation/etymology/context panels beyond labelled dictionary lookup, notebook analyses/grammars/corpora, generated word lists/IPA, native audio, partner matching/messaging sends, signed-out sharing, document/subtitle translation, glossary/TM sync, deck sharing, Anki round-trip.
- Remaining after Language: 46 of 50 (Tier 1: 13, Tier 3: 33). Next: Docs.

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

Title: `Language: The Phrasebook (held redesign, money off)`

Body outline:
- One app: Language redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
