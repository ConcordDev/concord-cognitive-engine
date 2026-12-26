// Overnight inventions (wild sweep F1): a person picks what may change on a
// saved build, ConKay tries versions in small resumable steps, and the
// morning screen shows the winners with their receipts. One row per run
// (settings, counts, status, the design as it stood) and one per tried
// version (settings, results, passed or not, reason, receipt). Winners are
// kept; other versions are pruned to at most 500 per run by the worker, and
// the run row always keeps the true totals.

export const description = "Overnight invention runs and every version they tried, with receipts";

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS conkay_overnight_runs (
      id              TEXT PRIMARY KEY,
      owner_id        TEXT NOT NULL,
      build_id        TEXT NOT NULL,
      design_name     TEXT,
      goal            TEXT NOT NULL,
      seed            INTEGER NOT NULL,
      cap             INTEGER NOT NULL,
      status          TEXT NOT NULL,
      settings_json   TEXT NOT NULL,
      base_ir_json    TEXT NOT NULL,
      original_json   TEXT NOT NULL,
      centers_json    TEXT,
      next_index      INTEGER NOT NULL DEFAULT 0,
      tried           INTEGER NOT NULL DEFAULT 0,
      passed          INTEGER NOT NULL DEFAULT 0,
      failed          INTEGER NOT NULL DEFAULT 0,
      failure_reasons_json TEXT NOT NULL DEFAULT '{}',
      winners_json    TEXT,
      original_best   INTEGER NOT NULL DEFAULT 0,
      message         TEXT,
      idempotency_key TEXT,
      fingerprint     TEXT,
      lease_owner     TEXT,
      lease_until     INTEGER,
      created_at      INTEGER NOT NULL,
      updated_at      INTEGER NOT NULL,
      started_at      INTEGER,
      finished_at     INTEGER,
      heartbeat_at    INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_conkay_overnight_idem
      ON conkay_overnight_runs(owner_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_conkay_overnight_owner
      ON conkay_overnight_runs(owner_id, created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_conkay_overnight_one_active
      ON conkay_overnight_runs(owner_id) WHERE status IN ('running','paused');
    CREATE INDEX IF NOT EXISTS idx_conkay_overnight_status
      ON conkay_overnight_runs(status, heartbeat_at);
    CREATE TABLE IF NOT EXISTS conkay_overnight_versions (
      id              TEXT PRIMARY KEY,
      run_id          TEXT NOT NULL REFERENCES conkay_overnight_runs(id),
      idx             INTEGER NOT NULL,
      settings_json   TEXT NOT NULL,
      values_json     TEXT NOT NULL,
      passed          INTEGER NOT NULL,
      mass_kg         REAL,
      cost_usd        REAL,
      worst_utilization REAL,
      score           REAL,
      reason          TEXT,
      failing_json    TEXT NOT NULL DEFAULT '[]',
      checks_json     TEXT NOT NULL DEFAULT '[]',
      receipt_json    TEXT,
      is_winner       INTEGER NOT NULL DEFAULT 0,
      opened_build_id TEXT,
      opening_claim   TEXT,
      opening_claim_until INTEGER,
      created_at      INTEGER NOT NULL,
      UNIQUE(run_id, idx)
    );
    CREATE INDEX IF NOT EXISTS idx_conkay_overnight_versions_run
      ON conkay_overnight_versions(run_id, idx);
  `);
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS conkay_overnight_versions");
  db.exec("DROP TABLE IF EXISTS conkay_overnight_runs");
}
