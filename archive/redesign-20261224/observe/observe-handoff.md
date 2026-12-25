# Handoff — Observe · Signal Bench (`redesign/observe`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Observe
- GitHub branch: `redesign/observe` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `490b6bce8d2caed71abe2303ea7650adcd590dd7`
- Base main: `8b5226fda446e90a476074b10e2d14b4ab735aab`
- Approved look: `~/workspace/lens-redesign/observe/APPROVED-LOOK.md`
- Concept picture: `concept-signalbench.webp` in `~/workspace/lens-redesign/observe/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/observe-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/observe/page.tsx` (M)
- `concord-frontend/components/observe/SignalBenchBoard.tsx` (A)
- `concord-frontend/tests/observe-lens-states.test.tsx` (M)
- `concord-frontend/tests/observe-signalbench.test.tsx` (A)
- `docs/lens-dossiers/observe.md` (A)
- `server/domains/observe.js` (M)
- `server/tests/observe-signalbench-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/observe-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Observe — Signal Bench (Tier 3) DONE local
- Branch `local/observe-held-20261224`, head `490b6bce8d2caed71abe2303ea7650adcd590dd7`, base/main `8b5226fda446e90a476074b10e2d14b4ab735aab` (ls-remote verified before build and before commit; main unmoved). Local only, no push/PR/merge/deploy. Branch-handoff/push work deferred until after the full queue per Ramaj cadence correction 2026-12-24 14:01 ET.
- 7 files: `server/domains/observe.js` (+bench-board aggregate one count basis, persistent incidentOpen/incidentUpdate, sloSave/sloDelete with log-derived actual proxy, sloCheck remaining-budget fix + basis, monitorEvaluate draft-by-id fires nothing, service derivation stated rule, slowest child span, incident-to-docs dispatch dedupe, bench-export/import telemetry-excluded, synthetic refusal copy plain), `server/tests/observe-signalbench-honesty.test.js` (12 pins), `components/observe/SignalBenchBoard.tsx` (1,431 lines), observe page thin shell (old ObservePlatform/ActionPanel/Repos/NorthStar/LiveIndicator/Realtime panels unmounted not deleted, observer compose preserved in Reports room), `tests/observe-signalbench.test.tsx` (2), updated `tests/observe-lens-states.test.tsx` (3, envelope contract on Reports room), dossier created. No shared menu/top/Home/manifest/hooks; no new font; money off (Reports DTU record only, no royalty claim).
- Approved Signal Bench Ramaj 2026-12-22 18:18 ET. Rooms Overview · Metrics · Logs · Traces · Alerts · SLOs · Incidents · Synthetics · On-call · Reports once; dark bench, phosphor trace, sole amber primary, signature "An alert fires only when a monitor evaluation confirms it — a draft threshold fires nothing", freshness age from latest ingested point never faked live. Concept inventions not reproduced: masthead/OP avatar/environment/us-east-1/build, checkout Healthy beside critical firing + SEV-2 (one derived state: checkout Degraded 25% errors while SEV2 fires, payments Down, search/api-gateway Healthy), synthetic dots contradicting counts (same records), resolved-alert count 12 (no history substrate — firing/ok/no-data/draft reconcile, resolved unsurfaced named), invented services/trace/gateway ids.
- Depth/honesty: services derive from logs+spans stated rule, absence not health; monitor unevaluated=no-data, disabled=draft evaluated-by-name fires nothing, ghost=no-data; SLO actual log-success proxy with sample count, ghost actual unknown never healthy, calculator budget arithmetic basis stated-actual (99.9/99.94/30d ≈17m); synthetics SSRF-guarded real HTTP, unverifiable/private refused plainly, never-run pending uptime unknown, dots=counts records; paging webhook really POSTs, DM/email/SMS recorded not-delivered with reason never "notified", ack real timestamp; incidents persistent timeline investigating→monitoring→resolved; dashboards saved widget layouts over stored metrics; metric query empty buckets stay empty; log search DSL matched denominator + facets; trace waterfall recorded spans, service map derived; export config-only provenance, import dedupe/never overwrite/imported monitors unevaluated; isolation pinned. Walk-caught fixes: footer count keys blank (servicesHealthy vs server healthy/degraded/down), slowest span named root (now slowest child, pinned), overview selected api-gateway while drawing checkout metric (selection prefers down/degraded, waveform label from metric prefix), notice persisted across rooms (clears on room change), synthetic refusal copy claimed private for unresolvable public URL (now could-not-verify plain, guard unchanged).
- Ecosystem: Docs counted transfer — incident postmortem populated sheet via existing dispatch, verified receiving page blocks (7), deduped by title second send, provenance incident id + snapshot caveat. Code/Database/Security/Calendar link-only labelled not counted; export/import JSON verified.
- Proof exact-final populated TEST walk **29/29** `bench47709990`, errors=[] — empty honest rooms once/no invented telemetry → latency points 400→670 + request-rate, query stats min400/avg541.667/max670 empty buckets → dashboard 2 widgets → logs 6 ok+2 error checkout +1 search, DSL search 2 matched facets → trace api-gateway→payments error waterfall slowest child 500ms, service map edges → overview 4=2 Healthy+1 Degraded+1 Down freshness/waveform/latest trace → monitor unevaluated no-data → evaluate firing 670>500 → draft toggle+evaluate fires nothing firing still 1 → ghost no-data, counts 3=1+0+1+1 → overview firing agrees Degraded, threshold line, sole amber Open trace rgb(245,158,11) → SLO 75% actual Critical burn250 sample8 basis, ghost unknown, calculator ~17m → incident SEV2 monitoring timeline → Docs send+dedupe+receiving verified → resolved 0 open/1 resolved → synthetic example.com refused plainly in this environment, no invented pass (saved-check history pinned server-side) → on-call slot + DM route, page 0 delivered not-delivered reason, ack stamped → Reports composed DTU, no royalty promise → export content-verified (3 monitors/1 incident/2 SLOs/1 dashboard, telemetry excluded provenance) → import deduped → final overview aggregate → fresh-load true-390 new context all 10 rooms overflow 0, desktop+mobile screenshots inspected → zero page errors.
- Tests: server **47/49**, 15 suites — 2 synthetic parity failures proven pre-existing at base (base 35/37 same 2; public-URL DNS assessment under no-egress preload); honesty pins 12/12; frontend **6/6** (signalbench 2 + lens-states 3 + metric-delete 1 old-panel); ESLint touched 0 errors/1 warning (set-state-in-effect load); full typecheck not claimed.
- Held/unsurfaced: manifest/Home/concept binary; waveform single selectable metric stored-points polyline not dual-axis, no p95 computed; waterfall in Traces room not inline overview, recent logs below fold; service state derivation not agent health, no host/infra telemetry; SLO proxy not traffic measurement; synthetics on-demand no scheduler claimed; no ack escalation; dashboard drag-grid renderer unmounted; resolved-alert history/MTTR no substrate; artifact calculators serviceLog/incidentTrack/alertSummary superseded named; old panel files deletion owed after import check. Evidence `~/workspace/observe-build/` screenshots 00 side-by-side + 01–14 + concept + export-download.json, CONCEPT-CRITIQUE.md, walk.mjs, walk.log, pins-first/server/server-base/frontend/eslint logs. Not ready until push choice after Home/stack clears, Ramaj merge/deploy, independent live second walk desktop + fresh 390.
- Count basis 50 builds incl Restaurant: **36 of 50 done, 14 remaining**. Next: **Telecom** after quality checkpoint 7.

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

Title: `Observe: Signal Bench (held redesign, money off)`

Body outline:
- One app: Observe redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
