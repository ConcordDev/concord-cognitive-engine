// Migration 522 — collab room archive state (FIX-collab-001, D1
// lifecycle remainder). A room's lifecycle gains an archived state
// between active and closed: archiving stamps archived_at on the
// collab_rooms row (the STATE room object carries the same field);
// room-close keeps its delete semantics and remains the lifecycle's
// end. Guarded ADD COLUMN in the repo's idiom, so re-runs are no-ops.

export function up(db) {
  const cols = db.prepare("PRAGMA table_info(collab_rooms)").all().map((r) => r.name);
  if (cols.length && !cols.includes("archived_at")) {
    db.exec("ALTER TABLE collab_rooms ADD COLUMN archived_at TEXT");
  }
}

export function down(db) {
  // SQLite cannot drop a column portably across the fleet's versions;
  // the column is inert when unused. No-op by design.
}
