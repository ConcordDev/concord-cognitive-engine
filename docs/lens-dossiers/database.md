# Database lens dossier

## 1. What it is
A database workbench over Concord's workspace store: connections
(by name only), typed datasets with real rows, a SQL interpreter
(SELECT/WHERE/ORDER BY/LIMIT/COUNT(*)/JOIN, INSERT, UPDATE, DELETE,
EXPLAIN), CSV import, foreign keys, measured indexes, designer
schemas with DDL export, and query history. Remote PostgreSQL is
operator-gated and read-only when on;
credentials are stored encrypted (byo-crypto) and never returned.

## 2. Approved look
The Card Index, approved look 2026-12-22 17:54 ET
(`lens-redesign/database/APPROVED-LOOK.md`, concept
`concept-cardindex.webp`). Oak catalogue drawers with brass label
holders, cream card paper, ink-navy sole action. Rooms once:
Query · Tables · Schema map · Indexes · Monitoring · History.
Distinct from App Maker Lively (no colour confetti/chunky cards)
and from Government's Town Clerk Vault (drawers/cards, not a
bound register).

## 3. Layout
Query room is the concept spread: table drawers + connections
left, query card + results centre, schema-map/index-advice/
monitoring/history summaries right. Tables: drawer index with
search (+N more reconciles) and dataset detail (columns, preview,
insert, rename/transfer/delete, foreign keys, CSV import).
Schema map: workspace cards (all columns or +N more) with lines
only where a foreign key is on file, plus designer schemas.
Indexes: history-derived advice + indexes on file. Monitoring:
slip-derived figures. History: query slips + card-index file.

## 4. Data and honesty rules
- Connections shown by name only. `cardindex-board` strips host,
  username, database, port and credential material; export strips
  them too; import creates host-less connections. Pinned.
- Read-only is the default and stated in words; read-write is an
  explicit opt-in toggle. A refused write changes nothing.
- A query slip is filed only when a run is confirmed; failures
  file as FAILED and count apart. Destructive unscoped
  UPDATE/DELETE files nothing until confirmed.
- Unknown columns and wrong-typed values are refused by name
  (column + expected type + position); nothing is silently nulled.
- CSV import reconciles imported + rejected = data rows; renames
  and mixed-type coercions are named warnings.
- Index advice derives from WHERE/ORDER BY columns in confirmed
  history and checks existing indexes first — never advises
  `idx_orders_status` when it exists (concept nit, pinned).
- Monitoring derives from query history only. No live-server
  claims: no uptime, connections, or queries/min for remotes.
- Relation lines only from foreign keys on file (concept's wrong
  products→payments line not reproduced); drawer/schema column
  counts reconcile (all columns or "+N more (total)").
- Bench figures labelled: schema score = 100 − 15/issue, query
  grade heuristic, migration downtime a bench estimate, explain
  rows/cost workspace estimates from real row counts, index size
  measured key payload at creation.
- The platform `dtus` table is queryable read-only and labelled
  as the platform's, never drawn as the user's.
- No invented shop_db/PostgreSQL version/region/counts/status,
  no green dots (state in words), no version footer.

## 5. Wired substrate
47 actions total (44 pre-existing + board/export/import);
the Card Index UI wires 35. designer schemas (create/list/detail/
delete/rename, table/column add/delete/rename, relation
add/delete, export-sql, dashboard), connections
(create/list/update/delete/test with encrypted passwords and
operator-gated remote dial), datasets (create/list/delete/rename/
transfer/move, row insert/update/delete, relation add/delete,
index create/delete, CSV import), SQL engine (query-run/explain/
history/clear/export, sql-autocomplete), bench quartet
(schemaAnalysis, queryOptimize, migrationPlan surfaced;
indexRecommendation unsurfaced — history advice supersedes it
because it checks existing indexes). New: `cardindex-board`
(name-only aggregate + monitoring + advice), `cardindex-export`,
`cardindex-import` (natural-key dedupe).

## 6. Ecosystem
Files counted: result CSV/JSON, designer DDL, and card-index
JSON exports are downloaded and content-verified in the walk;
import dedupes. App Maker / Analytics / Code are link-only,
labelled. Dataset transfer between the user's own connections
is internal, not counted as an ecosystem handoff.

## 7. Held / unsurfaced
Manifest/Home label held. Old Live Client / Designer / Projects
panels unmounted, records preserved. Remote MySQL test not wired
and remote PostgreSQL dial operator-gated — both refused plainly.
No new font. No Calendar surface: the lens holds no dated
obligation (monitoring by-day derives from slips), so there is
no calendar event to keep exactly-one; named rather than invented.

## 9. Inventory and hardening (lens 24 refinement)
47 actions; UI wires 35. Unsurfaced 12, named in the footer:
indexRecommendation (history advice supersedes — it checks
existing indexes), schema-list, schema-detail, schema-rename,
table-rename, column-rename, schema-dashboard, connection-list,
dataset-list, row-update, dataset-move, query-history (the
board carries these records; no separate surface).
Hardening: anonymous callers never reach a per-user bucket
(legacy anon records unreachable; guests may only read the
platform dtus table, filing no slip); connection summaries
masked like the board (no host/username/database/port);
strict no-coercion inputs (enums, non-string/over-long names,
port, history limit, canvas position, unknown row keys);
connection-update atomic validate-then-mutate; read-only
refuses data writes (rows/SQL/CSV) and destructive changes
(dataset/connection/relation/index delete, dataset rename,
transfer either way, import into an existing read-only
connection) and changes nothing, while filing new workspace
structure stays local; board/list/detail project legacy rows
through typed, scrubbed allowlists; one tokenized
sensitive-label classifier (camel/snake/kebab) drives scrub,
export mask, explain detail and error paths — assignments,
vendor shapes and WHERE literals masked, type errors never echo
the rejected value, failed slips mask every quoted literal;
bench/explain figures labelled estimates with basis in the
server result; export masks sensitive-named columns and
secret-shaped values with a count; import allowlists (payload
hosts/credentials never land), dedupes by natural key,
reconciles added/skipped/rejected counts, refuses over-cap
sections whole; inlineError on every UI call with humanised
refusals; dirty-form guard.

## 8. Redesign proof and Product Standard
Local proof in `~/workspace/lens-redesign/OVERNIGHT-QUEUE-LOG.md`
and `~/workspace/database-build/` (concept-vs-build side-by-side,
critique, exact-final walk, fresh-load 390px). Classification:
stand-alone database workbench for someone who never heard of
Concord — real store, real SQL, honest refusals. Not ready until
push choice after Home/stack clears, maintainer merge/deploy, and an
independent live second walk (desktop + fresh-load 390px).
