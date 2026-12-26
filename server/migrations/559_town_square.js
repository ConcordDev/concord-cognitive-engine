// Town Square (wild sweep F5): petition idempotency + the indexes the
// weekly page reads by. Additive only — council_petitions is a landed
// table (183); the new column is nullable and the unique index is
// partial, so petitions filed before this migration (and through the
// legacy macro, which sends no key) are untouched. No featured table
// (featuring is Claude's), no citizen table (identity exists), no vote
// table change (its primary key is already one vote per member).
// Money is off; nothing here prices or sells anything.

export const description = "Town Square petition idempotency key and weekly-read indexes";

const EXPECTED_INDEXES = {
  idx_town_petition_key: { table: "council_petitions", cols: ["petitioner_kind", "petitioner_id", "idempotency_key"], unique: 1, partial: 1 },
  idx_town_runs_week: { table: "autonomy_runs", cols: ["created_at", "job", "status"], unique: 0, partial: 0 },
  idx_town_decisions: { table: "council_petitions", cols: ["resolution", "submitted_at"], unique: 0, partial: 0 },
  idx_town_my_petitions: { table: "council_petitions", cols: ["petitioner_kind", "petitioner_id", "submitted_at"], unique: 0, partial: 0 },
};

const tableExists = (db, name) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);

/**
 * A pre-existing index squatting on one of our names with the wrong
 * shape is dropped so the create below rebuilds it — 559 is unlanded
 * in-stack, so repairing the shape is free and no row is touched.
 * Index names are database-global, so a squat on another table counts.
 */
function dropWrongShapeIndexes(db) {
  for (const [name, want] of Object.entries(EXPECTED_INDEXES)) {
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
  if (tableExists(db, "council_petitions")) {
    const cols = new Set(db.prepare("PRAGMA table_info(council_petitions)").all().map((c) => c.name));
    if (!cols.has("idempotency_key")) {
      try { db.exec("ALTER TABLE council_petitions ADD COLUMN idempotency_key TEXT"); }
      catch { /* a concurrent ensure added it first */ }
    }
  }
  dropWrongShapeIndexes(db);
  if (tableExists(db, "council_petitions")) {
    // Duplicate keys from before the unique index existed: the earliest
    // petition keeps the key, later rows keep everything except the
    // key, so no petition is deleted to make the index fit.
    try {
      db.exec(`UPDATE council_petitions SET idempotency_key = NULL
        WHERE idempotency_key IS NOT NULL AND idempotency_key <> '' AND EXISTS (
          SELECT 1 FROM council_petitions AS earlier
          WHERE earlier.petitioner_kind = council_petitions.petitioner_kind
            AND earlier.petitioner_id = council_petitions.petitioner_id
            AND earlier.idempotency_key = council_petitions.idempotency_key
            AND earlier.rowid < council_petitions.rowid)`);
    } catch { /* a shape without rowid still gets its indexes below */ }
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_town_petition_key
      ON council_petitions (petitioner_kind, petitioner_id, idempotency_key)
      WHERE idempotency_key IS NOT NULL AND idempotency_key <> ''`);
    db.exec("CREATE INDEX IF NOT EXISTS idx_town_decisions ON council_petitions (resolution, submitted_at DESC)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_town_my_petitions ON council_petitions (petitioner_kind, petitioner_id, submitted_at DESC)");
  }
  if (tableExists(db, "autonomy_runs")) {
    db.exec("CREATE INDEX IF NOT EXISTS idx_town_runs_week ON autonomy_runs (created_at DESC, job, status)");
  }
}

export function down(db) {
  // Additive column on a landed table stays (dropping it would lose
  // filed keys); only this migration's indexes go.
  for (const name of Object.keys(EXPECTED_INDEXES)) db.exec(`DROP INDEX IF EXISTS ${name}`);
}
