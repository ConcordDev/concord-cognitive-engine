# Handoff — Database · The Card Index (`redesign/database`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until maintainer merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Record only.

- Lens: Database
- GitHub branch: `redesign/database` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `17880bf2765abfc8bcffd3f4b3a3c5af889ae672`
- Base main: `14f742fcc768e21c6406325d00f9f91c5c419094`
- Approved look: `~/workspace/lens-redesign/database/APPROVED-LOOK.md`
- Concept picture: `concept-cardindex.webp` in `~/workspace/lens-redesign/database/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/database-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/database/page.tsx` (M)
- `concord-frontend/components/database/CardIndex.tsx` (A)
- `concord-frontend/tests/a11y-database-page-tabs.test.tsx` (M)
- `concord-frontend/tests/database-cardindex.test.tsx` (A)
- `concord-frontend/tests/database-greeting.test.tsx` (M)
- `docs/lens-dossiers/database.md` (A)
- `server/domains/database.js` (M)
- `server/tests/database-cardindex-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/database-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Database — The Card Index (Tier 3) DONE local
- Branch `local/database-held-20261224`, head `17880bf2765abfc8bcffd3f4b3a3c5af889ae672`, base/main `14f742fcc768e21c6406325d00f9f91c5c419094` (ls-remote verified before commit, unmoved). Local only, no push/PR.
- 8 files: `server/domains/database.js` (+cardindex-board/export/import over the 44-macro substrate; board strips host/username/database/port/credentials, monitoring + index advice derived server-side), `server/tests/database-cardindex-honesty.test.js` (3 pins), `components/database/CardIndex.tsx`, database page thin shell (Live Client/Designer/Projects panels unmounted, records preserved), `tests/database-cardindex.test.tsx` (3), `tests/database-greeting.test.tsx` + `tests/a11y-database-page-tabs.test.tsx` (page contracts rewritten: Card Index rooms supersede Ask-the-data greeting + 10-tab shell, 44px floor carried), dossier created (none existed). No shared menu/top/Home/manifest/hooks; no new font.
- Approved: The Card Index maintainer 2026-12-22 17:54 ET. Rooms Query · Tables · Schema map · Indexes · Monitoring · History once; oak catalogue drawers with brass label holders, cream card paper, ink-navy sole action, serif headings, mono SQL/counts. Query spread: drawers + connections left (aggregate count, 6 shown + "+N more — search to narrow" reconciles), query card + results centre, schema/advice/monitoring/history rail right. Signature SLIP FILED stamp only on confirmed run.
- Depth/honesty: connections by name only — host/username/database/port/passwordEnc never on board or export (pinned, walked with secret-host/secretuser inputs never re-shown); passwords stored encrypted, hasPassword only; read-only default in words, read-write explicit opt-in toggle, refused write changes nothing; workspace SQL SELECT/WHERE/ORDER/LIMIT/COUNT/JOIN/INSERT/UPDATE/DELETE/EXPLAIN with unknown-column/wrong-type refusals by name+position, destructive unscoped guard files nothing until confirmed, failed slips FAILED counted apart; explain/bench labelled estimates/heuristic (score 100−15/issue, migration downtime bench estimate); datasets typed columns PK recorded, row insert/delete strict coercion, CSV import imported+rejected reconciles with rename/mixed-type warnings, rename/transfer (relations pruned, named)/delete; foreign keys validated real datasets/columns, schema lines only where FK on file, column cards all-or-+N-more reconcile; index advice from WHERE/ORDER BY in confirmed history checking existing indexes first (never advises idx_orders_status when it exists — pinned+walked), index size measured key payload; monitoring from slips only (success+failed=total, by-day, slowest), no live-server/uptime/queries-min claims; designer schemas tables/columns/relations/DDL export/analysis/migration bench, design ≠ live database stated; platform dtus read-only labelled not user's; export compact secrets-stripped, import natural-key dedupe host-less connections. Remote PostgreSQL operator-gated read-only, MySQL remote test not wired — plain not-contacted, env-var names sanitised.
- Proof: exact-final populated TEST walk 22/22 (`card73206578`: empty honest no shop_db/version/status inventions → dtus slip filed → connection read-write opt-in secrets hidden → test honest scope → dataset orders → row filed → wrong-type refused by column → CSV 2+1=3 rejected row named → FK filed → SELECT WHERE/ORDER slip → explain Seq Scan estimate labelled → result CSV download verified 1,open,10 → unknown column refused → DELETE guard nothing deleted COUNT=2 → advice unindexed → create idx → advice already-indexed no duplicate button → schema map real relation line → designer schema/table/column → DDL download CREATE TABLE+email TEXT → monitoring reconciles no live claim → history OK/FAILED apart → export 1,325 bytes secrets stripped → import deduped → fresh-load true-390 every room overflow 0 → zero page errors). Server 118/118 across 19 database suites (3 new pins); frontend 10/10 across 5 suites (3 new + greeting/a11y rewritten + connection-strip/designer-speak); ESLint touched 0 errors/4 warnings; full typecheck not claimed.
- Critique/polish fixes: shell toast echoed refused row-insert → inlineError in-room refusals; mobile card clipped right edge despite overflow 0 → min-w-0 grids + overflow-x-clip; "1 rows" grammar. Concept nits not reproduced: wrong relation lines, duplicate index advice, column-count disagreement, ambiguous toggles, invented shop_db/version/region/counts/status/green dots/duplicate drawer names/COUNT chips, illustrative monitoring figures.
- Held/unbuilt: manifest/Home label, concept binary for PR, old Live Client/Designer/Projects panels unmounted records preserved, bench indexRecommendation unsurfaced named (history advice supersedes), remote PostgreSQL success not live-proven (dial gate off, plain walked), MySQL remote not wired. Files counted (result CSV + DDL + card-index JSON downloads content-verified, import deduped); App Maker/Analytics/Code link-only labelled.
- Evidence: `~/workspace/database-build/screenshots/00-concept-vs-build.png` + 01–08 + concept, `CONCEPT-CRITIQUE.md`, `walk.mjs`, `walk-final.log`.
- Count basis 50 incl. Restaurant: done 24, remaining 26 of 50 (Tier 1: 0, Tier 3: 26), next Security. Quality checkpoint 5 after Security/Nonprofit, before Agriculture. Not ready: later push choice after Home/stack, maintainer merge/deploy, independent live second walk desktop + fresh 390.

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

Title: `Database: The Card Index (held redesign, record only)`

Body outline:
- One app: Database redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).

## Lens 24 refinement (queue 24/50, local-held; independent audit next)
Archive patch applied 3-way onto Government aa3272950 (base main
b90837755, ls-remote unmoved); page conflict resolved to the Card
Index thin shell preserving main's useLensNav; server applied
cleanly preserving main's GROUP BY/copy-runner work. Concept board
first (local, illustrative labelled, desktop+390 overflow 0);
archetype Catalogue Cabinet & Query Slip Record (new, purpose-fit);
design record spec/SVG/tokens added.
Hardening: anon legacy bucket unreachable (guests read platform
dtus only, no slip); connection summaries masked (no host/
username/database/port); strict no-coercion inputs; atomic
connection-update; read-only data writes and destructive changes (delete/rename/transfer/import-into-existing) refused unchanged; one tokenized sensitive-label classifier for scrub/mask/explain/errors; typed+scrubbed legacy projection; strict designer/bench inputs; empty-table DDL omitted with a named note;
allowlist projection of legacy rows; history/bench secret scrub;
bench/explain estimates labelled with basis; export masks
sensitive columns/secret-shaped values with count; import
allowlists, dedupes, reconciles added/skipped/rejected, refuses
over-cap whole; inlineError + humanised refusals; dirty guard.
Inventory 47 actions, UI wires 35, unsurfaced 12 named in footer
and dossier §9. No Calendar surface (no dated obligation) named.
Fail-before: 10 hardening pins red on archive state.
Proof exact final: server 180/180 (database-* + depth), frontend
13/13 (6 suites), walk 24/24 TEST database39130611 desktop 1440
+ fresh-390 every room overflow 0, zero page errors, export
secrets stripped and import deduped, result CSV + DDL downloads
content-verified. Privacy grep zero. Full tsc CI-owed.
Record only; no push/PR/merge/deploy. Not ready until independent
audit, split PR, merge, deploy, independent live second walk.
