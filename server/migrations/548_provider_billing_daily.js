// 548: daily totals of provider_billing_telemetry, kept when retention deletes
// the rows themselves. '' stands for "none" so the key can hold.
export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS provider_billing_daily (
      day                   TEXT NOT NULL,
      mission_id            TEXT NOT NULL DEFAULT '',
      path                  TEXT NOT NULL DEFAULT '',
      model                 TEXT NOT NULL DEFAULT '',
      provider              TEXT NOT NULL DEFAULT '',
      invocations           INTEGER NOT NULL DEFAULT 0,
      prompt_tokens         INTEGER NOT NULL DEFAULT 0,
      completion_tokens     INTEGER NOT NULL DEFAULT 0,
      cached_prompt_tokens  INTEGER NOT NULL DEFAULT 0,
      reasoning_tokens      INTEGER NOT NULL DEFAULT 0,
      input_usd             REAL NOT NULL DEFAULT 0,
      output_usd            REAL NOT NULL DEFAULT 0,
      total_usd             REAL NOT NULL DEFAULT 0,
      latency_ms_sum        INTEGER NOT NULL DEFAULT 0,
      latency_rows          INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (day, mission_id, path, model, provider)
    ) WITHOUT ROWID
  `);
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS provider_billing_daily");
}
