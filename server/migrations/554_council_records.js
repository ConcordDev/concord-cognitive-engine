// The brain council's sessions and the Atlas council's actions were kept in
// memory and lost on restart. Rows are written only when somebody uses them.
// `proposal_id` is set when an admin asked the council about a proposal.

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS brain_council_sessions (
      id            TEXT PRIMARY KEY,
      owner_id      TEXT,
      proposal_id   TEXT,
      question      TEXT NOT NULL,
      domain        TEXT,
      context       TEXT,
      status        TEXT NOT NULL,
      opinions_json TEXT NOT NULL DEFAULT '{}',
      votes_json    TEXT NOT NULL DEFAULT '{}',
      consensus     TEXT,
      confidence    REAL NOT NULL DEFAULT 0,
      started_at    TEXT NOT NULL,
      completed_at  TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_brain_council_owner ON brain_council_sessions(owner_id, started_at);
    CREATE INDEX IF NOT EXISTS idx_brain_council_proposal ON brain_council_sessions(proposal_id) WHERE proposal_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS atlas_council_actions (
      event_id    TEXT PRIMARY KEY,
      ts          INTEGER NOT NULL,
      actor       TEXT NOT NULL,
      action      TEXT NOT NULL,
      dtu_id      TEXT NOT NULL,
      event_json  TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_atlas_council_actions_dtu ON atlas_council_actions(dtu_id, ts);
  `);
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS brain_council_sessions; DROP TABLE IF EXISTS atlas_council_actions;");
}
