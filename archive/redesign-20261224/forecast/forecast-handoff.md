# Handoff — Forecast · The Barograph (`redesign/forecast`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Forecast
- GitHub branch: `redesign/forecast` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `f9c030737b473371b09d36bc1e13c8bf318725ca`
- Base main: `3f9ca16c1cf962a4d595775849ec293654db462a`
- Approved look: `~/workspace/lens-redesign/forecast/APPROVED-LOOK.md`
- Concept picture: `concept-barograph.webp`, `concept-weatherhouse-v2.webp`, `concept-weatherhouse.webp` in `~/workspace/lens-redesign/forecast/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/forecast-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/forecast/page.tsx` (M)
- `concord-frontend/components/forecast/Barograph.tsx` (A)
- `concord-frontend/tests/forecast-barograph.test.tsx` (A)
- `concord-frontend/tests/forecast-fab-overlay-003.test.tsx` (M)
- `concord-frontend/tests/forecast-mobile-strip-003.test.tsx` (M)
- `concord-frontend/tests/forecast-world-id-error.test.tsx` (M)
- `docs/lens-dossiers/forecast.md` (M)
- `server/lib/world-forecast.js` (M)
- `server/server.js` (M)
- `server/tests/forecast-barograph-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/forecast-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Forecast — The Barograph (Tier 1) DONE local
- Branch `local/forecast-held-20261224`, head `f9c030737b473371b09d36bc1e13c8bf318725ca`, base/main `3f9ca16c1cf962a4d595775849ec293654db462a` (ls-remote verified before commit, unmoved). Local only, no push/PR.
- 10 files: `server/lib/world-forecast.js` (baro places/snapshots/observations/pairings/decision/export/calendar), `server/server.js` (+85 additive only: 8 `forecast.baro*` registrations beside existing forecast macros + `barograph` real-weather preset — forecast domain lives inline there, named exception in shape only), `server/tests/forecast-barograph-honesty.test.js`, forecast page thin shell, `components/forecast/Barograph.tsx`, `tests/forecast-barograph.test.tsx`, three old page-contract suites rewritten to Barograph contract (fab-overlay/mobile-strip/world-id, intent preserved), dossier rewritten 8 sections. No shared menu/top/Home/manifest/hooks; no new font.
- Approved: Barograph Ramaj 2026-12-22 11:37 ET (Weather House rejected). Rooms Outlook · Consistency · Alerts · Archive · Real Weather once; cream drum, brass ends, ink-violet sole primary, pen at NOW, hatched confidence band widening right, one hourly series for drum/scrubber/rows, decision cards with basis, consistency metric defined model-vs-model, alerts delivery honest (open tabs + sweep, no push), real weather Open-Meteo source/fetched/stale or honest unavailable, snapshot/observation pairing basis stated, no ensemble/rain%/pressure invented for world model.
- Proof: exact-final populated TEST walk 18/18 (`baro98719235`, Calendar confirmed+deduped, export content-verified) after second polish (5 gridlines, scrubber readout case, umbrella wording, plain unavailable reason, shell-banner scope note); fresh-load true-390 every room overflow 0; server 86/86 across 11 forecast/weather suites (6 new pins); frontend 29/29 across 7 forecast suites; ESLint touched 0 errors/45 warnings; zero page errors; full typecheck not claimed.
- Honest gap: Open-Meteo unreachable from this VM (provider guard), so real-weather fetch walked the unavailable state and observation-without-snapshot; snapshot save + pairing pinned server-side and frontend-mocked, not live-walked with provider data. Named, not faked.
- Held/unbuilt: manifest/Home pass, concept binary for PR, ensemble traces (no source), push notifications, official severe-weather warnings, DTU save/share/quick-capture old panels unmounted records preserved, world-model pressure/rain/wind absent in substrate, baro import, signed-out forecast. Earth/Sky/Ocean link-only; Calendar counted.
- Evidence: `~/workspace/forecast-build/screenshots/00-concept-vs-build.png` + 01–08, `CONCEPT-CRITIQUE.md`, `walk.mjs`, `walk-final.log`, `export-download.json`.
- Count basis 50 incl. Restaurant: done 7 (Restaurant/Travel/Events/Language/Docs/Whiteboard/Forecast), remaining 43 of 50 (Tier 1: 10, Tier 3: 33), next DIY. Not ready: later push choice after Home/stack, Ramaj merge/deploy, independent live second walk desktop + fresh 390.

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

Title: `Forecast: The Barograph (held redesign, money off)`

Body outline:
- One app: Forecast redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
