// ConKay next-gen blockers (2026-12-20): persisted solver chains + versions,
// design/chain sharing ACL, branch + comment-pin + sign-off records, signed
// turn ledger, research claims, and twin telemetry time-series. Designs and
// edits themselves stay in 470's tables (IR + replayable edit log); a branch
// is a forked design row linked back here, so replay semantics never fork.

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS conkay_chains (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      design_id TEXT,
      name TEXT NOT NULL,
      steps_json TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_conkay_chains_owner ON conkay_chains (owner_id, updated_at);
    CREATE INDEX IF NOT EXISTS idx_conkay_chains_design ON conkay_chains (design_id);

    CREATE TABLE IF NOT EXISTS conkay_chain_versions (
      chain_id TEXT NOT NULL REFERENCES conkay_chains(id) ON DELETE CASCADE,
      version INTEGER NOT NULL,
      steps_json TEXT NOT NULL,
      author_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (chain_id, version)
    );

    CREATE TABLE IF NOT EXISTS conkay_shares (
      resource_type TEXT NOT NULL,
      resource_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL,
      granted_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (resource_type, resource_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_conkay_shares_user ON conkay_shares (user_id, resource_type);

    CREATE TABLE IF NOT EXISTS conkay_design_branches (
      branch_design_id TEXT PRIMARY KEY,
      source_design_id TEXT NOT NULL,
      name TEXT NOT NULL,
      base_revision INTEGER NOT NULL,
      created_by TEXT NOT NULL,
      merged_at TEXT,
      merged_revision INTEGER,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_conkay_branches_source ON conkay_design_branches (source_design_id);

    CREATE TABLE IF NOT EXISTS conkay_comment_pins (
      id TEXT PRIMARY KEY,
      design_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      node_id TEXT,
      body TEXT NOT NULL,
      author_id TEXT NOT NULL,
      resolved_at TEXT,
      resolved_by TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_conkay_pins_design ON conkay_comment_pins (design_id, created_at);

    CREATE TABLE IF NOT EXISTS conkay_signoffs (
      id TEXT PRIMARY KEY,
      design_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      digest TEXT NOT NULL,
      signer_id TEXT NOT NULL,
      note TEXT,
      created_at TEXT NOT NULL,
      UNIQUE (design_id, revision, signer_id)
    );
    CREATE INDEX IF NOT EXISTS idx_conkay_signoffs_design ON conkay_signoffs (design_id, revision);

    CREATE TABLE IF NOT EXISTS conkay_turn_ledger (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      design_id TEXT,
      prompt_hash TEXT NOT NULL,
      brain TEXT,
      model TEXT,
      tool_calls_json TEXT NOT NULL DEFAULT '[]',
      plug_trace_json TEXT NOT NULL DEFAULT '[]',
      evidence_sha TEXT,
      receipt_ids_json TEXT NOT NULL DEFAULT '[]',
      digest TEXT NOT NULL,
      signature_json TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_conkay_turn_user ON conkay_turn_ledger (user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_conkay_turn_design ON conkay_turn_ledger (design_id, created_at);

    CREATE TABLE IF NOT EXISTS conkay_research_claims (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      subject TEXT NOT NULL,
      property TEXT NOT NULL,
      value REAL,
      unit TEXT,
      locator TEXT,
      tier TEXT,
      evidence_sha TEXT,
      status TEXT NOT NULL,
      detail_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_conkay_claims_user ON conkay_research_claims (user_id, created_at);

    CREATE TABLE IF NOT EXISTS conkay_telemetry (
      id TEXT PRIMARY KEY,
      design_id TEXT NOT NULL,
      sensor_id TEXT NOT NULL,
      ts INTEGER NOT NULL,
      value REAL NOT NULL,
      unit TEXT NOT NULL,
      quality TEXT NOT NULL DEFAULT 'good',
      meta_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_conkay_telemetry_series ON conkay_telemetry (design_id, sensor_id, ts);
  `);
}

export function down(db) {
  db.exec(`
    DROP TABLE IF EXISTS conkay_telemetry;
    DROP TABLE IF EXISTS conkay_research_claims;
    DROP TABLE IF EXISTS conkay_turn_ledger;
    DROP TABLE IF EXISTS conkay_signoffs;
    DROP TABLE IF EXISTS conkay_comment_pins;
    DROP TABLE IF EXISTS conkay_design_branches;
    DROP TABLE IF EXISTS conkay_shares;
    DROP TABLE IF EXISTS conkay_chain_versions;
    DROP TABLE IF EXISTS conkay_chains;
  `);
}
