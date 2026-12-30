# Handoff — Sky · The Dome (`redesign/sky`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until maintainer merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Record only.

- Lens: Sky
- GitHub branch: `redesign/sky` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `014f9c12c33fe1bff634ec8626f291342c2b325a`
- Base main: `0498c15e8a9099e8fc0b1f5ed008d61949113de7`
- Approved look: `~/workspace/lens-redesign/sky/APPROVED-LOOK.md`
- Concept picture: `concept-dome.webp` in `~/workspace/lens-redesign/sky/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/sky-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/astronomy/page.tsx` (M)
- `concord-frontend/components/astronomy/Dome.tsx` (A)
- `concord-frontend/tests/astronomy-dome.test.tsx` (A)
- `docs/lens-dossiers/sky.md` (M)
- `server/domains/astronomy.js` (M)
- `server/tests/astronomy-dome-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/sky-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Sky — The Dome (Tier 3) DONE local
- Branch `local/sky-held-20261224`, head `014f9c12c`, base/main `0498c15e8a9099e8fc0b1f5ed008d61949113de7` (Threads PR #3378 merged during build; Sky commit `8c712825e` on `1cabdedf5` cherry-picked onto latest main, no Sky files in the main move, pins/frontend rerun + desktop walk rerun on new base). Local only, no push/PR. Route/domain is astronomy.
- 6 files: `server/domains/astronomy.js` (+dome-board/slew/export/import/calendar over existing ephemeris/targets/observations/sessions/equipment/wishlist/events/catalogue/mount queue), `server/tests/astronomy-dome-honesty.test.js` (5 pins), `components/astronomy/Dome.tsx`, astronomy page thin shell (old sky-chart/log/calculators/live/assistant panels unmounted, records preserved), `tests/astronomy-dome.test.tsx`, dossier §10 redesign section appended preserving the 2026-12-17 audit. No shared menu/top/Home/manifest/hooks; no new font; Space files untouched (iss-passes/launch-library read by dispatch only).
- Approved: The Dome maintainer 2026-12-22 08:57 ET (header pending, final line governs). Rooms Tonight · Targets · Log · Passes/Launches · Planner once; dome-white enamel/galvanised/teak, copper sole action, night dim-red working toggle. Circular dome hero: degree ring, slit band across dome rotates to server azimuth and widens with altitude only when open; planets/Moon/bright stars computed alt/az ranked, azimuth normalised 0–360; below-horizon and 15° Sun-guard refusals keep slit shut with reason pinned and slew disabled (below-horizon rows selectable so refusal is reachable; Sun guard check button); night timeline band from Sun-altitude sampling (sunset -0.833°, astro dark -18°, pinned sunset<dark<dawn<sunrise after 48h sampler fix), Moon phase/illumination computed; observer location user's own device-stored `astronomy:observer`, geolocation only on explicit click, nothing computed/invented without it.
- Honesty: slew queues only with saved mount profile, profile≠connected, queued≠moved, unknown/below-horizon/Sun/no-mount refused server-side (legacy goto-command unsurfaced); Messier catalogue labelled coordinate-free, catalogue/user RA-Dec records claim no computed position; targets/observations/sessions counts reconcile, observed flag from log; Bortle/seeing observer-assessed; ISS passes (wheretheiss.at sampled), Open-Meteo forecast (formula + 21:00–04:00 UTC window basis stated, not local-night claim), Launch Library NET — fetched on request, sourced or plain unavailable with sanitised wording + fetching state, raw upstream errors suppressed via inlineError; ephemeris calendar computed; Calendar plan confirmed+deduped; export content-verified (session locations/notes travel and are named as travelling; observer coordinates/mount/rooms do not), import deduped with observation→session linkage landed (AUDIT-19 pass 2).
- Proof: populated TEST walk 25/25 on pre-move base (`sky47676359`, safe target Alkaid: empty honest → set TEST coords computed dial/sky/Moon/timeline → below-horizon slit SHUT → Sun guard → safe slit open → slew no-mount refused → mount profile Pier TEST not connected → slew queued nothing moved → night red → M42 catalogue no coordinates → user target RA/Dec recorded → observation+session counts → observed flag → export verified → import deduped → passes/forecast/launches sourced-or-unavailable → ephemeris → Calendar confirmed+deduped → wishlist/equipment/event reconcile → fresh-390 overflow 0 → zero page errors). After cherry-pick to Threads main: dome pins 5/5 + frontend dome 3/3 rerun, desktop walk steps 1–23 PASS on new base, mobile step hit transient render timeout under compile/network load (894s walk); mobile completion rerun `walk-mobile.mjs` same TEST user PASS — populated dial, fresh-load 390 every room overflow 0, zero page errors, final `10-mobile.png`. Server 110/110 across 7 astronomy suites; frontend 12/12 across dome/keep-menu/loading-placeholders; ESLint touched 0 errors/31 warnings; full typecheck not claimed.
- Critique/polish: pie-slice slit → copper slit band + degree ring/ticks, compass inside sky haloed, label anchoring, big Azimuth/Altitude/From-Sun stats (concept Distance dropped, not computed), timeline band, sunrise sampler bug fixed+pinned, unavailable sanitised, phone rooms wrap. Concept nits not reproduced: Oswestry/date/weather/avatar/EQ6-R/dew-heater/firmware/connected mount, Saturn az -18, Jupiter distance/seeing, duplicate rooms, garbled timeline, ISS countdown/magnitude invention.
- Held/unbuilt: manifest/Home, concept binary, ISS path drawn on dome/next-pass countdown, Messier coordinates + user-target computed alt/az, co-observing/NASA-APOD/calculators/AR/sky-chart workbench (named, records preserved), mount driver verification (by design), external success paths not live-proven from this VM (sources unreachable/rate-limited; unavailable walked, success rendered from macro fields). Calendar + Files counted; Darkroom/Local/Marketplace link-only labelled.
- Evidence: `~/workspace/sky-build/screenshots/00-concept-vs-build.png` + 01–10 + concept, `CONCEPT-CRITIQUE.md`, `walk.mjs`, `walk-mobile.mjs`.
- Count basis 50 incl. Restaurant: done 19, remaining 31 of 50 (Tier 1: 0, Tier 3: 31), next Ocean. Quality checkpoint 4 after Ocean/Council, before Analytics. Not ready: later push choice after Home/stack, maintainer merge/deploy, independent live second walk desktop + fresh 390.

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

Title: `Sky: The Dome (held redesign, record only)`

Body outline:
- One app: Sky redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
