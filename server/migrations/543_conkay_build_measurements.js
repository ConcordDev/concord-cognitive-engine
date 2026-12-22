// ConKay learns from the real thing: what a person measured on a build they
// made, beside what the design predicted, the causes that would explain the
// difference, and what (if anything) they corrected because of it.

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS conkay_build_measurements (
      id            TEXT PRIMARY KEY,
      build_id      TEXT NOT NULL,
      user_id       TEXT NOT NULL,
      quantity      TEXT NOT NULL,
      label         TEXT NOT NULL,
      unit          TEXT NOT NULL,
      share         REAL NOT NULL DEFAULT 1,
      predicted_si  REAL NOT NULL,
      measured_si   REAL NOT NULL,
      note          TEXT NOT NULL DEFAULT '',
      finding_json  TEXT NOT NULL,
      applied_json  TEXT,
      created_at    INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE INDEX IF NOT EXISTS idx_conkay_measurements_build ON conkay_build_measurements(build_id, user_id, created_at DESC);
  `);
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS conkay_build_measurements");
}
