// migrations/574_enterprise_billing.js
// Phase 4-2: enterprise contracts, jurisdiction/exemption register
// (certificate references only, never tax IDs), external Stripe
// records import (immutable). Append-only.

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS enterprise_contracts (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL, segment TEXT NOT NULL,
      tier TEXT NOT NULL, cluster_cents INTEGER NOT NULL,
      maintenance_monthly_cents INTEGER NOT NULL,
      term_months INTEGER NOT NULL, total_cents INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      is_concord_subscription INTEGER NOT NULL DEFAULT 0,
      policy_version TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS enterprise_contract_invoices (
      contract_id TEXT NOT NULL, period_label TEXT NOT NULL,
      invoice_id TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (contract_id, period_label));
    CREATE TABLE IF NOT EXISTS sales_tax_jurisdictions (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL, jurisdiction TEXT NOT NULL,
      registration_status TEXT NOT NULL, nexus_basis TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (org_id, jurisdiction));
    CREATE TABLE IF NOT EXISTS tax_exemptions (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL, jurisdiction TEXT NOT NULL,
      certificate_ref TEXT NOT NULL, status TEXT NOT NULL,
      expires_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS external_stripe_records (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL, external_id TEXT NOT NULL,
      type TEXT NOT NULL, amount_cents INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'USD', invoice_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (org_id, external_id));
    CREATE TRIGGER IF NOT EXISTS trg_external_stripe_immutable_update
      BEFORE UPDATE ON external_stripe_records
      BEGIN SELECT RAISE(ABORT, 'external_stripe_records is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS trg_external_stripe_immutable_delete
      BEFORE DELETE ON external_stripe_records
      BEGIN SELECT RAISE(ABORT, 'external_stripe_records is immutable'); END;
  `);
}

export function down() {
  // Enterprise/tax-register records are not dropped on rollback.
}
