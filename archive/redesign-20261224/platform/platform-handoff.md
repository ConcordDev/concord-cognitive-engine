# Handoff — Platform · The Engine Room (`redesign/platform`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Platform
- GitHub branch: `redesign/platform` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `6c0a78a518d7084a780931a399af716a1f0ea8e3`
- Base main: `8b5226fda446e90a476074b10e2d14b4ab735aab`
- Approved look: `~/workspace/lens-redesign/platform/APPROVED-LOOK.md`
- Concept picture: `concept-engineroom.webp` in `~/workspace/lens-redesign/platform/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/platform-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/platform/page.tsx` (M)
- `concord-frontend/components/platform/EngineRoomBoard.tsx` (A)
- `concord-frontend/tests/platform-a11y-bundle.test.tsx` (M)
- `concord-frontend/tests/platform-engine-room-board.test.tsx` (A)
- `concord-frontend/tests/platform-view-restore.test.tsx` (M)
- `docs/lens-dossiers/platform.md` (M)
- `server/domains/platform.js` (M)
- `server/tests/platform-engine-room-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/platform-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Platform — The Engine Room (2026-12-24)
- Branch `local/platform-held-20261224`, head `6c0a78a518d7084a780931a399af716a1f0ea8e3`, base/main `8b5226fda446e90a476074b10e2d14b4ab735aab` (ls-remote rechecked before commit, unmoved). Local only, no push/PR/merge/deploy.
- Approved Ramaj 2026-12-22 12:51 ET. Rooms Health · Jobs · Storage · Limits · Incidents. 8 files: platform page thin shell (persisted room, legacy tab ids mapped, hotkeys 1–5), `EngineRoomBoard.tsx` 1,085 lines, board test, view-restore + a11y tests updated, domain, honesty test, dossier rewritten 8 sections. Preserved mounted: Nerve+Empirical (Health), Pipeline+Console (Jobs), Repos (Storage), Scope (Limits), Analysis+Events+Realtime (Incidents) — nothing dropped.
- Substrate: live `/api/status` + `/api/health` checks (uptime, brains enabled/total, database/postgres/redis/save-failures/heap, record counts) + per-user platform records (deployments/envs/domains/alerts/channels/audit/metrics). Server additions `engine-summary`, `incident-create/list/update`, `engine-export/import`, `engine-to-docs`; basis on SLA/capacity/timeline/dependency/metrics/alert-list/usage/deploy-create. Unsurfaced named: no runner/host/pager/disk-meter substrate; alert channel delivery not claimed; domain SSL not_managed; dx-platform separate untouched.
- Honesty: six gauges aggregated by group, needles generated from real ranges matching printed values, tick labels computed; freshness per-reading with check/sample/evaluation times, stale/no-data hatched labelled, failed checks show No reading never remembered values; summary names down brains/open incidents/firing alerts, no all-normal; deployments record-only everywhere, rollback only marks record; running/queued/failed job states not claimed; storage count on labelled display scale not capacity; quota plan model not a bill, no dollars owed shown, no Jan 1 reset; env values stripped before render, exports exclude env entirely and withhold env audit names + DNS verification values (pin caught both leaks, fixed); incidents operator records, firing alerts do not auto-open, resolved terminal.
- Ecosystem: Docs Engine Room snapshot counted transfer — counts + record-only/model/no-secrets caveats via existing dispatch, verified receiving blocks, deduped by title. Analytics/Docs runbook/Calendar link-only labelled not counted; export/import records content-verified/deduped, wrong kind refused.
- Proof exact-final populated TEST walk **12/12** `engine7639250`, errors=[] — empty gauges brains 0/5 named → record release v1/v2 active/superseded → ingest cpu95 sample → alert cpu>90 evaluate firing snapshot basis → search reconciles → rollback mark moves record-only → storage domain unverified/env metadata → limits hobby model bars no dollars → incident open/watching/resolved note+audit → Docs send+dedupe+receiving verified → export withheld values → import deduped → health aggregate 1 active of 2 → fresh-load true-390 all 5 rooms overflow 0, desktop+mobile inspected.
- Tests: server **108/108**, 22 suites (engine-room honesty 10, first 0/10; parity/export/gate/001 forms+legs/viewer/sidecar/provider/budget/slot-pin); frontend **22/22**, 5 files (board 5 + view-restore/a11y/repos-restore/chrome); ESLint 0 errors/1 warning (load effect); full typecheck not claimed.
- Held/unsurfaced: manifest/Home/concept binary; no runner/host/pager/disk substrate; alert external delivery unproven; preserved panels dark re-skin held; Repos external-answer second walk owed. Evidence `~/workspace/platform-build/` screenshots 00 side-by-side + 01–08 + concept + export.json, CONCEPT-CRITIQUE.md, walk.mjs/log, pins/server/frontend/eslint logs. Not ready until push choice after Home/stack clears, Ramaj merge/deploy, independent live second walk desktop + fresh 390.
- Count basis 50 builds incl Restaurant: **44 of 50 done, 6 remaining**. Next: **Strategic Adds**. Quality checkpoint 9 due after Expedition, before Ledger.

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

Title: `Platform: The Engine Room (held redesign, money off)`

Body outline:
- One app: Platform redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
