# Handoff — Telecom · Coverage Hills (`redesign/telecom`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Telecom
- GitHub branch: `redesign/telecom` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `310884b6289ac6a149cb8172214c54d34e5adc97`
- Base main: `8b5226fda446e90a476074b10e2d14b4ab735aab`
- Approved look: `~/workspace/lens-redesign/telecom/APPROVED-LOOK.md`
- Concept picture: `concept-coveragehills.webp` in `~/workspace/lens-redesign/telecom/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/telecom-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/telecommunications/page.tsx` (M)
- `concord-frontend/components/telecommunications/CoverageHillsBoard.tsx` (A)
- `concord-frontend/tests/telecommunications-coveragehills.test.tsx` (A)
- `concord-frontend/tests/telecommunications-lens-states.test.tsx` (M)
- `docs/lens-dossiers/telecommunications.md` (A)
- `server/domains/telecommunications.js` (M)
- `server/tests/telecommunications-coveragehills-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/telecom-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Telecom — Coverage Hills (Tier 3) DONE local
- Branch `local/telecom-held-20261224`, head recorded below, base/main `8b5226fda446e90a476074b10e2d14b4ab735aab` (ls-remote verified before build and before commit; main unmoved). Local only, no push/PR/merge/deploy; branch-handoff pass deferred until queue done per Ramaj 2026-12-24 14:01 ET.
- 7 files: `server/domains/telecommunications.js` (+hills-board aggregate one count basis, predictedCell shared chain, tower-to-atlas dedupe, hills-export/import, basis fields on propagation/interference/spectrumPlan/slaReport/driveTestValidate/signalQuality/capacityProjection/topology, decommissioned excluded from propagation/interference/validation), `server/tests/telecommunications-coveragehills-honesty.test.js` (10 pins), `components/telecommunications/CoverageHillsBoard.tsx`, telecommunications page thin shell (RFPlanner/action panel/repos/NorthStar/LiveIndicator/Realtime unmounted not deleted, records preserved), `tests/telecommunications-coveragehills.test.tsx` (2), rewritten `tests/telecommunications-lens-states.test.tsx` (3), dossier created. No shared menu/top/Home/manifest/hooks; no new font; money off (cost-per-line operator-stated arithmetic only).
- Approved Coverage Hills Ramaj 2026-12-22 18:20 ET. Rooms Coverage · Towers · Capacity · Signal · Spectrum · Topology · Outages once; daylight sage/stone, sole sky-blue Run coverage model (walk-verified rgb(29,78,216)), signature "A coverage ring appears only from a saved tower and model — predicted coverage is labelled predicted, measured is labelled measured", honesty "Predicted coverage is a model, not a guarantee — validate with drive-test measurements". Concept inventions not reproduced: North Valley/Millbrook/Ridgeview/AR avatar/Hillside v2.4/saved-ago/SLA 99.2%/ETAs/figures, selected blue fill as signal (blue dashed outline = selection), solid rings under hatched legend (every ring hatched predicted, measured solid dots with import dates), undated last-drive-test, Fault 4 vs 2-in-valley ambiguity (fault = open outage site matches tower name, reconciles), dot-only status.
- Depth/honesty: towers CRUD with recorded coords/height/power/gain/freq/terrain/status/backhaul/sectors, counts towers=active+planned+maintenance+decommissioned; COST-231 Hata stated assumptions, ring fill encodes status not edge quality (edge is sensitivity+fade by construction), summed area overlaps double-count stated, planned ring labelled planned, decommissioned no ring; interference overlap geometry + crude C/I basis + co-channel recommendation; spectrum overlap refused named, plan gaps/guard violations/span utilisation, licences not regulator-verified; capacity missing inputs not_recorded, used+available both shown; projection stated-assumption scenario breach/recommended; cost 60-month amortisation basis, breakeven only on positive monthly net, unverified operator figures; signal MOS formula estimate missing-input unavailable; drive-test import skipped counted, measured import-date source, validation best-server measured-vs-predicted RMSE/grade/calibration; topology hubs from recorded backhaul, assumed demand/latency basis, satellite links incl. hub uplinks; outages backdated start stated, fault marking, SLA recorded-outage availability summed/overlap-double-count basis, open accruing named, MTTR resolved only; export records-only provenance rings recompute, import dedupe/never overwrite/overlap-skip named; isolation pinned. Walk-caught fixes: propagation/interference/validation included decommissioned tower vs board 3 rings (excluded everywhere), edge-quality fill always fair (status fill + legend), planned/decommissioned save stole selection (active only), label overlap/halo + legend clip, cost margin JSX spacing, satellite count label.
- Ecosystem: Atlas counted transfer — tower site with predicted-range provenance via existing dispatch, verified in Atlas places-list (coords + notes), deduped second send. Observe/Files/Accounting link-only labelled; export/import JSON verified.
- Proof exact-final populated TEST walk **22/22** `hills43150254`, errors=[] — empty honest rooms once/no rings/inventions → 4 towers UI counts by status decommissioned no ring → coverage 3 predicted rings labelled selected card sole blue model basis → interference co-channel overlap zone crude C/I → spectrum allocate/overlap refused/plan 1 MHz gap guard violation → capacity missing then used 6 Gbps available 1 Mbps headroom 40% → projection breach month 10 recommended 15.3 Gbps → cost 3/margin 42 (93%)/breakeven 2mo → signal MOS unavailable without BER then 3.7 estimate → drive-test 2 measured imported/validation RMSE grade best server → topology 3 hubs assumed 6.8 Gbps → outages 10h+2h fault marking agrees → SLA 98.33% breached ~11.3h open accruing MTTR 10h → resolve fault clears → Atlas send+dedupe+receiving verified → export verified 4/2/2/2 → import deduped → final coverage aggregate → fresh-load true-390 new context all 7 rooms overflow 0, desktop+mobile screenshots inspected → zero page errors. Exact-final rerun after map label/contour polish.
- Tests: server **90/90**, 24 suites (coverage-hills honesty 10 pins, domain parity, lens macros); frontend **11/11**, 5 files (board 2 + lens-states 3 + old RFPlanner/action-panel 6); ESLint touched 0 errors/1 warning (set-state-in-effect load); full typecheck not claimed.
- Held/unsurfaced: manifest/Home/concept binary; schematic terrain not tiles/survey, low-band planned ring truthfully dominates scale; no sector azimuth/terrain-profile/clutter; C/I crude; calculators stated-input only, MOS estimate, cost unverified; spectrum licences unverified, forced overlap macro-only not sent by board; SLA recorded not probe; topology assumptions; drive-test structured entry no CSV parser, source date is import date; legacy coverageMap superseded named; old panel files deletion owed after import check. Evidence `~/workspace/telecom-build/` screenshots 00 side-by-side + 01–12 + concept + export-download.json, CONCEPT-CRITIQUE.md, walk.mjs, walk.log, pins-first/server/frontend/eslint logs. Not ready until push choice after Home/stack clears, Ramaj merge/deploy, independent live second walk desktop + fresh 390.
- Count basis 50 builds incl Restaurant: **37 of 50 done, 13 remaining**. Next: **Atlas**. Quality checkpoint 8 due after Neuro, before Welding.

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

Title: `Telecom: Coverage Hills (held redesign, money off)`

Body outline:
- One app: Telecom redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
