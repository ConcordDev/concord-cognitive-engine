// One idea, whole business (wild sweep F3): one line per idea a person
// confirmed, joining the records each app made for it — the ConKay design,
// the print or download, the Studio music, the Marketing launch draft.
// The records themselves stay in their own apps; this table only keeps
// where the line has got to, so closing the page and coming back carries
// on at the right step. No money, no selling step, nothing sent.

export const description = "ConKay idea lines joining design, print, music and launch draft";

const COLUMNS = {
  id: "TEXT",
  user_id: "TEXT NOT NULL DEFAULT ''",
  idea: "TEXT NOT NULL DEFAULT ''",
  status: "TEXT NOT NULL DEFAULT 'at_design'",
  build_id: "TEXT",
  steps_json: "TEXT NOT NULL DEFAULT '{}'",
  history_json: "TEXT NOT NULL DEFAULT '[]'",
  idempotency_key: "TEXT",
  created_at: "INTEGER NOT NULL DEFAULT 0",
  updated_at: "INTEGER NOT NULL DEFAULT 0",
  claim_owner: "TEXT",
  claim_until: "INTEGER",
};

export function up(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS conkay_idea_lines (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT '',
    idea TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'at_design',
    build_id TEXT,
    steps_json TEXT NOT NULL DEFAULT '{}',
    history_json TEXT NOT NULL DEFAULT '[]',
    idempotency_key TEXT,
    created_at INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0,
    claim_owner TEXT,
    claim_until INTEGER
  )`);
  const have = new Set(db.prepare("PRAGMA table_info(conkay_idea_lines)").all().map((c) => c.name));
  for (const [name, type] of Object.entries(COLUMNS)) {
    if (!have.has(name)) db.exec(`ALTER TABLE conkay_idea_lines ADD COLUMN ${name} ${type}`);
  }
  // Duplicate idempotency rows from before the unique index existed: the
  // earliest row keeps the key, later rows keep everything except the key,
  // so no line is deleted to make the index fit (557 is unlanded in-stack).
  try {
    db.exec(`UPDATE conkay_idea_lines SET idempotency_key = NULL
      WHERE idempotency_key IS NOT NULL AND EXISTS (
        SELECT 1 FROM conkay_idea_lines AS earlier
        WHERE earlier.user_id = conkay_idea_lines.user_id
          AND earlier.idempotency_key = conkay_idea_lines.idempotency_key
          AND earlier.rowid < conkay_idea_lines.rowid)`);
  } catch { /* a shape without rowid still gets its columns and indexes below */ }
  db.exec(`CREATE INDEX IF NOT EXISTS idx_idea_lines_user ON conkay_idea_lines (user_id, updated_at DESC)`);
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_idea_lines_idem ON conkay_idea_lines (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL`);
}

export function down(db) {
  db.exec(`DROP TABLE IF EXISTS conkay_idea_lines`);
}
