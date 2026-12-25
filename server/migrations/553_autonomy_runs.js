export const description = "One row for every try of a budgeted autonomous job: who, what came of it, and why not";

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS autonomy_runs (
      id          TEXT PRIMARY KEY,
      job         TEXT NOT NULL,
      actor_id    TEXT NOT NULL,
      status      TEXT NOT NULL,
      reason      TEXT,
      output_id   TEXT,
      detail_json TEXT NOT NULL DEFAULT '{}',
      created_at  INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_autonomy_runs_job ON autonomy_runs(job, created_at);
  `);
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS autonomy_runs");
}
