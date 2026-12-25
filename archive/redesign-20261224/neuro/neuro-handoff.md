# Handoff — Neuro · The Signal Bench (`redesign/neuro`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Neuro
- GitHub branch: `redesign/neuro` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `8babdbd8816cebbe9573e98f13fcdc8150a3250d`
- Base main: `8b5226fda446e90a476074b10e2d14b4ab735aab`
- Approved look: `~/workspace/lens-redesign/neuro/APPROVED-LOOK.md`
- Concept picture: `concept-signalbench.webp` in `~/workspace/lens-redesign/neuro/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/neuro-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/neuro/page.tsx` (M)
- `concord-frontend/components/neuro/SignalBenchBoard.tsx` (A)
- `concord-frontend/tests/neuro-signalbench-board.test.tsx` (A)
- `docs/lens-dossiers/neuro.md` (M)
- `server/domains/neuro.js` (M)
- `server/tests/neuro-signalbench-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/neuro-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Neuro — The Signal Bench (Tier 3) DONE local
- Branch `local/neuro-held-20261224`, head `8babdbd8816cebbe9573e98f13fcdc8150a3250d`, base/main `8b5226fda446e90a476074b10e2d14b4ab735aab` (ls-remote verified before commit; main unmoved). Local only, no push/PR/merge/deploy; branch-handoff pass deferred until queue done per Ramaj 2026-12-24 14:01 ET.
- 6 files: `server/domains/neuro.js` (+bench-board/teaching-signal/compare-traces/experiment-save/delete/experiment-to-docs/bench-export/import, basis on frequencyAnalysis/connectivityAnalysis/statisticalTest, importSignal returns importedAt), `server/tests/neuro-signalbench-honesty.test.js` (10 pins, first 0/10), `components/neuro/SignalBenchBoard.tsx` (1,001 lines), neuro page thin shell (EegWorkbench preserved in Experiments, NeuroTrainPanel in Models, arXiv/PubMed/Wikipedia/NeuroFeed in Safety, DTU export in footer; NeuroActionPanel unmounted not deleted, macros wired; same per-user neuroLens recordings + new experiments bucket), `tests/neuro-signalbench-board.test.tsx` (4), dossier rewritten. No shared menu/top/Home/manifest/hooks; no new font; money off.
- Approved The Signal Bench Ramaj 2026-12-22 12:47 ET (room inside Lab; standalone route kept, placement held). Rooms Signals · Models · Experiments · Safety once; lab-coat white/borosilicate green-grey, sole flame-orange Run comparison, signature model vs measured never blended — shared baseline/axes, shaded "Difference to explain", DC offset named in statistics. Concept inventions not reproduced: breadcrumb/search/Simulated dropdown/avatar/duplicated chips, vertically offset traces making gap mostly DC offset, 9.8 Hz slider over ~1.3 Hz trace + amplitude matching neither trace (sliders drive model exactly, walk 6 Hz/15 µV = 12.0 cycles peak 15), axis past window end (window/axis/scrubber clamp to samples), Pause beside Play (one transport), "sensor · recorded in Lab" connected-hardware claim (measured = labelled teaching example or imported recording name/channel/import timestamp).
- Depth/honesty: teaching examples deterministic labelled simulated (resting/attention harmonic/sleep modulation, peak = amplitude slider, repeat-equal pinned); compare sample-by-sample RMS/mean/max/correlation over stated window, measured mean names DC offset (imported Cz mean 2 µV, correlation 1), missing recording/bad channel refused; experiment save refused without comparison, identical save deduped, delete arm/confirm; frequency FFT/Hanning band shares peak/dominant with basis (association words + ratio indices teaching heuristics, not diagnosis/health); connectivity Pearson+lag basis correlation-not-causation (imported pairs or labelled teaching pair); Welch basis assumptions supplied-numbers-only; ERP/topo/preprocess/epoch/time-frequency/source preserved in workbench as latency-label/interpolation/coarse estimates; trainer real-with-dataset vs labelled projection; safety checklist reading-aid records nothing, Healthcare referral; counts recordings/channels/events/experiments one basis; export experiments+recording metadata only no samples, import dedupe wrong-kind refused never fabricates recordings; isolation pinned. Walk-caught fixes: provenance chip showed raw recording id (stale closure → name/channel/import timestamp + importSignal importedAt), difference-label pill, basis behind disclosure, select truncation, readout compaction.
- Ecosystem: Docs counted transfer — saved experiment with label/changed/model+measured provenance/difference stats/teaching caveat/experiment id via existing dispatch, verified receiving page blocks, deduped by title. Lab/Analytics/Files/Healthcare link-only labelled not counted; export/import JSON verified.
- Proof exact-final populated TEST walk **20/20** `bench41671947`, errors=[] — empty honest rooms once/no fake sensor/counts zero → sliders exact preview → comparison gap/stats/basis disclosure/Save unlocks → playhead scrub one transport → save + duplicate dedupe → frequency basis → connectivity teaching pair → Welch assumptions → simulated recording import 2ch/500/1event labelled → imported Cz offset named → second experiment → rename persists → Docs send+dedupe+receiving verified → export metadata-only no samples → import deduped counts reconcile → Safety 4/4 + Healthcare + references → delete arm/confirm final counts → fresh-load true-390 new context all 4 rooms overflow 0, desktop+mobile screenshots inspected → zero page errors.
- Tests: server **65/65**, 21 suites (signal-bench honesty 10, domain parity, lens macros, epoch-window, import-timebase, rename-recording, waveform-window-truth); frontend **25/25**, 6 files (board 4 + build-slices + ERP honesty + lens-states + stale-strips + wiki-label); ESLint touched 0 errors/1 warning (load effect); full typecheck not claimed.
- Held/unsurfaced: Lab-room placement/manifest/Home/concept binary; NeuroActionPanel deletion owed after import check; preserved workbench/trainer dark panels re-skin held; research panels external-answer second walk owed; no sensor integration exists or is claimed; bench export excludes raw samples by design (re-import recordings from files). Evidence `~/workspace/neuro-build/` screenshots 00 side-by-side + 01–09 + concept + export.json, CONCEPT-CRITIQUE.md, walk.mjs/log, pins/server/frontend/eslint logs. Not ready until push choice after Home/stack clears, Ramaj merge/deploy, independent live second walk desktop + fresh 390.
- Count basis 50 builds incl Restaurant: **41 of 50 done, 9 remaining**. Next: **Welding**, after quality checkpoint 8.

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

Title: `Neuro: The Signal Bench (held redesign, money off)`

Body outline:
- One app: Neuro redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
