// commission_requests.escrow_held: the coin amount actually held in escrow
// when a commission is funded, which every payout reads back
// (economy/commission-service.js). The column was only ever added at runtime
// by ensureCommissionTables(); declare it here so every migrated database
// carries it, whether or not the creator-economy routes have loaded.
// Idempotent: databases that already got it from the runtime guard skip it.
export function up(db) {
  const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'commission_requests'").get();
  if (!hasTable) return;
  const cols = db.prepare("PRAGMA table_info(commission_requests)").all();
  if (!cols.some((c) => c.name === "escrow_held")) {
    db.exec("ALTER TABLE commission_requests ADD COLUMN escrow_held REAL");
  }
}
