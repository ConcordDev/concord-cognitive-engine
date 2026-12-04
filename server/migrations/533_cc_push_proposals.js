// server/migrations/533_cc_push_proposals.js
//
// Concord Code: push proposals survive a restart.
//
// lib/code-push-governance.js held every push proposal that was not a batch's
// (Proof's push, code.push-proposal-create, a ticket's push) in a process Map,
// so a restart dropped a proposal the member had not yet approved, and a ticket
// whose ledger named it could no longer push. Batch proposals already live on
// their cc_batches row (migration 523). This table holds the rest, one row per
// proposal, scoped by user_id. The approve claim is a conditional UPDATE
// (pending -> approving), so two approvals cannot both push.
//
// proposal_json is the governance entry: repo, refs, branch, edits (file text
// before and after) and the push result. No token or key is ever in it.

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cc_push_proposals (
      id            TEXT PRIMARY KEY,
      user_id       TEXT NOT NULL,
      status        TEXT NOT NULL,
      proposal_json TEXT NOT NULL,
      created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at    INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE INDEX IF NOT EXISTS idx_cc_push_proposals_user ON cc_push_proposals(user_id, created_at DESC);
  `);
}
