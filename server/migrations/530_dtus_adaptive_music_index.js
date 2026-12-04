// server/migrations/530_dtus_adaptive_music_index.js
//
// GB-1727 item 3 — the adaptive-stem lookups were scanning all of dtus.
//
// domains/music.js list-published-stems and domains/studio.js's adaptive
// lookup both run:
//   SELECT ... FROM dtus
//   WHERE tags_json LIKE '%adaptive_music%' AND visibility != 'private'
//   ORDER BY created_at DESC LIMIT 200
// No index can serve a leading-wildcard LIKE, so SQLite tested tags_json
// on every row — a synchronous scan of 1.21M rows, a 27s event-loop block
// in the writer heap-OOM audit (2026-12-03), for a result set that is
// currently EMPTY (no production DTU carries the tag yet).
//
// A partial index keyed on exactly that predicate inverts the cost:
// SQLite maintains the index on every dtus write (evaluating one LIKE
// against a small text column), the index holds ONLY the matching rows,
// and both queries become an index read in created_at order — instant
// while the matching set is empty, and proportional to the matching set
// (not the table) as stems are published. No column is added, no write
// path changes, and there is no flag for writers to forget to set.
//
// One-time cost: building the index scans dtus once at migration time.

export function up(db) {
  const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'dtus'").get();
  if (!table) return;
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_dtus_adaptive_music
    ON dtus(created_at DESC)
    WHERE tags_json LIKE '%adaptive_music%'
  `);
}

export function down(db) {
  db.exec("DROP INDEX IF EXISTS idx_dtus_adaptive_music");
}
