# Handoff — Affect · The Weather Inside (`redesign/affect`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Affect
- GitHub branch: `redesign/affect` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `b5ab543cedcb95d58071a8b4440cd773b39a09b2`
- Base main: `1cabdedf5aed7d430184972efdde8999b6c49cfc`
- Approved look: `~/workspace/lens-redesign/affect/APPROVED-LOOK.md`
- Concept picture: `concept-weatherinside.webp` in `~/workspace/lens-redesign/affect/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/affect-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/components/mind/MindApp.tsx` (M)
- `concord-frontend/components/mind/WeatherInside.tsx` (A)
- `concord-frontend/tests/mind-weather-inside.test.tsx` (A)
- `docs/lens-dossiers/affect.md` (M)
- `server/domains/mentalhealth.js` (M)
- `server/tests/mentalhealth-weather-inside-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/affect-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Affect — The Weather Inside (Tier 1, Mind Patterns room) DONE local
- Branch `local/affect-held-20261224`, head `b5ab543ce`, base/main `1cabdedf5aed7d430184972efdde8999b6c49cfc` (ls-remote verified before commit, unmoved). Local only, no push/PR. Note: service restarted mid-build (servers down, frontend/backend restarted capped/Turbopack, mind route rewarmed 200); worktree/files intact, no work lost.
- 6 files: `server/domains/mentalhealth.js` (+weather-board/checkin/coping-add/helped/delete/share-save/share-summary/calendar over the one mood store), `server/tests/mentalhealth-weather-inside-honesty.test.js`, `components/mind/WeatherInside.tsx`, `components/mind/MindApp.tsx` (Patterns sub-place "Weather inside", keyed on tick so Today check-ins refresh it; existing places/panels untouched), `tests/mind-weather-inside.test.tsx`, `docs/lens-dossiers/affect.md` §8. No shared menu/top/Home/manifest/hooks; no new font (Fraunces/Nunito Sans/Recursive already listed).
- Approved: Weather Inside Ramaj 2026-12-22 12:22 ET, room inside Mind Patterns not standalone lens; standalone Affect/ATS untouched. Rooms Mood Map · Triggers · Coping · Share once; stone grey/mist/sage, dawn apricot sole action. Marker only on recorded word+energy check-in (nothing pre-selected, Record disabled until word, panel clears on save, backfill labelled with its day, future refused); no-energy entries counted unplotted and latest-unplotted named with no false "now" ring; gaps labelled nothing broken; no counters/scores/diagnosis/alarm red; risk note surfaces crisis card; triggers counts "in X of Y", bar=share labelled, association never causal, small-n named, numeric mood average removed from board/wording; coping own cards, helped only own tap deduped/day, general ideas labelled not clinical advice; share toggles off default, summary aggregate-only notes excluded, nothing sent/no people search, copy+download; Get help now in Mind header only (duplicate in room removed); "Mind is not therapy" footer.
- Proof: exact-final populated TEST walk 21/21 after second polish (`weather07937094`: empty honest/share off → Heavy -4d labelled latest/gap → Heavy/Flat/Bright trail now-recorded 4 → Triggers Sleep 3 of 4 association + Outdoors too-few → coping add/helped 1× disabled second tap + general ideas labelled → share off summary nothing shared/no notes → on aggregate+coping → download content-verified → Calendar confirmed then deduped → Today Okay no-energy unplotted no false now → Steady today now-recorded 6); fresh-load true-390 Mind places + Weather tabs overflow 0; server 131/131 across 10 mental-health/mind suites (5 new pins); frontend 19/19 across 6 mind suites (3 new + step1/3/8/11/13); ESLint touched 0 errors/12 warnings; zero page errors; full typecheck not claimed.
- Critique/polish fixes: marker ellipse stretch compensated, now-label clear of ring, dawn glow+mist bands, duplicate Get help now removed, stale board after Today check-in fixed via tick key, unplotted-latest label, phone tabs one scrollable row, streak/flame wording removed (step11 pin). Concept nits not reproduced: invented May date/time, duplicate axis labels, hero/panel disagreement, unscaled trigger bars, illustrative coping/share.
- Held/unbuilt: manifest/Home pass, concept binary for PR, people search/sending summary (no destination), drafting/live presence (no record), counters/scores/diagnosis/treatment by design. Calendar + Files (summary download) counted; Journal link-only labelled.
- Evidence: `~/workspace/affect-build/screenshots/00-concept-vs-build.png` + 01–08 + concept, `CONCEPT-CRITIQUE.md`, `walk.mjs`, `walk-final.log`, `summary-download.txt`.
- Count basis 50 incl. Restaurant: done 14, remaining 36 of 50 (Tier 1: 3, Tier 3: 33), next App Maker. Quality checkpoint 3 after Automotive/Education/Affect/App Maker/Game Design, before Agents. Not ready: later push choice after Home/stack, Ramaj merge/deploy, independent live second walk desktop + fresh 390.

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

Title: `Affect: The Weather Inside (held redesign, money off)`

Body outline:
- One app: Affect redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
