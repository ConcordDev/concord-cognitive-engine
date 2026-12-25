# Handoff — Welding · The Weld Card (`redesign/welding`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Welding
- GitHub branch: `redesign/welding` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `b1886a10031bba05173bb4e4eb39f71096836e19`
- Base main: `8b5226fda446e90a476074b10e2d14b4ab735aab`
- Approved look: `~/workspace/lens-redesign/welding/APPROVED-LOOK.md`
- Concept picture: `concept-weldcard.webp` in `~/workspace/lens-redesign/welding/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/welding-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/welding/page.tsx` (M)
- `concord-frontend/components/welding/WeldCardBoard.tsx` (A)
- `concord-frontend/tests/welding-weldcard-board.test.tsx` (A)
- `docs/lens-dossiers/welding.md` (M)
- `server/domains/welding.js` (M)
- `server/tests/welding-weldcard-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/welding-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Welding — The Weld Card (Tier 3) DONE local
- Branch `local/welding-held-20261224`, head `b1886a10031bba05173bb4e4eb39f71096836e19`, base/main `8b5226fda446e90a476074b10e2d14b4ab735aab` (ls-remote verified before commit; main unmoved). Local only, no push/PR/merge/deploy; branch-handoff pass deferred until queue done per Ramaj 2026-12-24 14:01 ET.
- 6 files: `server/domains/welding.js` (+card-board/settings-table/card-create/consumable-update/safety-confirm/pass-record/card-inspection/card-delete/card-to-docs/card-export/import, basis on jointStrength/rodSelection/heatInput/inspectionChecklist/code-search), `server/tests/welding-weldcard-honesty.test.js` (10 pins, first 0/10), `components/welding/WeldCardBoard.tsx` (~1,020 lines), welding page thin shell (WeldingOperations preserved Process, WelderProcedures Settings, WeldingFeed Safety behind community slot, DTU export footer; same per-user weldingLens records + new cards bucket), `tests/welding-weldcard-board.test.tsx` (4), dossier rewritten. No shared menu/top/Home/manifest/hooks; no new font; money record-only, portal-pay refusal intact, Marketplace buying off.
- Approved The Weld Card Ramaj 2026-12-22 12:48 ET (room inside Trades; standalone route kept, placement held). Rooms Process · Settings · Joints · Safety · Inspect once; blueprint hero, sole amber Confirm safety checklist, signature Start locked until safety confirmed AND needed consumables in kit, passes root→fill→cap, stamp only after recorded cap. Concept inventions not reproduced: Bracket Assembly breadcrumb/JM avatar, "5 of 6" beside 7 items (count derives from 7-item state), 10 m clear-area distance (per site rules), "From sourced table" illustrative settings (named in-repo starting-point table v1, not sourced standard/not qualified procedure, windows + units, check manual/WPS), duplicate callout/pass numbering, prep/finished photos of different joints (labelled diagram of same joint), good-bead ticked + inspection before pass (reference-only, server refuses pre-pass), consumable Need not gating Start (locks server-side, named), "stored on your computer" photo copy (URL records, no local claim).
- Depth/honesty: card create dedupe open identical, job link must exist, throat leg×0.707 (butt = thickness); safety incomplete refused naming outstanding, attestation name/time, counts agree; pass gates safety/consumables/sequence, stamp basis logs-passes-not-code; inspection verdict computed visual-only basis; settings computed process/material/thickness with windows, invalid refused; filler/strength/heat/preheat/filler-mass/cost formulas+assumptions stated, cost operator rates not quote; code paraphrase basis verify current edition; WPS approver = actual actor, cert expiry/continuity standing, portal approval capability + payment refusal preserved; counts cards/welded/passes/jobs/estimates/invoices/WPS/PQR/certs/inspections/photos one basis; export cards-only no portal tokens/money records, import dedupe wrong-kind refused; isolation pinned. Screenshot/walk-caught fixes: hero-first once card exists, callout wrap, compact basis, duplicate lock line, template-brace compile error caught by board test pre-rerun.
- Ecosystem: Docs counted transfer — card with joint/settings caveat/safety attestation/passes/stamp/inspection/provenance via existing dispatch, verified receiving blocks, deduped by title. ConKay/Marketplace/Calendar/Files/Trades link-only labelled not counted; export/import JSON verified.
- Proof exact-final populated TEST walk **17/17** `weld60034298`, errors=[] — empty rooms once/banner/settings window/stamp outline → card create need/locked → duplicate dedupe → safety 7/7 attestation locked on named consumables → in-kit unlock → root/fill/cap stamp only after cap → filler + operations preserved → theoretical strength → heat efficiency → preheat/filler/cost → code paraphrase → inspection verdict pass → Docs send+dedupe+receiving verified → export no tokens → import deduped counts → fresh-load true-390 all 5 rooms overflow 0, desktop+mobile inspected → zero page errors.
- Tests: server **75/75**, 22 suites (weld-card honesty 10, 009 tools, 011 invoice lines, build slices, domain parity, lens macros); frontend **15/15**, 7 files (board 4 + 009/011/012/build-slices/cert-dates/PQR; board 4/4 rerun after final polish, full log preserved); ESLint 0 errors/2 warnings (load effects); full typecheck not claimed.
- Held/unsurfaced: Trades-room placement/manifest/Home/concept binary; no sourced settings standard/WPS import (named future work); flat cross-section not isometric, 45° guide not measured; preserved panels dark re-skin held; community feed external-answer second walk owed; bead photos URL records on jobs. Evidence `~/workspace/welding-build/` screenshots 00 side-by-side + 01–10 + concept + export.json, CONCEPT-CRITIQUE.md, walk.mjs/log, pins/server/frontend/eslint logs. Not ready until push choice after Home/stack clears, Ramaj merge/deploy, independent live second walk desktop + fresh 390.
- Count basis 50 builds incl Restaurant: **42 of 50 done, 8 remaining**. Next: **Lock**. Quality checkpoint 9 due after Expedition, before Ledger.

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

Title: `Welding: The Weld Card (held redesign, money off)`

Body outline:
- One app: Welding redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
