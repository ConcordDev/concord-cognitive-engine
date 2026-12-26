// Auto-proposals get an expiry and a recorded decision (PR-C1). `council_proposals`
// held 145 open rows with neither. Rows already there expire five days after they
// were filed, so the first sweep closes the backlog.

const COLUMNS = {
  kind: "TEXT", severity: "TEXT", suggested_action: "TEXT", expires_at: "TEXT",
  decided_by: "TEXT", decided_at: "TEXT", decision_note: "TEXT",
};

export function up(db) {
  const have = new Set(db.prepare("PRAGMA table_info(council_proposals)").all().map((c) => c.name));
  if (!have.size) return;
  for (const [name, type] of Object.entries(COLUMNS)) if (!have.has(name)) db.exec(`ALTER TABLE council_proposals ADD COLUMN ${name} ${type}`);
  db.exec(`
    UPDATE council_proposals
       SET expires_at = COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ', CASE typeof(created_at) WHEN 'integer' THEN datetime(created_at, 'unixepoch') ELSE created_at END, '+5 days'),
                                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
     WHERE status = 'open' AND expires_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_council_proposals_status ON council_proposals(status, title);
  `);
}

export function down(db) {
  db.exec("DROP INDEX IF EXISTS idx_council_proposals_status");
}
