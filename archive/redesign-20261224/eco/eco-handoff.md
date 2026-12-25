# Handoff — Eco · The Trailhead Board (`redesign/eco`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Eco
- GitHub branch: `redesign/eco` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `6620de73611a9a9c3a8255e279703e2fc10be1d1`
- Base main: `640e4779a09ec83cb074df28a0845211a97c57fa`
- Approved look: `~/workspace/lens-redesign/eco/APPROVED-LOOK.md`
- Concept picture: `concept-trailhead.webp` in `~/workspace/lens-redesign/eco/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/eco-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/eco/page.tsx` (M)
- `concord-frontend/components/eco/TrailheadBoard.tsx` (A)
- `concord-frontend/tests/eco-trailheadboard.test.tsx` (A)
- `docs/lens-dossiers/eco.md` (A)
- `server/domains/eco.js` (M)
- `server/tests/eco-domain-parity.test.js` (M)
- `server/tests/eco-lens-macros.test.js` (M)
- `server/tests/eco-trailhead-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/eco-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Eco — The Trailhead Board (Tier 3) DONE local
- Branch `local/eco-held-20261224`, head `6620de73611a9a9c3a8255e279703e2fc10be1d1`, base/main `640e4779a09ec83cb074df28a0845211a97c57fa` (ls-remote verified before commit, unmoved). Local only, no push/PR/merge/deploy.
- 8 files: `server/domains/eco.js` (+trailhead-board/export/import, biodiversity-update, locations-update/atlas, sensitive-location generalization, gross-only footprint trend, unknown-factor refusal/offsets separate, null-safe weather/AQI/alerts, plain external failures, vision/GBIF basis), `server/tests/eco-trailhead-honesty.test.js` (10 pins), updated `eco-domain-parity`/`eco-lens-macros` honesty wording, `components/eco/TrailheadBoard.tsx`, eco page thin shell (old Eco panels unmounted, records preserved), `tests/eco-trailheadboard.test.tsx` (4), dossier created. No shared menu/top/Home/manifest/hooks; no new font; separate `ecology.js` untouched.
- Approved The Trailhead Board Ramaj 2026-12-22 18:12 ET. Rooms Trail map · Identify · Sightings · Actions · Footprint · Challenges once; cream enamel/cedar/forest/moss/sky river, sole trail-marker orange Confirm/Log, schematic contour/river/dashed-trail map paper, verbatim caption “A pin appears only when a sighting is confirmed and logged — nothing pins on an unconfirmed ID.” Concept inventions not reproduced: Eagle Creek/date/68°F/AQI 42/pollen/342/cluster counts/footprint 18%, pre-pinned unconfirmed Monarch, two primaries, duplicated rooms/masthead.
- Depth/honesty: candidate vision/GBIF/manual ID never logs or pins until operator confirm; sensitive exact generalized to 0.1° area before storage, hidden stores no coordinates/no pin, aggregate total=Birds+Insects+Plants+Other+Unknown and pinned=exact+area with hidden/unlocated apart; sighting edit preserves source/confidence/basis, owner isolation pinned; diversity indices from confirmed counts with survey limit; GBIF community records distinct, candidate does not log; climate library cited annual estimates, one log=annual÷52 estimate not measurement, undo/relog; carbon gross/scopes/factor arithmetic, unknown factor refused, offsets separate never subtracted/no net, factor edition not recorded/Carbon lens named; footprint snapshots gross trend first→last only, edit/delete arm-keep; solar missing site/kW refused never 0°,0°, assumed tilt/azimuth/model basis; organization ESG self-reported weighted pillars, blank not reported never zero, not personal/audit; challenges optional check-in goal, UTC check-in, points/estimate basis, no streak shaming; conditions only saved/typed point, Open-Meteo source/reading/fetched/units, missing AQI null/not rated never Good, threshold incomplete/no safety guarantee; external failures plain no host/env echo; export provenance/photo data excluded, import dedupe/never overwrite/wrong-kind refused.
- Ecosystem: Atlas counted — saved TEST place sent via existing `atlas.places-save`, verified in Atlas `places-list` category park + Eco provenance, second send deduped count unchanged; editing place marks Atlas copy stale. Forecast/Atlas beyond transfer/Darkroom/Community link-only labelled.
- Proof exact-final populated TEST walk **22/22** `trailhead57080779`, errors=[]: empty honest no pins/conditions/inventions → save place → Atlas verified+deduped → conditions plain-unavailable asserted nothing invented → GBIF suggest plain-unavailable → confirm exact Monarch pin → sensitive orchid generalized area 41.7,-73.9 → hidden bird no pin, aggregate 3=1+1+1 pinned2/hidden1 → edit ID/delete arm-keep → diversity richness3/individuals6 → GBIF feed plain-unavailable distinct boundary → climate log/undo/relog estimate basis → carbon 77.3 gross/offsets220 separate → snapshots 77.3→65.65 trend -15.1%/edit/delete arm-keep → solar blank refusal then estimate assumed tilt/azimuth → ESG 71.1 self-reported completeness → challenge goal7/check-in/points/estimate → export download content-verified 3 sightings/1 place/2 actions/2 snapshots/1 challenge/no imageDataUrl → import deduped → populated dashboard sole orange → fresh-load true-390 new context every room overflow 0, mobile screenshot inspected → zero page errors. Earlier walk failures were assertion-copy/timing (sensitive wait, ESG title/weight wording) plus map pin-label overlap; pin placement/label anchoring and footprint bars polished, then exact-final rerun above. External Open-Meteo/GBIF/vision were plain-unavailable in walk environment; sourced/null/source-time behaviour pinned by tests, not claimed live-sourced.
- Tests: server **119/119**, 29 suites (eco-trailhead-honesty, eco-domain-parity, eco-esg-scope-honesty, eco-lens-macros, depth/eco-behavior, pair4-eco-lifecycle); frontend **23/23**, 6 suites (new board 4 + lens-states/overview/pair4/EcoESGWeights/EnergyEstimator; old-panel tests prove preserved unmounted components, not new board); ESLint touched 0 errors/1 warning (set-state-in-effect initial-load pattern); full typecheck not claimed.
- Held/unsurfaced: manifest/Home/concept binary; schematic map not surveyed trail/tiles/cluster zoom; one-point conditions not spatial AQI layer; vision depends on local brain, manual/GBIF candidate path remains; export excludes photo image data; footprint factor edition unrecorded; challenge goal is check-in count/UTC; ESG self-reported; old Eco panels unmounted records preserved; individual reads superseded by `trailhead-board` one count basis. Evidence `~/workspace/eco-build/` screenshots 00 side-by-side + 01–08 + concept + export-download.json, CONCEPT-CRITIQUE.md, walk.mjs, walk-final.log, pins-first/server/frontend/eslint logs. Not ready until push choice after Home/stack clears, Ramaj merge/deploy, independent live second walk desktop + fresh 390.
- Count basis 50 builds incl Restaurant: **31 of 50 done, 19 remaining**. Next: **Sim** after quality checkpoint 6.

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

Title: `Eco: The Trailhead Board (held redesign, money off)`

Body outline:
- One app: Eco redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
