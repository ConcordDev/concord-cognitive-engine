// migrations/572_fee_distribution_period.js
// Phase 3 Audit 2 R1: an allocation is period-scoped. fee_distributions
// records the period it allocated, the period distributable it was
// capped by, and the profit inputs it was computed from, so cumulative
// allocation for a period can never exceed that period's distributable
// (a new source id for the same period allocates only the unallocated
// remainder, or refuses). Append-only; columns added only where the
// table exists and lacks them (fee-split.js also ensures them at
// runtime for minimal builds that create the table by hand).

const COLUMNS = [
  ["period_from", "TEXT"],
  ["period_to", "TEXT"],
  ["distributable_cents", "INTEGER"],
  ["profit_inputs_json", "TEXT"],
];

export function up(db) {
  const table = db.prepare(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fee_distributions'").get();
  if (!table) return;
  const existing = new Set(
    db.prepare("PRAGMA table_info(fee_distributions)").all().map((c) => c.name));
  for (const [name, type] of COLUMNS) {
    if (!existing.has(name)) {
      db.exec(`ALTER TABLE fee_distributions ADD COLUMN ${name} ${type}`);
    }
  }
}

export function down() {
  // Allocation history/period attribution is not dropped on rollback.
}
