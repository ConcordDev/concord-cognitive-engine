// migrations/573_commercial_invoicing.js
// Phase 4-1: org/workspace accounts + Box invoicing tables
// (commercial-invoicing.js also ensures them at runtime for minimal
// builds). Append-only; payments/events immutable by trigger,
// corrections are compensating reversal rows (§E).

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS commercial_orgs (
      id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL, name TEXT NOT NULL,
      kind TEXT NOT NULL, billing_mode TEXT NOT NULL,
      merchant_of_record TEXT NOT NULL, charge_type TEXT NOT NULL,
      funds_control TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active',
      policy_version TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS commercial_org_members (
      org_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (org_id, user_id));
    CREATE TABLE IF NOT EXISTS commercial_quotes (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL, kind TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft'
        CHECK(status IN ('draft','sent','accepted','declined','expired')),
      lines_json TEXT NOT NULL DEFAULT '[]', total_cents INTEGER NOT NULL,
      tax_cents INTEGER NOT NULL DEFAULT 0, tax_basis TEXT,
      milestones_json TEXT NOT NULL DEFAULT '[]',
      terms_json TEXT NOT NULL DEFAULT '{}',
      billing_mode TEXT NOT NULL, merchant_of_record TEXT NOT NULL,
      charge_type TEXT NOT NULL, created_by TEXT NOT NULL,
      accepted_at TEXT, install_date TEXT, warranty_until TEXT,
      policy_version TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS commercial_invoices (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL, quote_id TEXT,
      milestone INTEGER, kind TEXT NOT NULL,
      base_status TEXT NOT NULL DEFAULT 'open'
        CHECK(base_status IN ('draft','open','void')),
      lines_json TEXT NOT NULL DEFAULT '[]',
      subtotal_cents INTEGER NOT NULL, tax_cents INTEGER NOT NULL DEFAULT 0,
      total_cents INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'USD',
      billing_mode TEXT NOT NULL, merchant_of_record TEXT NOT NULL,
      charge_type TEXT NOT NULL, funds_control TEXT NOT NULL,
      stripe_shape_json TEXT, due_at TEXT, created_by TEXT NOT NULL,
      policy_version TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE UNIQUE INDEX IF NOT EXISTS idx_commercial_invoice_milestone
      ON commercial_invoices(quote_id, milestone) WHERE quote_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS commercial_payments (
      id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL, org_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('payment','reversal')),
      amount_cents INTEGER NOT NULL, method TEXT NOT NULL,
      external_ref TEXT, reversal_of TEXT, reason TEXT,
      test_mode INTEGER NOT NULL DEFAULT 0, recorded_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE UNIQUE INDEX IF NOT EXISTS idx_commercial_payment_ref
      ON commercial_payments(external_ref) WHERE external_ref IS NOT NULL;
    CREATE TABLE IF NOT EXISTS commercial_invoice_events (
      id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL, action TEXT NOT NULL,
      actor TEXT, details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TRIGGER IF NOT EXISTS trg_commercial_events_immutable_update
      BEFORE UPDATE ON commercial_invoice_events
      BEGIN SELECT RAISE(ABORT, 'commercial_invoice_events is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS trg_commercial_events_immutable_delete
      BEFORE DELETE ON commercial_invoice_events
      BEGIN SELECT RAISE(ABORT, 'commercial_invoice_events is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS trg_commercial_payments_immutable_update
      BEFORE UPDATE ON commercial_payments
      BEGIN SELECT RAISE(ABORT, 'commercial_payments is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS trg_commercial_payments_immutable_delete
      BEFORE DELETE ON commercial_payments
      BEGIN SELECT RAISE(ABORT, 'commercial_payments is immutable'); END;
    CREATE TABLE IF NOT EXISTS commercial_service_agreements (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL, quote_id TEXT,
      kind TEXT NOT NULL DEFAULT 'maintenance',
      monthly_cents INTEGER NOT NULL,
      included_minutes_per_month INTEGER NOT NULL,
      bank_cap_minutes INTEGER NOT NULL,
      max_active_requests INTEGER NOT NULL,
      available_minutes INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      is_concord_subscription INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS commercial_service_requests (
      id TEXT PRIMARY KEY, agreement_id TEXT NOT NULL, org_id TEXT NOT NULL,
      title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active'
        CHECK(status IN ('active','completed','cancelled')),
      minutes_used INTEGER, created_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT);
  `);
}

export function down() {
  // Commercial records/history are not dropped on rollback.
}
