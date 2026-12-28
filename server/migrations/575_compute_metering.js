// migrations/575_compute_metering.js
// Phase 4-3: compute authorizations (cap before billable) + immutable
// usage records (first invoice marking only). Append-only.

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS compute_authorizations (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL,
      routing_mode TEXT NOT NULL CHECK(routing_mode IN ('concord_routed','byok')),
      cap_cents INTEGER NOT NULL, provider TEXT,
      status TEXT NOT NULL DEFAULT 'active'
        CHECK(status IN ('active','revoked')),
      authorized_by TEXT NOT NULL, policy_version TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      revoked_at TEXT);
    CREATE TABLE IF NOT EXISTS compute_usage_records (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL,
      authorization_id TEXT NOT NULL, agent_id TEXT,
      provider TEXT NOT NULL, model TEXT NOT NULL,
      units INTEGER, unit_kind TEXT,
      provider_cost_cents INTEGER NOT NULL,
      routing_fee_cents INTEGER NOT NULL, total_cents INTEGER NOT NULL,
      routing_mode TEXT NOT NULL, idempotency_key TEXT NOT NULL,
      invoice_id TEXT, recorded_by TEXT NOT NULL,
      policy_version TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (org_id, idempotency_key));
    CREATE TRIGGER IF NOT EXISTS trg_compute_usage_immutable_update
      BEFORE UPDATE ON compute_usage_records
      WHEN OLD.invoice_id IS NOT NULL OR NEW.invoice_id IS NULL
        OR NEW.provider_cost_cents != OLD.provider_cost_cents
        OR NEW.routing_fee_cents != OLD.routing_fee_cents
        OR NEW.total_cents != OLD.total_cents
      BEGIN SELECT RAISE(ABORT, 'compute_usage_records is immutable except first invoice marking'); END;
    CREATE TRIGGER IF NOT EXISTS trg_compute_usage_immutable_delete
      BEFORE DELETE ON compute_usage_records
      BEGIN SELECT RAISE(ABORT, 'compute_usage_records is immutable'); END;
  `);
}

export function down() {
  // Metering records are not dropped on rollback.
}
