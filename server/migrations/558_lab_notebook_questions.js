// Lab notebook (wild sweep F4): questions people suggest for Concord's
// own experiments, and the record of a person re-running a recorded test
// themselves. The notebook entries themselves are the claims the solver
// research cycle already writes (migration 541) — no entries table here.
// A suggested question is private to the person who suggested it; the
// same words twice from one person are one question (unique hash).
// No money, and suggesting a question never runs anything by itself.

export const description = "Lab notebook suggested questions and check-myself records";

const QUESTION_COLUMNS = {
  id: "TEXT",
  user_id: "TEXT NOT NULL DEFAULT ''",
  question: "TEXT NOT NULL DEFAULT ''",
  normalized_hash: "TEXT NOT NULL DEFAULT ''",
  status: "TEXT NOT NULL DEFAULT 'pending'",
  reason: "TEXT",
  claim_id: "TEXT",
  created_at: "INTEGER NOT NULL DEFAULT 0",
  decided_at: "INTEGER",
};
const CHECK_COLUMNS = {
  id: "TEXT",
  user_id: "TEXT NOT NULL DEFAULT ''",
  claim_id: "TEXT NOT NULL DEFAULT ''",
  status: "TEXT NOT NULL DEFAULT 'running'",
  verdict: "TEXT",
  measured: "REAL",
  reason: "TEXT",
  created_at: "INTEGER NOT NULL DEFAULT 0",
  finished_at: "INTEGER",
};

function addColumns(db, table, columns) {
  const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
  for (const [name, type] of Object.entries(columns)) {
    if (!have.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
  }
}

const EXPECTED_INDEXES = {
  idx_notebook_questions_user: { table: "lab_notebook_questions", cols: ["user_id", "created_at"], unique: 0, partial: 0 },
  idx_notebook_questions_hash: { table: "lab_notebook_questions", cols: ["user_id", "normalized_hash"], unique: 1, partial: 1 },
  idx_notebook_checks_user: { table: "lab_notebook_checks", cols: ["user_id", "created_at"], unique: 0, partial: 0 },
  idx_notebook_checks_claim: { table: "lab_notebook_checks", cols: ["claim_id", "status", "created_at"], unique: 0, partial: 0 },
};

/**
 * A pre-existing index squatting on one of our names with the wrong shape
 * (non-unique hash index, wrong columns, missing partial predicate) is
 * dropped so the create below rebuilds it — 558 is unlanded in-stack, so
 * repairing the shape is free and no row is touched.
 */
function dropWrongShapeIndexes(db) {
  for (const [name, want] of Object.entries(EXPECTED_INDEXES)) {
    // Index names are database-global: a name squatted on another table
    // blocks the create below just as surely as a wrong shape here.
    const owner = db.prepare("SELECT tbl_name FROM sqlite_master WHERE type = 'index' AND name = ?").get(name);
    if (!owner) continue;
    if (owner.tbl_name !== want.table) {
      db.exec(`DROP INDEX IF EXISTS ${name}`);
      continue;
    }
    const row = db.prepare(`SELECT "unique" AS uniq, partial FROM pragma_index_list('${want.table}') WHERE name = ?`).get(name);
    if (!row) continue;
    const cols = db.prepare(`SELECT name FROM pragma_index_info('${name}') ORDER BY seqno`).all().map((r) => r.name);
    if (row.uniq !== want.unique || row.partial !== want.partial || cols.join(",") !== want.cols.join(",")) {
      db.exec(`DROP INDEX IF EXISTS ${name}`);
    }
  }
}

export function up(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS lab_notebook_questions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT '',
    question TEXT NOT NULL DEFAULT '',
    normalized_hash TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    reason TEXT,
    claim_id TEXT,
    created_at INTEGER NOT NULL DEFAULT 0,
    decided_at INTEGER
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS lab_notebook_checks (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT '',
    claim_id TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'running',
    verdict TEXT,
    measured REAL,
    reason TEXT,
    created_at INTEGER NOT NULL DEFAULT 0,
    finished_at INTEGER
  )`);
  addColumns(db, "lab_notebook_questions", QUESTION_COLUMNS);
  addColumns(db, "lab_notebook_checks", CHECK_COLUMNS);
  dropWrongShapeIndexes(db);
  // Duplicate question rows from before the unique index existed: the
  // earliest row keeps the hash, later rows keep everything except the
  // hash, so no question is deleted to make the index fit (558 is
  // unlanded in-stack).
  try {
    db.exec(`UPDATE lab_notebook_questions SET normalized_hash = ''
      WHERE normalized_hash <> '' AND EXISTS (
        SELECT 1 FROM lab_notebook_questions AS earlier
        WHERE earlier.user_id = lab_notebook_questions.user_id
          AND earlier.normalized_hash = lab_notebook_questions.normalized_hash
          AND earlier.rowid < lab_notebook_questions.rowid)`);
  } catch { /* a shape without rowid still gets its columns and indexes below */ }
  db.exec(`CREATE INDEX IF NOT EXISTS idx_notebook_questions_user ON lab_notebook_questions (user_id, created_at DESC)`);
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_notebook_questions_hash ON lab_notebook_questions (user_id, normalized_hash) WHERE normalized_hash <> ''`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_notebook_checks_user ON lab_notebook_checks (user_id, created_at DESC)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_notebook_checks_claim ON lab_notebook_checks (claim_id, status, created_at DESC)`);
}

export function down(db) {
  db.exec(`DROP TABLE IF EXISTS lab_notebook_checks`);
  db.exec(`DROP TABLE IF EXISTS lab_notebook_questions`);
}
