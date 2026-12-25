# Handoff — Strategic Adds · The Drawing Board (`redesign/strategic-adds`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Strategic Adds
- GitHub branch: `redesign/strategic-adds` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `0b78c29d0c31985a7d80462d41da8760bc7ff6a9`
- Base main: `8b5226fda446e90a476074b10e2d14b4ab735aab`
- Approved look: `~/workspace/lens-redesign/strategic-adds/APPROVED-LOOK.md`
- Concept picture: `concept-drawingboard.webp` in `~/workspace/lens-redesign/strategic-adds/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/strategic-adds-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/strategic-adds/page.tsx` (M)
- `concord-frontend/components/strategic-adds/DrawingBoardBoard.tsx` (A)
- `concord-frontend/tests/strategic-adds-drawing-board.test.tsx` (A)
- `concord-frontend/tests/strategic-adds-page.test.tsx` (M)
- `docs/lens-dossiers/strategic-adds.md` (M)
- `server/domains/index.js` (M)
- `server/domains/strategic-adds.js` (A)
- `server/tests/strategic-adds-drawing-board-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/strategic-adds-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Strategic Adds — The Drawing Board (2026-12-24)
- Branch `local/strategic-adds-held-20261224`, head `0b78c29d0c31985a7d80462d41da8760bc7ff6a9`, base/main `8b5226fda446e90a476074b10e2d14b4ab735aab` (ls-remote rechecked before commit, unmoved). Local only, no push/PR/merge/deploy; branch-handoff pass deferred until queue done per Ramaj 2026-12-24 14:01 ET.
- Approved The Drawing Board Ramaj 2026-12-22 12:54 ET. Rooms Proposals · Impact · Cost · Roadmap · Decisions. 8 files: strategic-adds page thin shell (room hotkeys 1–5, DepthBadge/CrossLensRecents preserved, eight track panels preserved mounted below lanes with wrapping selector), `DrawingBoardBoard.tsx` 1,014 lines, board test (3), page test updated (rooms + eight tracks + Track 7 graph assertions preserved), new `server/domains/strategic-adds.js` (no proposal substrate existed), `server/domains/index.js` +2 lines registration (minimal shared-hook exception, named), honesty test (10 pins, pins-first red on missing domain), dossier rewritten 8 sections. No shared menu/top/Home/manifest; no new font; money off.
- Substrate: per-user proposals with stage lifecycle guards server-side (proposed→costing→ready requires impact+cost; approved only via recorded decision on Ready; building requires approve decision; defer stays Ready; decline off-lane, re-pin keeps decline on record). Macros board-summary/proposal-create/pin-existing-tracks (eight tracks once deduped, no estimates)/proposal-list oldest-first/proposal-update/proposal-note/decision-record/proposal-delete/board-export/import/proposal-to-docs. Preserved tracks: DataControlsPanel+ConnectorCatalog, FocusToolkit, SrsWorkbench, SeismicHazardPanel+FireIncidents, BlsSeriesExplorer+BlsWageForecast, ClaimVerificationPanel+FactGroundingWorkbench, ContactPreferenceGraph, DX/integrations links+DevToolingPulse. Unsurfaced named: no Council tally/Calendar sync/Analytics feed (link-only), no shared multi-user board substrate, preserved panel internals untouched.
- Honesty: header equation total = lane sum + declined; showing/filter/+N counts from same filtered query; selected card/pin/oldest annotation/rail one state; impact bars only with named estimator+date labelled "Estimate — labelled, not measured", unestimated honest blank; cost plain words "About 1 week · small" grammar pinned, costed-by+date, estimate not quote/bill; decision stamps attach to specific records, empty dashed state verbatim; progress operator-reported reporter+date; roadmap placement intention not date; concept inventions not reproduced (128/46/18/32/21/245, selection disagreement, showing mismatch, stamp beside empty state, Updated from 5 lenses, Scale 1:1, About 1 weeks).
- Ecosystem: Docs spec counted transfer — proposal with stage/roadmap/estimate label/cost label/decisions/progress/notes/provenance via existing dispatch, verified receiving page blocks (page-detail), deduped by title second send created nothing. Council/Calendar/Analytics link-only labelled not counted; export download content-verified (kind + 10 proposals + provenance), import own export deduped nothing overwritten.
- Proof exact-final populated TEST walk **17/17** `board54587128`, errors=[] — empty board rooms once counts reconcile no concept inventions → pin eight tracks blank estimates +4 more arithmetic → expand showing 8/8 → re-pin deduped → A costing/impact/cost About 1 week/ready → B ready, two ready oldest marker on A → search/chips counts reconcile → roadmap Now + pencil note → Review next selects oldest A, empty decision state → defer stamp stays Ready → approve stamp rationale/decider → building 40% operator-reported → decline B off-lane counts reconcile → Docs send+dedupe+receiving verified → export verified → import deduped → eight tracks reachable, contacts + go-live links → fresh-load true-390 all 5 rooms overflow 0, desktop+mobile inspected. Screenshot polish before exact-final: lanes 2-across → five across + 308px rail, header count beside title; rewalked exact-final.
- Tests: server **40/40**, 7 suites (drawing-board honesty 10 + all-domain-parity + all-export-provider); frontend **9/9**, 4 files (board 3 + page 1 + graph + ContactPreferenceGraph; board+page 4/4 rerun after polish, full log preserved); ESLint 0 errors/2 warnings (manifest held + load effect); full typecheck not claimed.
- Held/unsurfaced: manifest/Home (breadcrumb "Strategic Adds in HR", lensId not in LENS_MANIFESTS)/concept binary; preserved panels dark re-skin held; preserved-panel external feeds (hazard/BLS/dev pulse) live-answer second walk owed — walk verified reachability/contacts/go-live, not every feed; Council/Calendar/Analytics link-only; no shared board. Evidence `~/workspace/strategic-adds-build/` screenshots 00 side-by-side + 01–09 + concept + export.json, CONCEPT-CRITIQUE.md, walk.mjs/log, pins/server/frontend/eslint logs. Not ready until push choice after Home/stack clears, Ramaj merge/deploy, independent live second walk desktop + fresh 390.
- Count basis 50 builds incl Restaurant: **45 of 50 done, 5 remaining**. Next: **Expedition**. Quality checkpoint 9 due after Expedition, before Ledger.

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

Title: `Strategic Adds: The Drawing Board (held redesign, money off)`

Body outline:
- One app: Strategic Adds redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
