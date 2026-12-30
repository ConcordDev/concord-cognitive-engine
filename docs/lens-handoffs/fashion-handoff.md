# Handoff — Fashion · The Cleaner's Rail (`redesign/fashion`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until maintainer merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Record only.

- Lens: Fashion
- GitHub branch: `redesign/fashion` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `80bc0f74e46d2e3ce1ae03f0649fadac48076163`
- Base main: `1cabdedf5aed7d430184972efdde8999b6c49cfc`
- Approved look: `~/workspace/lens-redesign/fashion/APPROVED-LOOK.md`
- Concept picture: `concept-cleanersrail.webp` in `~/workspace/lens-redesign/fashion/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/fashion-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/fashion/page.tsx` (M)
- `concord-frontend/components/fashion/CleanersRail.tsx` (A)
- `concord-frontend/tests/fashion-rail.test.tsx` (A)
- `docs/lens-dossiers/fashion.md` (A)
- `server/domains/fashion.js` (M)
- `server/tests/fashion-rail-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/fashion-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Fashion — The Cleaner's Rail (Tier 1) DONE local
- Branch `local/fashion-held-20261224`, head `80bc0f74e46d2e3ce1ae03f0649fadac48076163`, base/main `1cabdedf5aed7d430184972efdde899b6c49cfc`. Built on `6c4e591a5`; main moved during build (Crypto #3374 merged, `6c4e591a5` → `1cabdedf5`), commit cherry-picked clean onto new main (no fashion files in the move), rail pins + frontend rail tests + exact-final walk rerun on new base. Local only, no push/PR.
- 6 files: `server/domains/fashion.js` (+rail-board/settings/wear/state/borrow-add/borrow-return/today/weather/export/import/calendar beside existing items/outfits/wear-log/packing/capsules/lookbooks/wishlist/moodboards/challenges/style/resale/social), `server/tests/fashion-rail-honesty.test.js`, fashion page thin shell (old panels unmounted do-not-rewire), `components/fashion/CleanersRail.tsx`, `tests/fashion-rail.test.tsx`, dossier created 8 sections. No shared menu/top/Home/manifest/hooks; no new font.
- Approved: Cleaner's Rail maintainer 2026-12-22 17:28 ET. Rooms Closet · Today · Log · Plans · Pass on · Friends once; white garment bags on black rail, paper state tags, periwinkle sole action. One state per piece in words (Clean/Dirty/At cleaner/Lent out/Worn today) derived once server-side — tag, label, aggregate, Today exclusion agree; byState sums to pieces; bag lifts only on recorded wear, same piece+date dedupes; at-cleaner/lent wear refused naming state/person; Today rule-based clean-only pick with basis/exclusions/missing named, weather Open-Meteo source/coords/fetched-at or entered-by-you, provider failure plain unavailable; CPW arithmetic only with stated cost + wears; declutter reasons only, CPW age-gated 180+ days, no resale estimate; resale/wishlist record-only, selling not open, asking never summed; lent/borrowed reconcile, borrowed not in closet total, nobody notified; share posts piece names to signed-in feed, closet private, clone labelled record copy.
- Proof: exact-final populated TEST walk 22/22 on new base after second polish (`rail05062698`: empty rail → currency USD → 5 pieces/search exact → wear lifts bag CPW USD60 → at-cleaner refusal + dirty → Today incomplete basis/exclusions/missing → weather sourced-or-unavailable → back clean → wear-this-today 3 recorded +1 deduped, repeat 0+4 → outfit wear deduped → Calendar confirmed+deduped → log 5 records/1 day → packing/capsule/lookbook/wishlist-convert → pass-on reasons + listing record + remove → lend Priya refusal → borrowed add/return → share/like/save → mark back → export content-verified 6 pieces → import dedupe 6 → probe 1 imported at-cleaner/1 rejected, total 7); fresh-load true-390 every room overflow 0; server 101/101 across 9 fashion/wardrobe suites (7 new pins); frontend 31/31 (6 new + 23 vitest existing + 2 node category-tabs pin); ESLint touched 0 errors/46 warnings; zero page errors; full typecheck not claimed.
- Walk/critique fixes: capsule toggle param `capsuleId` (walk timeout caught it), declutter CPW age gate, garment-bag window/tag polish + Today mini-bags, pick refresh after wear so tags cannot go stale (test-pinned), resale form reset. Concept nits not reproduced: invented London/weather/names, duplicated rooms/search, disagreeing counts, tag-vs-label conflicts, motorised-rail claim (picture only, stated), green dots.
- Held/unbuilt: manifest/Home pass, concept binary for PR, AI stylist/trend/quiz panels (profile shown, re-quiz unbuilt), moodboard/challenge editing, collage canvas, background removal (external key), vision tagging, Met feed panel — old panels unmounted records preserved; no packed ticks (no such record), photo URL only (colour bag, never stock garment), no sold/given-away completion, wear-log line delete not offered (count integrity). Clone-from-feed/second-account feed wired, owner share/like/save walked; second-account clone walk owed before ready. Forecast/Travel/Darkroom/Marketplace link-only labelled; Calendar + Files counted.
- Evidence: `~/workspace/fashion-build/screenshots/00-concept-vs-build.png` + 01–10 + concept, `CONCEPT-CRITIQUE.md`, `walk.mjs`, `walk-final.log`, `export-download.json`, `import-probe.json`.
- Count basis 50 incl. Restaurant: done 11, remaining 39 of 50 (Tier 1: 6, Tier 3: 33), next Automotive. Not ready: later push choice after Home/stack, maintainer merge/deploy, independent live second walk desktop + fresh 390.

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

Title: `Fashion: The Cleaner's Rail (held redesign, record only)`

Body outline:
- One app: Fashion redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
