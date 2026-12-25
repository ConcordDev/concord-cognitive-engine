// What background creations have already been accepted, so a repeat is caught
// after a restart too. A row is a hash and a set of hashed word triples, not the
// text. lib/emergents/quality/creation-memory.js writes it and drops rows after 30 days.
export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS creation_fingerprints (
      hash        TEXT PRIMARY KEY,
      opener      TEXT,
      shingle_sig TEXT NOT NULL,
      created_at  INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_creation_fingerprints_created ON creation_fingerprints(created_at);
  `);
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS creation_fingerprints");
}
