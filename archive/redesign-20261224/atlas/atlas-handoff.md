# Handoff — Atlas · The Fingerpost (`redesign/atlas`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Atlas
- GitHub branch: `redesign/atlas` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `4cf20cf7b0fb89933417aa058baafadc8e33cfb2`
- Base main: `8b5226fda446e90a476074b10e2d14b4ab735aab`
- Approved look: `~/workspace/lens-redesign/atlas/APPROVED-LOOK.md`
- Concept picture: `concept-fingerpost.webp` in `~/workspace/lens-redesign/atlas/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/atlas-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/atlas/page.tsx` (M)
- `concord-frontend/components/atlas/FingerpostBoard.tsx` (A)
- `concord-frontend/tests/atlas-fingerpost.test.tsx` (A)
- `docs/lens-dossiers/atlas.md` (A)
- `server/domains/atlas.js` (M)
- `server/tests/atlas-fingerpost-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/atlas-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Atlas — The Fingerpost (Tier 3) DONE local
- Branch `local/atlas-held-20261224`, head recorded below, base/main `8b5226fda446e90a476074b10e2d14b4ab735aab` (ls-remote verified before build and before commit; main unmoved). Local only, no push/PR/merge/deploy; branch-handoff pass deferred until queue done per Ramaj 2026-12-24 14:01 ET.
- 6 files: `server/domains/atlas.js` (+fingerpost-board aggregate one count basis, trip-to-travel dedupe, fingerpost-export/import, offline ready requires cachedTiles>0 from actual download, offline-area + ai-trip-plan basis), `server/tests/atlas-fingerpost-honesty.test.js` (10 pins), `components/atlas/FingerpostBoard.tsx`, atlas page shell (Fingerpost rooms + preserved signal-tomography second product as its own room/sub-views; AtlasSection/action/graph/share panels unmounted not deleted, same saved records Eco/History/Telecom sends land in), `tests/atlas-fingerpost.test.tsx` (2), dossier created. No shared menu/top/Home/manifest/hooks (shared MapView reused as-is); no new font; money off.
- Approved The Fingerpost Ramaj 2026-12-22 17:27 ET. Rooms Map · Saved · Directions · Offline · Tomography once; cream paper/white arms/tourist-brown sole action (walk-verified rgb(138,90,51)), signature "An arm goes up only when a place is saved or a route returns — a failed save puts up nothing", location-off privacy card. Concept inventions not reproduced: masthead/duplicated rooms/JM avatar, Bath/Harbour Steps/invented coords/dates/UK locale, location-off beside precise user coordinates (none shown), mixed-mode steps not summing to route (one OSRM response, step-sum vs total shown, origin is chosen saved place), list counts vs +42-more contradiction (places=distinct-in-lists+in-no-list, memberships per list, showing-X-of-Y), offline "Up to date" (pending until counted tile download, ready with cached count+date, eviction stated), green Open-now ticks (hours only if OSM returns them).
- Depth/honesty: places CRUD duplicate name+coords refused named, rating operator's, coords not silently moved on edit; lists memberships/distinct/unlisted reconcile; trips stops recorded name/coords/day, reorder every-stop-once, straight-line legs labelled; Nominatim search/reverse sourced or plain unavailable, save-result explicit, recents dedupe/clear; directions saved-place origin/destination Car/Walk/Bike OSRM steps, snap-refusal preserved, congestion ETA demand-model basis not live traffic, transit stop discovery no timetable/fare, route-midpoint amenity stops sourced, distance matrix + visit order haversine labelled not road routing; nav session operator-entered position session-only; AI plan deterministic saved-places-only narration cannot re-sequence, nothing booked; offline bbox tile estimate basis, board actually fetches tiles to browser cache and counts, partial=error not-ready, 600-tile limit named, imported areas pending; export provenance tiles/recents/nav excluded, import dedupe id+name/coords never overwrite; isolation pinned. Walk-caught fixes: offline ready settable without download (server guard + counted download), raw external errors mapped to plain unavailable, blank base tiles caption (pins at recorded coords), offline assertion race.
- Ecosystem: Travel counted transfer — trip with ordered stops/coords/dates/provenance via existing dispatch, verified in Travel trip-list, deduped name+destination. Earth/Events/Files link-only labelled; export/import JSON verified.
- Proof exact-final populated TEST walk **23/23** `finger38859701`, errors=[] — empty honest rooms once/location-off/no arms/no Bath → 3 places UI counts → duplicate refused named → list + 2 saves from Map memberships/distinct agree sole brown → search plain unavailable nothing auto-saved → directions/traffic/transit/route-stops/nav plain refusal (OSM services unreachable in walk environment, no route/steps invented) → matrix + visit order straight-line → trip stops/reorder → Travel send+dedupe+receiving verified → AI plan saved-only → recents empty → offline pending estimate, tile download partial 0 fetched correctly not-ready → export verified 3/1/1/1 → import deduped → tomography preserved disclosure → final map aggregate → fresh-load true-390 new context all 5 rooms overflow 0, desktop+mobile screenshots inspected → zero page errors. **External success paths not walked** (sourced search/route/base-tiles/download unreachable here); refusal honesty walked, macro contracts pinned by existing stubbed suites; live sourced second walk owed and named in critique/dossier.
- Tests: server **150/150**, 52 suites (fingerpost honesty 10 pins, domain parity, lens macros, full-build, golden, reverse-validation, geocoder-outage); frontend **15/15**, 4 files (board 2 + full-build + a11y-names + keep-menu); ESLint touched 0 errors/1 warning (set-state-in-effect load); full typecheck not claimed.
- Held/unsurfaced: manifest/Home/concept binary; arms 5 most recent, painted distances straight-line; no clustered pins; photo/hours/access enrichment only via OSM macros; GPS-watch nav panel unmounted (board typed position); regionStats/reference geocode macro-only; street-imagery/place-details/graph/share unmounted; tomography ingestion unwired upstream disclosed; old panel deletion owed after import check. Evidence `~/workspace/atlas-build/` screenshots 00 side-by-side + 01–12 + concept + export-download.json, CONCEPT-CRITIQUE.md, walk.mjs, walk.log, pins-first/server/frontend/eslint logs. Not ready until push choice after Home/stack clears, Ramaj merge/deploy, independent live second walk desktop + fresh 390 where OSM services answer.
- Count basis 50 builds incl Restaurant: **38 of 50 done, 12 remaining**. Next: **Ethics**. Quality checkpoint 8 due after Neuro, before Welding.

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

Title: `Atlas: The Fingerpost (held redesign, money off)`

Body outline:
- One app: Atlas redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
