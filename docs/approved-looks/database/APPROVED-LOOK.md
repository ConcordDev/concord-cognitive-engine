# Database — The Card Index (A, picked Ramaj 2026-12-22 17:53 ET)

Status: concept shown, PENDING Ramaj approve/change. No product sheet —
pitched from `docs/lens-specs/database.md` real features (query editor,
table browser, schema map, indexes, monitoring, history, connections,
EXPLAIN, export, autocomplete; ~85% DBeaver/TablePlus parity claimed there).

Concept: `concept-cardindex.webp`

## Layout
- Full product area except slim top bar + icon rail; no masthead.
  Oak catalogue drawers with brass label holders, cream card paper,
  ink-navy sole action. Distinct from App Maker Lively (no colour
  confetti/chunky cards).
- Rooms once: Query · Tables · Schema map · Indexes · Monitoring · History.
- Left: Tables aggregate 48, 6 drawers shown + "+42 more tables — search
  to narrow" (reconciles), row/column counts per drawer. Connections by
  name only, read-only state in words, "Credentials are stored securely
  and never shown here." No passwords/hosts/connection strings.
- Centre hero: Schema map (5 of 48 tables, PK/FK, 1—many relation lines,
  "Relations are drawn from the schema the server returns — nothing is
  guessed") over Query editor (highlighted SQL, autocomplete hint, sole
  navy "Run query", "Read-only connection — writes are refused, and a
  refused write changes nothing").
- Signature: query slip filed only when a run is confirmed.
- Right: Results 5 rows summing to Total 1,284 (812+296+121+38+17),
  CSV/JSON export; Indexes with size/used; Monitoring chart, queries/min,
  slow queries; History slips with times/row counts.
- Next-step bar: Explain plan / Index advice. Ecosystem: App Maker ·
  Analytics · Files on your computer · Code.

## Render nits — do not reproduce
- Relation lines partly wrong: products→payments "1—many" is not a real
  relation; customers line lands on order_items. Lines only from real FKs.
- Next-step says "add an index for orders.status" while idx_orders_status
  already exists in Indexes panel — advice must check existing indexes.
- Drawer column counts vs schema cards disagree (orders 9 cols, card lists
  7) — either show "+2 more columns" or reconcile.
- Connection toggles ambiguous (on/off vs read-only switch); label the
  control in words. Staging/Local "Read-write" must be explicit opt-in.
- Invented shop_db/PostgreSQL 15.4/us-east, AR avatar, times, counts,
  "Database — The Card Index · v0.9.4" footer, "All systems normal"
  unverified status, green dots beside sole navy action, duplicate table
  name on each drawer (label + right-aligned repeat), Query tab active
  while schema map is hero, duplicate COUNT(*) autocomplete chips.
- Monitoring/history/index figures illustrative; all from server state,
  stale/unavailable labelled, never invented.
Card Index approved Ramaj 2026-12-22 17:54 ET.
