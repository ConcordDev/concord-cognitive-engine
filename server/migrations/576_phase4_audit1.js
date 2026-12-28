// migrations/576_phase4_audit1.js
// Phase 4 Audit 1 repass: milestone invoice tax basis (P7) and
// maintenance agreement term/period binding (P2). Append-only;
// commercial-invoicing.js also ensures these columns at runtime.

export function up(db) {
  const addColumn = (table, column, type) => {
    const exists = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
    if (!exists) return;
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  };
  addColumn("commercial_invoices", "tax_basis", "TEXT");
  addColumn("commercial_service_agreements", "term_months", "INTEGER");
  addColumn("commercial_service_agreements", "start_period", "TEXT");
  addColumn("commercial_service_agreements", "current_period", "TEXT");
  addColumn("commercial_service_agreements", "end_period", "TEXT");
}

export function down() {
  // Commercial records/history are not dropped on rollback.
}
