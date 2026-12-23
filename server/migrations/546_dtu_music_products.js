export const description = "Versioned distribution reviews and settled Music listening receipts";

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS dtu_product_reviews (
      id TEXT PRIMARY KEY, work_id TEXT NOT NULL, version TEXT NOT NULL,
      signer TEXT NOT NULL, policy TEXT NOT NULL, manifest TEXT NOT NULL,
      submitted_at INTEGER NOT NULL, evidence_ref TEXT NOT NULL,
      UNIQUE(work_id, version, signer)
    );
    CREATE TABLE IF NOT EXISTS dtu_product_decisions (
      id INTEGER PRIMARY KEY, review_id TEXT NOT NULL REFERENCES dtu_product_reviews(id),
      reviewer TEXT NOT NULL, decision TEXT NOT NULL CHECK(decision IN ('allow','deny','hold')),
      reason TEXT NOT NULL, decided_at INTEGER NOT NULL, expires_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_product_decisions_review ON dtu_product_decisions(review_id,id);
    CREATE TABLE IF NOT EXISTS dtu_music_receipts (
      copy_id TEXT PRIMARY KEY, release_id TEXT NOT NULL, dtu_id TEXT NOT NULL,
      buyer TEXT NOT NULL, seller TEXT NOT NULL, price REAL NOT NULL,
      version TEXT NOT NULL, manifest TEXT NOT NULL, paid_at INTEGER NOT NULL,
      UNIQUE(release_id,buyer)
    );
    CREATE INDEX IF NOT EXISTS idx_music_receipts_buyer ON dtu_music_receipts(buyer);
    CREATE INDEX IF NOT EXISTS idx_music_receipts_seller ON dtu_music_receipts(seller);
    CREATE TABLE IF NOT EXISTS dtu_music_grants (
      copy_id TEXT NOT NULL REFERENCES dtu_music_receipts(copy_id),
      media_id TEXT NOT NULL, digest TEXT NOT NULL,
      PRIMARY KEY(copy_id,media_id)
    );
    CREATE INDEX IF NOT EXISTS idx_music_grants_media ON dtu_music_grants(media_id);
    CREATE TABLE IF NOT EXISTS dtu_music_positions (
      copy_id TEXT PRIMARY KEY REFERENCES dtu_music_receipts(copy_id),
      media_id TEXT NOT NULL, seconds INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS dtu_music_participants (
      user_id TEXT PRIMARY KEY, pseudonym TEXT UNIQUE NOT NULL, consented_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS dtu_music_use_days (
      pseudonym TEXT NOT NULL REFERENCES dtu_music_participants(pseudonym) ON DELETE CASCADE,
      day INTEGER NOT NULL, segment TEXT NOT NULL CHECK(segment IN ('paid','free')),
      PRIMARY KEY(pseudonym,day)
    );
  `);
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS dtu_music_use_days; DROP TABLE IF EXISTS dtu_music_participants; DROP TABLE IF EXISTS dtu_music_positions; DROP TABLE IF EXISTS dtu_music_grants; DROP TABLE IF EXISTS dtu_music_receipts; DROP TABLE IF EXISTS dtu_product_decisions; DROP TABLE IF EXISTS dtu_product_reviews;");
}
