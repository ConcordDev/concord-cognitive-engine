// Research: the text of a person's papers, page by page, so questions can be
// answered from them; and the read-only keys the Word and Google Docs tools use.
export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS research_paper_read (
      user_id TEXT NOT NULL,
      reference_id TEXT NOT NULL,
      pages INTEGER NOT NULL DEFAULT 0,
      chars INTEGER NOT NULL DEFAULT 0,
      done INTEGER NOT NULL DEFAULT 0,
      read_at TEXT NOT NULL,
      PRIMARY KEY (user_id, reference_id)
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS research_paper_text
      USING fts5(owner, reference_id UNINDEXED, page UNINDEXED, body, tokenize = 'porter unicode61');
    CREATE TABLE IF NOT EXISTS research_writer_keys (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      key_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      last_used_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_research_writer_keys_user ON research_writer_keys(user_id);
  `);
}
export function down(db) {
  db.exec("DROP TABLE IF EXISTS research_paper_read; DROP TABLE IF EXISTS research_paper_text; DROP TABLE IF EXISTS research_writer_keys;");
}
export const description = "Research: page text for asking your library, and read-only keys for Word and Google Docs";
