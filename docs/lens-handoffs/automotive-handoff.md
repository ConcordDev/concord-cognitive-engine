# Handoff — Automotive · The Glovebox (`redesign/automotive`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until maintainer merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Record only.

- Lens: Automotive
- GitHub branch: `redesign/automotive` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `dd27b6507b64293fac49f2d479e0e7c55cb2f0bb`
- Base main: `1cabdedf5aed7d430184972efdde8999b6c49cfc`
- Approved look: `~/workspace/lens-redesign/automotive/APPROVED-LOOK.md`
- Concept picture: `concept-glovebox.webp` in `~/workspace/lens-redesign/automotive/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/automotive-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/automotive/page.tsx` (M)
- `concord-frontend/components/automotive/Glovebox.tsx` (A)
- `concord-frontend/tests/automotive-glovebox.test.tsx` (A)
- `concord-frontend/tests/components/AutomotiveUpcomingRenewals.test.tsx` (M)
- `docs/lens-dossiers/automotive.md` (A)
- `server/domains/automotive.js` (M)
- `server/tests/automotive-glovebox-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/automotive-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Automotive — The Glovebox (Tier 1) DONE local
- Branch `local/automotive-held-20261224`, head `dd27b6507b64293fac49f2d479e0e7c55cb2f0bb`, base/main `1cabdedf5aed7d430184972efdde8999b6c49cfc` (ls-remote verified before commit, unmoved). Local only, no push/PR.
- 7 files: `server/domains/automotive.js` (+glove-board/settings/export/import/calendar beside existing vehicles/fuel/service/schedule/expenses/trips/documents/renewals/obd/attachments/shops/appointments/diagnosticLookup/vin-decode/recall-lookup/maintenanceSchedule/repairEstimate/cost-of-ownership), `server/tests/automotive-glovebox-honesty.test.js`, automotive page thin shell (old GarageSection/AdvancedToolsPanel/VinDecoder/FuelRepairPanel/VehicleHistory/AutomotiveActionPanel unmounted do-not-rewire), `components/automotive/Glovebox.tsx`, `tests/automotive-glovebox.test.tsx`, `tests/components/AutomotiveUpcomingRenewals.test.tsx` (page contract rewritten renewals-upcoming widget → glove-board paperwork rail, intent preserved), dossier created 8 sections. No shared menu/top/Home/manifest/hooks; no new font.
- Approved: Glovebox maintainer 2026-12-22 17:43 ET. Rooms Garage · Fuel & Charge · Service · Paperwork · Money · Light on · VIN check once; dove-grey dashboard plastic/chrome latch/vinyl sleeve/manual booklet/thermal receipts/sticker, washer-blue sole action. Own record not live link; derived odometer = max reading, out-of-order flagged never reordered; sticker only from recorded service + schedule interval, basis stated; overdue server-derived vs explicit today; economy full-tank pairs only (partial excluded counted) / logged charge sessions only, no charge %/range/telemetry; paperwork unified documents+renewals days-left from stated expiry, expired first, cover not verified, policy masked; money operator currency blank-until-set, categories sum to total, fuel/service mirrors labelled + delete with source, compare no winner, TCO stated values + months-since-added-to-Concord basis; DTC SAE J2012 reference not diagnosis, cost range not quote, unknown generic labelled; OBD dongle timestamped not live; repair estimate stated numbers only (macro 8% tax/recommendation unsurfaced); shops own list, Nominatim sourced or plain unavailable, appointments record-only shop-not-confirmed; VIN NHTSA vPIC + recalls sourced/checked or plain unavailable (raw upstream never surfaces), decode-only no title/finance/write-off claim, VIN masked on board, export provenance warns VINs/plates/policy private.
- Proof: exact-final populated TEST walk 29/29 after second polish (`glove05763892`: empty glovebox → currency USD → Hatch+City EV search exact/VIN masked → fills full/full/partial economy 30 basis → EV charges 4 mi/kWh footer 22/45/USD92.50 → trips 65/40 → brake+oil services/schedules brake overdue oil due 46,500 → Calendar confirmed+deduped → reference intervals services[] no due claim → out-of-order flagged + delete re-derives sticker → paperwork expired-23/in-17 + Calendar deduped + attachment link-only → money USD272.50 categories reconcile → TCO operating 259 + depreciation 4000 = 4259 → DTC P0300 + unknown generic → OBD 2 stored → estimate 80+150=230 → geocode sourced-or-unavailable → shop/appointment record-only Calendar deduped completed → VIN/recall sourced-or-unavailable → export content-verified 2 vehicles → import dedupe 0/2); fresh-load true-390 every room overflow 0; server 88/88 across 5 automotive suites (5 new pins); frontend 32/32 (5 new + 3 renewals contract + 24 existing unmounted-panel suites); ESLint touched 0 errors/56 warnings (55 after unused-import removal, glovebox suite rerun 5/5); zero page errors; full typecheck not claimed.
- Walk/critique fixes: maintenanceSchedule real shape `services[]` (was rendering nothing) + modulo due-now claim stripped; VIN/recall/geocode plain-unavailable mapping; recall `nhtsaId` field; thermal receipts re-set + sticker-overlap padding. Concept nits not reproduced: UK locale/MOT/£/Alex/Maple/brand logos, 78% telemetry, out-of-order timeline, disagreeing fuel footer, VIN result on empty field, duplicate search, green tick.
- Held/unbuilt: manifest/Home pass, concept binary for PR, predictive due-dates, generic fuelEfficiency calculator, NHTSA feed ingest, live OBD streaming, title/finance/write-off history, booking/paying shops, maps, compare-vehicles macro (board compare instead), shops/appointments export-not-import, legacy USD dashboard summary unsurfaced, odometer-correct/delete native prompt/confirm. Atlas/Wallet link-only labelled; Calendar + Files counted.
- Evidence: `~/workspace/automotive-build/screenshots/00-concept-vs-build.png` + 01–10 + concept, `CONCEPT-CRITIQUE.md`, `walk.mjs`, `walk-final.log`, `export-download.json`.
- Count basis 50 incl. Restaurant: done 12, remaining 38 of 50 (Tier 1: 5, Tier 3: 33), next Education Register. Quality checkpoint 3 after Automotive/Education/Affect/App Maker/Game Design, before Agents. Not ready: later push choice after Home/stack, maintainer merge/deploy, independent live second walk desktop + fresh 390.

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

Title: `Automotive: The Glovebox (held redesign, record only)`

Body outline:
- One app: Automotive redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
