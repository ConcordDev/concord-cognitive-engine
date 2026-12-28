// migrations/571_tax_center.js
// Phase 3-3 (operable): Tax Center tables — document lifecycle,
// accountant access + log, unresolved queue, isolated encrypted tax
// identity store. Tax identifiers live ONLY in tax_identity_store as
// envelope-encrypted payloads (never plaintext, never in lens state,
// excluded from ordinary agent access). Append-only migration.

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tax_documents (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      tax_year INTEGER NOT NULL,
      form_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'generated'
        CHECK(status IN ('generated','delivered','acknowledged','corrected')),
      responsible_party TEXT NOT NULL,
      obligation_basis TEXT NOT NULL,
      determined_by TEXT NOT NULL,
      ledger_tx_ids_json TEXT NOT NULL DEFAULT '[]',
      totals_json TEXT NOT NULL DEFAULT '{}',
      corrects_document_id TEXT,
      correction_reason TEXT,
      delivered_at TEXT,
      delivery_channel TEXT,
      acknowledged_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_tax_documents_owner ON tax_documents(owner_id, tax_year);

    CREATE TABLE IF NOT EXISTS tax_document_events (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      action TEXT NOT NULL,
      actor TEXT,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TRIGGER IF NOT EXISTS trg_tax_document_events_immutable_update
      BEFORE UPDATE ON tax_document_events
      BEGIN SELECT RAISE(ABORT, 'tax_document_events is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS trg_tax_document_events_immutable_delete
      BEFORE DELETE ON tax_document_events
      BEGIN SELECT RAISE(ABORT, 'tax_document_events is immutable'); END;

    CREATE TABLE IF NOT EXISTS accountant_access (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      accountant_id TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT 'tax_center_read',
      expires_at TEXT NOT NULL,
      granted_by TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_accountant_access_owner
      ON accountant_access(owner_id, accountant_id);

    CREATE TABLE IF NOT EXISTS accountant_access_log (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      accountant_id TEXT NOT NULL,
      outcome TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TRIGGER IF NOT EXISTS trg_accountant_log_immutable_update
      BEFORE UPDATE ON accountant_access_log
      BEGIN SELECT RAISE(ABORT, 'accountant_access_log is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS trg_accountant_log_immutable_delete
      BEFORE DELETE ON accountant_access_log
      BEGIN SELECT RAISE(ABORT, 'accountant_access_log is immutable'); END;

    CREATE TABLE IF NOT EXISTS tax_unresolved_items (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      tax_year INTEGER NOT NULL,
      kind TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved')),
      resolution TEXT,
      resolved_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_tax_unresolved_owner
      ON tax_unresolved_items(owner_id, tax_year, status);

    CREATE TABLE IF NOT EXISTS tax_identity_store (
      id TEXT PRIMARY KEY,
      owner_id TEXT UNIQUE NOT NULL,
      encrypted_payload TEXT NOT NULL,
      mask TEXT NOT NULL,
      necessity_basis TEXT NOT NULL,
      agent_access TEXT NOT NULL DEFAULT 'excluded',
      collected_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
}

export function down() {
  // Tax records/history are not dropped on rollback.
}
