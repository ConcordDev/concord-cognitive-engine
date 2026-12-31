# Handoff — Ocean · The Tide Staff (`redesign/ocean`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until maintainer merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Record only.

- Lens: Ocean
- GitHub branch: `redesign/ocean` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `b963ed921027959ca36ff77ab5e6358ce14e1146`
- Base main: `14f742fcc768e21c6406325d00f9f91c5c419094`
- Approved look: `~/workspace/lens-redesign/ocean/APPROVED-LOOK.md`
- Concept picture: `concept-tidestaff.webp` in `~/workspace/lens-redesign/ocean/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/ocean-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/ocean/page.tsx` (M)
- `concord-frontend/components/ocean/TideStaff.tsx` (A)
- `concord-frontend/tests/ocean-008-light-card.test.tsx` (M)
- `concord-frontend/tests/ocean-page-state.test.tsx` (M)
- `concord-frontend/tests/ocean-tidestaff.test.tsx` (A)
- `docs/lens-dossiers/ocean.md` (M)
- `server/domains/ocean.js` (M)
- `server/tests/ocean-tidestaff-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/ocean-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Ocean — The Tide Staff (Tier 3) DONE local
- Branch `local/ocean-held-20261224`, head `b963ed921`, base/main `14f742fcc768e21c6406325d00f9f91c5c419094` (Death PR #3376 merged during build; Ocean commit `0acf5e5a7` on `8c87de5f` cherry-picked onto latest main, no Ocean/Calendar files in the move, pins/frontend rerun + desktop walk rerun on new base). Local only, no push/PR.
- 8 files: `server/domains/ocean.js` (+staff-board/tide/alert-toggle/export/import/calendar; waveAnalysis/salinityProfile entered-params + missing-value fixes; tide-alerts-check GMT parse + transport fixes), `server/tests/ocean-tidestaff-honesty.test.js` (6 pins), `components/ocean/TideStaff.tsx`, ocean page thin shell (old tide/wave/live/logbook/map/Wikipedia/realtime panels unmounted, records preserved), `tests/ocean-tidestaff.test.tsx`, page-state + ocean-008 contracts rewritten to Tide Staff, dossier §8 appended. No shared menu/top/Home/manifest/hooks; no new font.
- Approved: Tide Staff maintainer 2026-12-22 11:08 ET. Rooms Tides · Waves & Water · Live Vessels · Logbook · Alerts once; timber staff/enamel/depth blues, harbour red sole action. Waterline rises only to NOAA CO-OPS observed water_level (future readings filtered server-side, pinned); dashed prediction joins hilo extremes, cosine interpolation labelled, gap = observed − interpolated at latest reading pinned; station user-chosen (directory by state/saved spot/typed, device-saved, Boston example only, none auto-loaded); units metric/english, MLLW datum, GMT→viewer timezone labelled; partial NOAA failure renders surviving product, total failure plain sanitised refusal.
- Depth/honesty: marine forecast Open-Meteo sourced-or-unavailable, surf score weights + 12:00 GMT slice stated not safety verdict, NDBC buoy, wave calculator formulas from entered values, salinity entered readings missing dropped never defaulted (NaN→null→0 wire bug fixed+pinned); AIS not-connected honest state, no vessel count/dots/sample, operator env path only, board carries aisConfigured boolean; spots/sessions counts + rated-average basis reconcile, JSON export/import dedupe (alert on/off travels), session CSV/GPX downloads; alerts real on/off toggle counts/check agree, check re-reads NOAA (GMT hilo parse bug + cached-fetch guard transport fixed, notify=tide−lead pinned), Calendar window confirmed+deduped from checked prediction, nothing pushed to phone stated, next-step bar only from check state.
- Proof: populated TEST walk 21/21 on pre-move base (`ocean29713252`, tideLive=true alertCheckLive=true: empty honest → live NOAA Boston observed+gap+next → directory → forecast/surf/buoy sourced-or-unavailable → wave 156m → salinity mean 32 → AIS not connected → spot/session counts → export verified → import deduped → CSV verified → alert on/off/on → live NOAA check → Calendar confirmed+deduped → next bar agrees → fresh-390 overflow 0 → zero errors). After cherry-pick: pins 6/6 + frontend 4/4 rerun; frontend compile thrash under memory pressure solved sequential (backend stopped while Turbopack compiled, then restarted); desktop walk steps 1–19 PASS on new base (live tide+alert+Calendar again), mobile step timed out transiently; mobile completion `walk-mobile.mjs` same TEST user PASS fresh-load 390 every room overflow 0 zero errors. Server 42 pass/1 skip of 43 across 5 ocean suites; frontend 13/13 across 5 suites; ESLint touched 0 errors/43 warnings; full typecheck not claimed.
- Critique/polish: chart window latest-18h…+24h, height padding, staff labels on timber, salinity null fix, alert-check parse/transport fix, walk denominator corrected. Concept nits not reproduced: Port Isaac/date/station 9455517/buoy defaults/distances, observed fill into future, headline/marker disagreement, 12 vessels beside disconnected AIS, toggle/next-alert disagreement, stored-on-this-computer copy, duplicate rooms.
- Held/unbuilt: manifest/Home, concept binary, spot map, marine-ecosystem count verdict (dropped named), NWS feed ingest/Wikipedia/realtime furniture, AIS success path until operator configures AISHub. Calendar + Files counted; Earth/Sky link-only labelled.
- Evidence: `~/workspace/ocean-build/screenshots/00-concept-vs-build.png` + 01–07 + concept, `CONCEPT-CRITIQUE.md`, `walk.mjs`, `walk-mobile.mjs`.
- Count basis 50 incl. Restaurant: done 20, remaining 30 of 50 (Tier 1: 0, Tier 3: 30), next Council. Quality checkpoint 4 after Council, before Analytics. Not ready: later push choice after Home/stack, maintainer merge/deploy, independent live second walk desktop + fresh 390.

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

Title: `Ocean: The Tide Staff (held redesign, record only)`

Body outline:
- One app: Ocean redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).

## AUDIT-20 pass 2 (lens 20/50, 2026-12-28)
P2-1..5 + CSV-formula/object-cap minors fixed with pins failing on
ec86854f7 (server 4 red, frontend 1 red): surf missing data
NOT_COMPUTED no score, empty/non-numeric coords refuse (never
0,0), import spotName server-derived from landed spot, Beaufort
to 12 + salinity depth/salinity bounds drop-and-name, calendar
dedupe exact title+start+end+description, CSV formula guard,
import object 2 MB cap. Proof exact final: server 89 pass/1 skip
of 90 (7 ocean suites incl. depth), frontend 15/15 (5 suites),
walk 25/25 split evidence TEST ocean69420728 desktop 1440
(23 PASS, tideLive+alertCheckLive true, live NOAA Boston,
Beaufort 12 at 70 kt, salinity out-of-range dropped named,
Calendar exact dedupe; Open-Meteo forecast/surf took the plain
unavailable branch this sitting, not-computed surf proven by
server+frontend pins) + mobile completion same user fresh-390
every room overflow 0, zero page errors (mobile login 429 +
service restart flakes named, code unchanged). ESLint touched
0 errors/46 warnings. Full tsc CI-owed. Record only, no
push/PR/merge/deploy. Delta re-audit next; not ready.
