// migrations/577_phase4_audit2_maintenance_paid_scope.js
// Phase 4 Audit 2 Q3: maintenance paid-scope provenance (paid months
// derived from paid quote/invoice, source invoice). Append-only;
// commercial-invoicing.js also ensures these columns at runtime.

export function up(db) {
  const addColumn = (table, column, type) => {
    const exists = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
    if (!exists) return;
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  };
  addColumn("commercial_service_agreements", "paid_months", "INTEGER");
  addColumn("commercial_service_agreements", "source_invoice_id", "TEXT");
}

export function down() {
  // Commercial records/history are not dropped on rollback.
}
