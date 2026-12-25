# Handoff — History · Museum Timeline (`redesign/history`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: History
- GitHub branch: `redesign/history` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `b7538d6ca9152cda4a92834d37e813ab6a53daf3`
- Base main: `8b5226fda446e90a476074b10e2d14b4ab735aab`
- Approved look: `~/workspace/lens-redesign/history/APPROVED-LOOK.md`
- Concept picture: `concept-museumtimeline.webp` in `~/workspace/lens-redesign/history/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/history-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/history/page.tsx` (M)
- `concord-frontend/components/history/MuseumBoard.tsx` (A)
- `concord-frontend/tests/history-museum.test.tsx` (A)
- `docs/lens-dossiers/history.md` (A)
- `server/domains/history.js` (M)
- `server/tests/history-museum-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/history-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## History — Museum Timeline (Tier 3) DONE local
- Branch `local/history-held-20261224`, head `b7538d6ca9152cda4a92834d37e813ab6a53daf3`, base/main `8b5226fda446e90a476074b10e2d14b4ab735aab` (main moved during build: PR #3384 visitor screens/icons, 102 files incl. `lib/api/client.ts` and one responsive class on the old History masthead; History commit `07fe82e31` on `d6f8dc82f` cherry-picked onto latest main, sole conflict was that masthead class on an element the redesign removes — rooms wrap, 390 re-proven; server+frontend tests and exact-final walk rerun on new base). Local only, no push/PR/merge/deploy.
- 6 files: `server/domains/history.js` (+attached sources with recomputed rubric scores, sourceStatus unsourced/single-source/corroborated, dateDisputed+note, validated same-timeline causeIds, region alias, museum-board aggregate one count basis, event-to-atlas via existing Atlas dispatch, museum-export/import dedupe; sourceEvaluate basis cannot-prove; comparePeriods sharedFeatures Set→array wire fix), `server/tests/history-museum-honesty.test.js` (11 pins), `components/history/MuseumBoard.tsx`, history page thin shell (14 old panels unmounted, records preserved), `tests/history-museum.test.tsx` (3), dossier created. No shared menu/top/Home/manifest/hooks; no new font; money off.
- Approved Museum Timeline Ramaj 2026-12-22 18:15 ET. Rooms Timeline · Eras · Regions · Figures · Sources · Map · On this day once; limestone wall, parchment cards, bronze rules, serif era names, sole oxblood Add event with source (walk-verified rgb(109,20,32)), signature "An event card appears only with a source attached — disputed dates are labelled disputed", Wikipedia-starting-point honesty line. Concept inventions not reproduced: Atlas top bar/breadcrumb/EM avatar, duplicated/misaligned track labels and wrong-row events, duplicate cards, wrong Versailles citation, map/compare count contradictions, misaligned scrubber, illustrative counts as fact.
- Depth/honesty: source state on every card (unsourced labelled claim, single-source treat-with-care, disputed + note, corroborated at 2+); sources operator-entered or Wikipedia lookup/import only, title required, http(s) URL only, scores recomputed on save/import; reliability rubric basis cannot prove; counts reconcile timelines=published+draft, events=sourced+unsourced, sources=primary+secondary+other, region/figure-region sums, era memberships vs distinct when overlapping; cause links validated same-timeline, operator-recorded claims; map pins only recorded coordinates, located+unlocated=events, unlocated Atlas send refused no invented position; publish arm/confirm public snapshot, share base server-configured; Wikipedia/on-this-day sourced or plain unavailable; per-user isolation + cross-user refusal pinned; export provenance (snapshots excluded), import dedupe/never overwrite/wrong-kind refused. Walk-caught product fixes: silent form inheritance of place/coords/source author/date into next event (Atlas notes proved it) — reset clears them; comparePeriods sharedFeatures never reached UI (Set JSON {}) — array + wire pin; era memberships line added to Eras room; Sources/Map selection now selects timeline+event together.
- Ecosystem: Atlas counted transfer — located event → Atlas `museum` place with History provenance (event/date/timeline/recorded coords/disputed/sources), verified in receiving surface via places-list, second send deduped, one place. Docs/Education/Files link-only labelled not counted; export/import JSON verified.
- Proof exact-final on cherry-picked head/base: populated TEST walk **27/27** `museum70952321`, errors=[] — empty honest rooms once/no invented timelines/events/sources → sourced disputed single-source card + source line, sole oxblood → earlier/East Asia/Americas/unsourced events, tracks chronological, counts reconcile → second source corroborates, reliability words → cause→effect chain → overlapping eras 10 memberships across 5 distinct → compare periods durations/shared steam → regions aggregate → second timeline parallel compare span 1722–1900 → figures by region + link → sources aggregate/unsourced list → source check 81/100 cannot-prove/author yes → Wikipedia search/lookup sourced (live feed answered) → map 1 located + 6 unlocated schematic → Atlas send + dedupe + receiving verified → on-this-day 7/14 sourced entries → publish arm/confirm counts 2=1+1 share link → export content-verified (2 timelines/7 events/7 sources/2 figures/disputed+2-source event/provenance) → import deduped → dashboard aggregates → fresh-load true-390 new context every room overflow 0, desktop+mobile screenshots inspected → zero page errors. One mobile-login navigation race in harness fixed (recheck /api/auth/me before retry goto); exact-final rerun above.
- Tests on new base: server **109/109**, 29 suites (museum honesty 11 pins, domain parity, full-build, import/map-points, timeline parity, depth behavior + figures); frontend **3/3** new board suite; ESLint touched 0 errors/1 warning (set-state-in-effect load pattern); full typecheck not claimed.
- Held/unsurfaced: manifest/Home/concept binary; cards grid under tracks not hanging from continuous rail at exact year positions, numeric date-range no drag scrubber/zoom/pan; era strip proportional within shown span not continuous scale (overlaps/gaps), exact ranges/counts in text; schematic lon/lat map no tiles/coastlines/clustering; rubric triage not proof, no independent citation verification beyond title/URL shape; cause links no strength/timelag/evidence fields; Wikipedia feed-dependent, unavailable plain; public embed/public-get UI unsurfaced, share base may not resolve locally; board publish-stale flag is event-count based (signature check lives in publish-status macro, copy does not overclaim); media upload/manager unmounted beyond stored references; DTU feed ingest unsurfaced (On this day reads without writing); timelineBuild/causeEffect/individual reads superseded named in footer/dossier; Docs/Education/Files link-only. Evidence `~/workspace/history-build/` screenshots 00 side-by-side + 01–10 + concept + export-download.json, CONCEPT-CRITIQUE.md, walk.mjs, walk.log, pins-first/server/frontend/eslint logs. Not ready until push choice after Home/stack clears, Ramaj merge/deploy, independent live second walk desktop + fresh 390.
- Count basis 50 builds incl Restaurant: **34 of 50 done, 16 remaining**. Next: **AR**. Quality checkpoint 7 due after Observe, before Telecom.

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

Title: `History: Museum Timeline (held redesign, money off)`

Body outline:
- One app: History redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
