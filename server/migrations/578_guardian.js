// migrations/578_guardian.js
// Guardian (paid security/QA audits): clients, engagements, findings,
// files, reports, and a tamper-evident append-only audit log.
// Every row carries owner_user_id + client_id so separation is enforced
// in every query, not just at the engagement level. Append-only migration;
// lib/guardian/store.js also ensures this schema at runtime (same DDL).

export const GUARDIAN_SCHEMA = `
CREATE TABLE IF NOT EXISTS guardian_clients (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  contact_label TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS guardian_engagements (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES guardian_clients(id),
  owner_user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'scoped',
  scope_json TEXT NOT NULL DEFAULT '{}',
  agreement_json TEXT,
  proof_json TEXT,
  stop_switch INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER,
  window_end INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  closed_at INTEGER,
  audit_head_hash TEXT NOT NULL DEFAULT 'genesis',
  audit_entry_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_guardian_eng_owner ON guardian_engagements(owner_user_id, client_id);
CREATE TABLE IF NOT EXISTS guardian_findings (
  id TEXT PRIMARY KEY,
  engagement_id TEXT NOT NULL REFERENCES guardian_engagements(id),
  client_id TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  severity TEXT NOT NULL,
  category TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unverified',
  repro TEXT,
  evidence_json TEXT,
  evidence_sha256 TEXT,
  fix_guidance TEXT,
  detector_id TEXT,
  location TEXT,
  dedupe_key TEXT NOT NULL,
  verified_by TEXT,
  verified_at INTEGER,
  verification_method TEXT,
  status_note TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(engagement_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS idx_guardian_find_eng ON guardian_findings(engagement_id, status);
CREATE TABLE IF NOT EXISTS guardian_files (
  id TEXT PRIMARY KEY,
  engagement_id TEXT NOT NULL REFERENCES guardian_engagements(id),
  client_id TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'evidence',
  sha256 TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS guardian_reports (
  id TEXT PRIMARY KEY,
  engagement_id TEXT NOT NULL REFERENCES guardian_engagements(id),
  client_id TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  format TEXT NOT NULL,
  content TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  finding_count INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS guardian_audit_log (
  id TEXT PRIMARY KEY,
  engagement_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  action TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  prev_hash TEXT NOT NULL,
  entry_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_guardian_audit_eng ON guardian_audit_log(engagement_id, created_at);
CREATE TRIGGER IF NOT EXISTS guardian_audit_no_update
BEFORE UPDATE ON guardian_audit_log
BEGIN SELECT RAISE(ABORT, 'guardian audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS guardian_audit_no_delete
BEFORE DELETE ON guardian_audit_log
BEGIN SELECT RAISE(ABORT, 'guardian audit log is append-only'); END;
`;

export function up(db) {
  db.exec(GUARDIAN_SCHEMA);
}

export function down() {
  // Client audit records/history are not dropped on rollback.
}
