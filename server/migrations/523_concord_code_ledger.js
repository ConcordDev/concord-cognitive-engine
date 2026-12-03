// server/migrations/523_concord_code_ledger.js
//
// Concord Code ledger (CC-PL-01), plus the two tables later tickets need so the
// desk ships one Concord Code migration:
//   cc_requests       a member's request against a repo (GitHub repo or Concord project)
//   cc_tickets        the folded, current view of each ticket
//   cc_ticket_events  append-only ticket history (the fold's source; later events win)
//   cc_claims         one live worker claim per ticket (heartbeat + TTL)
//   cc_batches        root-cause batches, held until release; durable push proposal (CC-PL-13)
//   cc_patterns       private fix patterns learned from a member's VERIFIED fixes (CC-MEM-06)
//   cc_device_usage   device-run accounting (CC-SBX-08); no cap, no billing
//
// Status columns carry no CHECK constraint on purpose (the cockpit pattern,
// migration 501): allowed values live in server/lib/concord-code/*.js so a
// later state needs no table rebuild. Nothing reads these tables unless the
// CONCORD_CODE_* flags are on.

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cc_requests (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      repo_kind TEXT NOT NULL,
      repo_ref TEXT NOT NULL,
      request TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'planned',
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE INDEX IF NOT EXISTS idx_cc_requests_user ON cc_requests(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS cc_tickets (
      id TEXT PRIMARY KEY,
      request_id TEXT,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      severity TEXT,
      tier TEXT,
      status TEXT NOT NULL DEFAULT 'OPEN',
      root_cause_group TEXT,
      batch_id TEXT,
      pattern_id TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      data_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE INDEX IF NOT EXISTS idx_cc_tickets_user ON cc_tickets(user_id, status);
    CREATE INDEX IF NOT EXISTS idx_cc_tickets_request ON cc_tickets(request_id);
    CREATE INDEX IF NOT EXISTS idx_cc_tickets_batch ON cc_tickets(batch_id);

    CREATE TABLE IF NOT EXISTS cc_ticket_events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      data_json TEXT NOT NULL DEFAULT '{}',
      at INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE INDEX IF NOT EXISTS idx_cc_ticket_events_ticket ON cc_ticket_events(ticket_id, seq);

    CREATE TABLE IF NOT EXISTS cc_claims (
      ticket_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      worker_id TEXT NOT NULL,
      run_id TEXT,
      claimed_at INTEGER NOT NULL,
      heartbeat_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_cc_claims_expiry ON cc_claims(expires_at);

    CREATE TABLE IF NOT EXISTS cc_batches (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      request_id TEXT,
      root_cause_group TEXT,
      status TEXT NOT NULL DEFAULT 'held',
      pattern_id TEXT,
      proposal_json TEXT,
      proposal_status TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE INDEX IF NOT EXISTS idx_cc_batches_user ON cc_batches(user_id, status);

    CREATE TABLE IF NOT EXISTS cc_patterns (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      signature TEXT NOT NULL,
      title TEXT,
      body_json TEXT NOT NULL DEFAULT '{}',
      weight REAL NOT NULL DEFAULT 1.0,
      held INTEGER NOT NULL DEFAULT 0,
      reopened INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE INDEX IF NOT EXISTS idx_cc_patterns_owner_sig ON cc_patterns(owner_id, signature);

    CREATE TABLE IF NOT EXISTS cc_device_usage (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      ticket_id TEXT,
      kind TEXT NOT NULL,
      language TEXT,
      wall_ms INTEGER NOT NULL DEFAULT 0,
      tests INTEGER NOT NULL DEFAULT 0,
      at INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE INDEX IF NOT EXISTS idx_cc_device_usage_user ON cc_device_usage(user_id, at);
  `);
}
