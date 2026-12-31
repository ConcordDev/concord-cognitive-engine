# Database — The Card Index

- **Archetype:** Catalogue Cabinet & Query Slip Record (new —
  Records custody, Task workspace and Bound Register each distort
  a query workbench: the unit is a filed slip proving a run,
  drawers are datasets, relations are drawn only from foreign
  keys on file)
- **Component:** `concord-frontend/components/database/CardIndex.tsx`
- **Purpose:** A database workbench over Concord's workspace
  store: connections by name only, typed datasets with real rows,
  a SQL interpreter, CSV import, foreign keys, measured indexes,
  designer schemas with DDL export, and query history slips.
- **Palette (identity colours, tokens `--cn-database-c1…c6`):** `#6B4A2B`, `#FBF6E3`, `#F3ECD4`, `#D8CCA6`, `#1E3A5F`, `#C9A227`
  Oak catalogue drawers with brass label holders, cream card
  paper; ink-navy is the sole action colour; state in words, no
  green status dots.
- **Rooms (once):** Query · Tables · Schema map · Indexes ·
  Monitoring · History.
- **Layout:** Query spread — table drawers (aggregate count,
  6 shown + "+N more — search to narrow" reconciles) and
  connections left, query card + results centre, schema-map /
  index-advice / monitoring / history summaries right; 390 px
  single column, rooms once, no horizontal scroll.
- **Signature:** the SLIP FILED stamp appears only on a confirmed
  run; failures file as FAILED and count apart; destructive
  unscoped statements file nothing until confirmed.
- **States:** honest empty cabinet (no invented database,
  version, region or status); signed-out visitors see no
  per-user records and may only read the platform `dtus` table;
  refusals inline in plain words; dirty-form guard.
- **Honesty:** connections by name only — host, username,
  database, port and credentials never on board, summary or
  export; passwords stored encrypted, hasPassword only;
  read-only default in words, read-write explicit opt-in,
  refused data writes change nothing; strict inputs never
  coerce (engine/type/kind enums, non-string or over-long names,
  port, limit, canvas position); connection update is atomic;
  relation lines only from foreign keys on file with real
  columns; index advice checks existing indexes first;
  monitoring derives from slips only (success + failed =
  total), no live-server claims; explain/bench figures labelled
  estimates with basis; export masks sensitive-named columns
  and secret-shaped values and counts them; import allowlists,
  dedupes by natural key, reconciles added/skipped/rejected,
  refuses over-cap sections whole instead of truncating.
  Illustrative board material labelled, never reproduced as data.
- **Accessibility:** keyboard path with visible focus, labelled
  rooms and forms, live-region outcomes, AA contrast, colour
  never the only signal (OK/FAILED and read-only in words).
- **Board:** `../concept-boards/database.svg` (illustrative).
