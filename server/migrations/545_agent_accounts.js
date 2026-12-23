// server/migrations/545_agent_accounts.js
//
// Agent accounts: a person's own AI agent can have a Concord account, tied to
// the person responsible for it (lib/agent-accounts.js). users.is_agent (324)
// stays the "this is not a human" label; agent_owner_id says whose it is.
//
// The money rule is enforced here, under every route and action: an agent
// account can never be the payer on the ledger, nor ask for a withdrawal. FEE
// rows are let through because they only accompany another row, and a fee on
// money an agent's work earned must not undo someone else's purchase.

const hasTable = (db, t) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t));

export function up(db) {
  if (!hasTable(db, "users")) return;
  const cols = new Set(db.pragma("table_info(users)").map((c) => c.name));
  if (!cols.has("agent_owner_id")) db.exec("ALTER TABLE users ADD COLUMN agent_owner_id TEXT");
  if (!cols.has("agent_can_contact")) db.exec("ALTER TABLE users ADD COLUMN agent_can_contact INTEGER NOT NULL DEFAULT 0");
  db.exec("CREATE INDEX IF NOT EXISTS idx_users_agent_owner ON users(agent_owner_id) WHERE agent_owner_id IS NOT NULL");
  if (hasTable(db, "economy_ledger")) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS trg_agent_cannot_spend BEFORE INSERT ON economy_ledger
      WHEN NEW.type <> 'FEE' AND EXISTS (SELECT 1 FROM users WHERE id = NEW.from_user_id AND agent_owner_id IS NOT NULL)
      BEGIN SELECT RAISE(ABORT, 'agent_accounts_cannot_spend'); END`);
  }
  if (hasTable(db, "economy_withdrawals")) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS trg_agent_cannot_withdraw BEFORE INSERT ON economy_withdrawals
      WHEN EXISTS (SELECT 1 FROM users WHERE id = NEW.user_id AND agent_owner_id IS NOT NULL)
      BEGIN SELECT RAISE(ABORT, 'agent_accounts_cannot_spend'); END`);
  }
}

export function down(db) {
  db.exec("DROP TRIGGER IF EXISTS trg_agent_cannot_spend; DROP TRIGGER IF EXISTS trg_agent_cannot_withdraw; DROP INDEX IF EXISTS idx_users_agent_owner;");
}
