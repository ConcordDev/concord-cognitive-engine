// migrations/566_royalty_allocation_claimed_to.js
// Phase 2a Audit 1 A5: escrow claims record who actually received /
// accrued the share (claimed_to), so refund reversal decrements the
// holder's accrual and offsets the holder — not the original invalid
// recipient. Append-only column add.

export function up(db) {
  const cols = db.prepare("PRAGMA table_info(royalty_allocations)").all();
  if (cols.length && !cols.some((c) => c.name === "claimed_to")) {
    db.exec("ALTER TABLE royalty_allocations ADD COLUMN claimed_to TEXT");
  }
}

export function down() {
  // Column is additive state; dropping it would lose claim provenance.
}
