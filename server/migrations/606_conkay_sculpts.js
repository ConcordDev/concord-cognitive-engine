// Shapes from scratch (2027-01-01): an object ConKay designed as plain data
// (lib/conkay/sculpt). The row keeps what was asked, the design as it stands,
// the designs before it (so a change can be undone), and what the checks said.
// The solids themselves are made again from the design whenever it is opened.

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS conkay_sculpts (
      id            TEXT PRIMARY KEY,
      user_id       TEXT NOT NULL,
      title         TEXT NOT NULL DEFAULT '',
      asked         TEXT NOT NULL,
      status        TEXT NOT NULL DEFAULT 'working',
      step          TEXT NOT NULL DEFAULT '',
      message       TEXT NOT NULL DEFAULT '',
      design_json   TEXT,
      report_json   TEXT,
      versions_json TEXT NOT NULL DEFAULT '[]',
      created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at    INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE INDEX IF NOT EXISTS idx_conkay_sculpts_user ON conkay_sculpts(user_id, updated_at DESC);
  `);
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS conkay_sculpts");
}
