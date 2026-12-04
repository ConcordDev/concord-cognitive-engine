// Concord Code device jobs, durable across a backend restart.
//
// A device job is what the server hands a member's browser to run (a ticket's
// pin, a red check, a gated change): the code it runs is named by its sha256
// address, and a one-time job token proves the redeeming browser is the one the
// job was issued to. Until now the job, its token state and the server's own
// copy of what it issued (the patch, gate and owner a receipt is checked
// against) lived only in process memory, so a restart between "Run pin" and the
// device's receipt lost the job: the receipt came back no_job and the member
// had to re-run the pin.
//
// The token is never stored. token_hash is sha256 of it (the same rule the
// in-memory store already kept); the raw token is shown to the browser once.
// receipted is set once, by a guarded UPDATE, so one job yields one receipt.
// Rows past expires_at are swept by the store.
export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cc_device_jobs (
      id           TEXT PRIMARY KEY,
      user_id      TEXT NOT NULL,
      ticket_id    TEXT,
      blob_hash    TEXT NOT NULL,
      pin_path     TEXT,
      language     TEXT,
      payload_json TEXT NOT NULL,
      token_hash   TEXT NOT NULL,
      created_at   INTEGER NOT NULL,
      expires_at   INTEGER NOT NULL,
      redeemed_at  INTEGER,
      issued_json  TEXT,
      receipted    INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_cc_device_jobs_expires ON cc_device_jobs(expires_at);
    CREATE INDEX IF NOT EXISTS idx_cc_device_jobs_user ON cc_device_jobs(user_id);
  `);
}
