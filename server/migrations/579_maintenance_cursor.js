// migrations/579_maintenance_cursor.js
// Maintenance scheduler keyset cursor, persisted across cycles so a
// scan-capped cycle resumes after the last examined agreement instead
// of rescanning refused agreements from the head forever (rollable
// agreements behind >1000 refused ones starved). Append-only;
// commercial-invoicing.js also ensures this table at runtime.

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS commercial_maintenance_cursor (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      cursor_period TEXT, cursor_id TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')));
  `);
}

export function down() {
  // Scheduler state; not dropped on rollback.
}
