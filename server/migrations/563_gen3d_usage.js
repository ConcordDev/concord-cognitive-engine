// 563: persisted 3D generation usage counters. One row per
// (scope, period, user): scope 'user_day' is the per-user daily cap,
// scope 'primary_month' is the global monthly primary-provider budget
// (user_id '' there). Counts are reservations: incremented before a
// generation starts, released when it fails before producing a model.
export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS gen3d_usage (
      scope       TEXT NOT NULL,
      period      TEXT NOT NULL,
      user_id     TEXT NOT NULL DEFAULT '',
      count       INTEGER NOT NULL DEFAULT 0,
      updated_at  INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (scope, period, user_id)
    ) WITHOUT ROWID
  `);
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS gen3d_usage");
}
