// migrations/568_ledger_schema_objects_restore.js
//
// Phase 2b Audit 1 D1: migration 567 rebuilds economy_ledger
// (create-new -> copy -> drop -> rename) to admit REFUND, and its
// DROP TABLE silently destroys every other schema object on the
// table — trg_agent_cannot_spend (545: an agent account can never
// be the payer, enforced under every route) and the 443 balance
// covering indexes (idx_ledger_credit_sum / idx_ledger_debit_sum).
// 567 recreated only the five 002 indexes + the debit-ref unique
// index. Migrations are append-only, so 567 is not edited; this
// migration recreates the lost objects verbatim from 545/443.
//
// Idempotent (IF NOT EXISTS throughout) and guarded like the
// originals: no-op without economy_ledger; the trigger is created
// only when users.agent_owner_id exists (545's own precondition —
// on a DB where 545 never created it, this does not invent it).

const hasTable = (db, t) =>
  Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t));

export function up(db) {
  if (!hasTable(db, "economy_ledger")) return;

  // 443 balance covering indexes, verbatim.
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_ledger_credit_sum
      ON economy_ledger(to_user_id, status, type, net);
    CREATE INDEX IF NOT EXISTS idx_ledger_debit_sum
      ON economy_ledger(from_user_id, status, amount);
  `);

  // 545 agent-spend trigger, verbatim (FEE rows let through: they
  // only accompany another row).
  if (hasTable(db, "users")) {
    const cols = new Set(db.pragma("table_info(users)").map((c) => c.name));
    if (cols.has("agent_owner_id")) {
      db.exec(`CREATE TRIGGER IF NOT EXISTS trg_agent_cannot_spend BEFORE INSERT ON economy_ledger
        WHEN NEW.type <> 'FEE' AND EXISTS (SELECT 1 FROM users WHERE id = NEW.from_user_id AND agent_owner_id IS NOT NULL)
        BEGIN SELECT RAISE(ABORT, 'agent_accounts_cannot_spend'); END`);
    }
  }
}

export function down() {
  // Restored safety objects are not dropped on rollback: removing
  // the agent-spend trigger would reopen the D1 hole.
}
