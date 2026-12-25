# Handoff — Agriculture · Field Rows (`redesign/agriculture`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Agriculture
- GitHub branch: `redesign/agriculture` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `1e0a101cdccd08091a009c40ed9a1ac7c6a8375c`
- Base main: `8ad5588d22bdfac2f1eecb3b4f28bd99c5479576`
- Approved look: `~/workspace/lens-redesign/agriculture/APPROVED-LOOK.md`
- Concept picture: `concept-fieldrows.webp` in `~/workspace/lens-redesign/agriculture/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/agriculture-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/agriculture/page.tsx` (M)
- `concord-frontend/components/agriculture/FieldRows.tsx` (A)
- `concord-frontend/tests/agriculture-fieldrows.test.tsx` (A)
- `concord-frontend/tests/agriculture-lens-states.test.tsx` (M)
- `docs/lens-dossiers/agriculture.md` (A)
- `server/domains/agriculture.js` (M)
- `server/tests/agriculture-fieldrows-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/agriculture-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Agriculture — Field Rows (Tier 3) DONE local
- Branch `local/agriculture-held-20261224`, head `1e0a101cdccd08091a009c40ed9a1ac7c6a8375c`, base/main `8ad5588d22bdfac2f1eecb3b4f28bd99c5479576` ls-remote verified unmoved before commit. Local only, no push/PR. 7 files: `server/domains/agriculture.js` (+fieldrows-board/export/import/calendar-work-order/delete-field cascade over 70-macro substrate; scout null-coords 0,0 bug fixed, field-update lat/lng set/clear/validate), `server/tests/agriculture-fieldrows-honesty.test.js` (10 pins), `components/agriculture/FieldRows.tsx`, agriculture page thin shell (Farm Desk Ops/Ops Center/FieldView/Plans/Scout panels unmounted, records preserved), `tests/agriculture-fieldrows.test.tsx` (3), `tests/agriculture-lens-states.test.tsx` rewritten four-state page contract, dossier created (none existed). No shared menu/top/Home/manifest/hooks; no new font.
- Approved Field Rows Ramaj 2026-12-22 18:02 ET. Rooms Fields · Crops · Livestock · Equipment · Water · Harvest · Certifications · Map once; aerial schematic hero (crop-row stripes, selected field tractor-orange outline, one dashed line per logged pass, verbatim caption), left aggregate/search/+N more/Needs attention/group counts, right selected field sole orange Log a pass + weather/spray + prescription + yield estimate/trial compare. Concept satellite photo + Sentinel-2 NDVI legend deliberately NOT reproduced: substrate proxy is Open-Meteo weather-driver modelled, hero labelled schematic not satellite/surveyed. Metric locale, Willow Creek/JM/invented fields/dates/Met Office/duplicate Review prescription/status dots not reproduced; US units with conversions stated.
- Depth/honesty: domain vs generic artifact bases separate never summed, legacy Field/FarmEquipment listed with basis warning; pass lines only logged planting/harvest (work order/draft prescription draw none, pinned+walked); prescription draft≠approved≠nitrogen-applied, no rate recommended, tank-mix compatibility never inferred from count; equipment fuel/DEF/speed unknown until recorded update/import (invented 100% defaults stripped on board, pinned), updates labelled manual/imported never live; greenness proxy relabelled modelled not NDVI with formula; weather/spray Open-Meteo sourced-or-plain, soil moisture modelled 0–1cm not sensor, spray thresholds stated label governs; yield estimate band+soil+recorded-history basis not guarantee; soil grid plan vs lab records distinct, range comparison not prescription; pest possible keyword matches not diagnosis, no chemical instruction surfaced; bins capacity/inventory refusals, yield map only supplied points empty ground no cell, harvest ticket = system record id; costs/profit scenario price typed by operator record-only money off; certifications records not verification; livestock head sum floor when counts missing, vet records not advice; water running state never claimed, estimate joins forecast or days not-computed no assumed temp (walk caught wrong result shape, fixed); field delete cascades child domain records named counts; export domain-only scope/provenance, import natural-key dedupe + field remap + orphan skip.
- Proof exact-final populated TEST walk **24/24** `rows37126009` after second polish (pass-line separation, single-field hero fill, zone band labels, mobile caption): empty honest rooms once/no inventions → field 42ac coords sole Log a pass → zone coverage basis + scout → prescription draft→approve, nitrogen 90/180 applied remaining 90 → planting+harvest passes 2 lines → weather sourced-or-plain modelled soil moisture → spray modelled basis → greenness proxy not satellite → soil grid + lab averages → work order Calendar verified events-search 1 hit after two sends deduped → cost scenario $29,820 arithmetic → crop record + 2 trial entries + pest boundary → trial compare 181.0 avg + yield estimate history blend → livestock 86 head → equipment no-telemetry→fuel 63% recorded + tank mix unchecked → water system + estimate basis → bins 2,500→2,000 refusal over-capacity + yield map 172.7 avg → certification not verification → map pass lines/coords/feed sourced-or-empty → export download content-verified → import own export 0 added deduped → fresh-load true-390 every room overflow 0 screenshot inspected → zero page errors.
- Tests: server **150/150** across 10 agriculture suites (10 new pins); frontend **33/33** across 10 agriculture suites (3 new + lens-states rewritten + 003/007/012/a11y/fieldview/keep/negative-coords/remainder); ESLint touched 0 errors/1 warning; targeted tsc grep clean, full typecheck not claimed.
- Held/unbuilt: manifest/Home label, concept binary for PR, geographic tile placement (schematic only, coordinates listed), domain/generic store unification migration decision, old panels unmounted records preserved, rotationPlan/yieldAnalysis/equipmentDue/analyze unsurfaced named in dossier, Forecast/Atlas/Accounting/Files link-only labelled. Calendar counted (populated, verified, deduped, provenance in event text); export download verified + import deduped.
- Evidence: `~/workspace/agriculture-build/screenshots/00-concept-vs-build.png` + 01–07 + concept + export-download.json, `CONCEPT-CRITIQUE.md`, `walk.mjs`, `walk-final.log`, `server-tests.log`, `frontend-tests.log`.
- Count basis 50 incl. Restaurant: done 27, remaining 23 of 50 (Tier 1: 0, Tier 3: 23), next Aviation. Quality checkpoint 6 after Eco, before Sim. Not ready: later push choice after Home/stack, Ramaj merge/deploy, independent live second walk desktop + fresh 390.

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

Title: `Agriculture: Field Rows (held redesign, money off)`

Body outline:
- One app: Agriculture redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
