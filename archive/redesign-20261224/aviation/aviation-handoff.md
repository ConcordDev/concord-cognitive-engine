# Handoff — Aviation · The Kneeboard Chart (`redesign/aviation`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Aviation
- GitHub branch: `redesign/aviation` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `1384f4f1bc77953a96662bd2214535536b4db44d`
- Base main: `8ad5588d22bdfac2f1eecb3b4f28bd99c5479576`
- Approved look: `~/workspace/lens-redesign/aviation/APPROVED-LOOK.md`
- Concept picture: `concept-kneeboard.webp` in `~/workspace/lens-redesign/aviation/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/aviation-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/aviation/page.tsx` (M)
- `concord-frontend/components/aviation/KneeboardChart.tsx` (A)
- `concord-frontend/tests/aviation-kneeboard.test.tsx` (A)
- `docs/lens-dossiers/aviation.md` (A)
- `server/domains/aviation.js` (M)
- `server/tests/aviation-kneeboard-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/aviation-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Aviation — The Kneeboard Chart (Tier 3) DONE local
- Branch `local/aviation-held-20261224`, head `1384f4f1bc77953a96662bd2214535536b4db44d`, base/main `8ad5588d22bdfac2f1eecb3b4f28bd99c5479576` (ls-remote verified before build and before commit; main unmoved). Local only, no push/PR. Count basis: **28 of 50 done incl Restaurant; 22 remaining**, next Public Safety.
- 6 files: `server/domains/aviation.js` (+kneeboard-board/export/import/calendar-plan/plan-set-status; plan-create status/aircraft/departure/notes + stored sourced coords with OurAirports fallback + distance/ETE basis; invented 7500 ft altitude default removed; validate-wb missing limits canCheck=false/withinEnvelope=null; logbook-delete Hobbs rollback), `server/tests/aviation-kneeboard-honesty.test.js` (9 pins), `components/aviation/KneeboardChart.tsx`, aviation page thin shell (old Dashboard/Flights/Pilots/Fleet/Maintenance/Charter/W&B/Weather/EFB panels unmounted, records preserved), `tests/aviation-kneeboard.test.tsx` (4), dossier created (none existed). No shared menu/top/Home/manifest/hooks; no new font.
- Approved Kneeboard Chart Ramaj 2026-12-22 18:03 ET. Rooms Chart · Briefing · Aircraft · Logbook · Currency · Traffic once; chart-paper schematic hero (lat/lng grid from saved-plan coords, legend, verbatim route-line caption, SCHEMATIC/no-airspace-TFR-terrain printed on chart), left plans aggregate/search/+N + fleet + airport lookup, right briefing/W&B/currency/logbook totals, sole magenta Save flight plan, safety banner every room.
- Depth/honesty: route line only saved plan + sourced coords (draft with coords draws nothing, pin + walk); distance direct great-circle basis, ETE still-air, missing inputs named; filing substrate transmits nothing so board/UI relabel every record filing-rehearsal NOT filed with ATC, local reference only, pilot name + certificate numbers stripped from board/export, rehearsals excluded from export; METAR/TAF raw aviationweather.gov with report/issue times + age/stale words (walk sourced real KPOU/KALB reports), NOTAM plain unavailable never "no NOTAMs", TFR sourced list tfr.faa.gov (47 in walk) never plotted, winds aloft Open-Meteo model labelled, plates/chart editions sourced indexes; external calls 25s client timeout after walk-1 hang; W&B arithmetic reconciles, within-limits only vs recorded limits, missing limits cannot pass; perf simplified C172 + POH + headwind assumption stated; fuel stops refuse unrecorded inputs, no availability/price claim; currency simplified day-count model printed, no-record honest, passenger from logbook landings with takeoff/full-stop gap named; logbook totals overlap never summed, Hobbs add/delete symmetric; track points operator-entered timestamped, no live position; watchlist no-position words, OpenSky feed records not tracking; endorsements/ratings unverified records; aircraft delete preserves logbook labelled; deletes arm/confirm; export provenance/exclusions, import dedupe.
- Proof exact-final populated TEST walk **24/24** `knee29877921`, errors=[] (rerun after epoch-time polish; walk-1 21/24 failures fixed: briefing hang timeout, calendar verify via events-list description, briefing wait outcome states): empty honest → aircraft → W&B 2,083.0 lb/CG 40.26 within recorded limits → missing limits cannot check → perf/fuel arithmetic → KPOU lookup sourced OurAirports → draft no line/missing named → saved KPOU→KALB route line 67 NM/37 min still-air drawn → Calendar verified events-list 1 event tail+not-filed after two sends deduped → METAR/TAF sourced, NOTAM plain, TFR sourced → logbook/totals → endorsement/rating → track point/end → currency no-record→simplified window, passenger 3+ day → watchlist never seen → filing rehearsal local ref NOT filed → export verified (2 plans, no pilot name) → import deduped → fresh-load 390 every room overflow 0, mobile screenshot inspected → zero errors.
- Tests: server **113/113** 7 aviation suites; frontend **32/32** 7 suites; ESLint 0 errors/1 warning (set-state-in-effect load pattern); targeted tsc grep clean, full typecheck not claimed.
- Held/unsurfaced: manifest/Home/concept binary; real sectional tiles/airspace/TFR plotting (no editioned source wired — schematic named); NOTAMs need operator FAA key; FB winds product; live traffic positions; duty/flight-summary/slip/currency/maintenance/hobbs/weather benches + synthetic-vision EFIS + route advisor + graphical-briefing aggregator unsurfaced named in footer/dossier; charter/booking/payments off. Calendar counted; Forecast/Atlas link-only labelled. Evidence `~/workspace/aviation-build/` screenshots 00 side-by-side + 01–08 + concept + export-download.json, CONCEPT-CRITIQUE.md, walk.mjs, walk-final.log, server/frontend-tests.log. Not ready until push/merge/deploy + independent live second walk.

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

Title: `Aviation: The Kneeboard Chart (held redesign, money off)`

Body outline:
- One app: Aviation redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
