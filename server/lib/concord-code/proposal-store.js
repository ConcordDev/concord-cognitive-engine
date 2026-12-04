// Durable push-proposal store for Concord Code batches (CC-PL-13).
// Backs server/lib/code-push-governance.js (setProposalStore) with the
// cc_batches row of the batch the proposal pushes (migration 523:
// proposal_json, proposal_status). One live proposal per batch.
//
// A proposal with no batch (Proof's push, code.push-proposal-create, a
// ticket's push) goes to its own cc_push_proposals row (migration 533). On a
// DB without that table, save answers false and the proposal stays in memory,
// marked not durable.
//
// Every read and write is scoped by user_id. The approve claim is one
// conditional UPDATE (pending -> approving), so two approvals of the same
// proposal, even from two processes or after a restart, cannot both win.

export function createBatchProposalStore(db) {
  const byBatch = (id, userId) => db.prepare(
    "SELECT proposal_json FROM cc_batches WHERE user_id = ? AND json_extract(proposal_json, '$.id') = ?",
  ).get(String(userId), String(id));
  const hasOwnTable = () => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'cc_push_proposals'").get();
  const byOwn = (id, userId) => (hasOwnTable()
    ? db.prepare("SELECT proposal_json FROM cc_push_proposals WHERE id = ? AND user_id = ?").get(String(id), String(userId))
    : null);
  const byId = (id, userId) => byBatch(id, userId) || byOwn(id, userId);
  return {
    /** Persist an entry: a batch's into its batch row, any other into its own row. False when it could not be written. */
    save(entry) {
      if (!entry?.id || !entry.userId) return false;
      if (!entry.batchId) {
        if (!hasOwnTable()) return false;
        const r = db.prepare(
          `INSERT INTO cc_push_proposals (id, user_id, status, proposal_json) VALUES (?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET status = excluded.status, proposal_json = excluded.proposal_json, updated_at = unixepoch()
           WHERE cc_push_proposals.user_id = excluded.user_id`,
        ).run(entry.id, String(entry.userId), entry.status, JSON.stringify(entry));
        return r.changes === 1;
      }
      const r = db.prepare(
        `UPDATE cc_batches SET proposal_json = ?, proposal_status = ?, updated_at = unixepoch()
         WHERE id = ? AND user_id = ?
           AND (proposal_status IS NULL OR proposal_status NOT IN ('pending','approving') OR json_extract(proposal_json, '$.id') = ?)`,
      ).run(JSON.stringify(entry), entry.status, entry.batchId, String(entry.userId), entry.id);
      return r.changes === 1;
    },
    load(id, userId) {
      const row = byId(id, userId);
      if (!row) return null;
      try { return JSON.parse(row.proposal_json); } catch { return null; }
    },
    list(userId) {
      const rows = db.prepare("SELECT proposal_json FROM cc_batches WHERE user_id = ? AND proposal_json IS NOT NULL").all(String(userId));
      if (hasOwnTable()) rows.push(...db.prepare("SELECT proposal_json FROM cc_push_proposals WHERE user_id = ?").all(String(userId)));
      return rows
        .map((r) => { try { return JSON.parse(r.proposal_json); } catch { return null; } }).filter(Boolean);
    },
    /** Atomic pending -> approving. True only for the one caller that wins. */
    claimApprove(id, userId, approvedAt) {
      if (byOwn(id, userId)) {
        const own = db.prepare(
          `UPDATE cc_push_proposals SET status = 'approving',
             proposal_json = json_set(proposal_json, '$.status', 'approving', '$.approvedAt', ?), updated_at = unixepoch()
           WHERE id = ? AND user_id = ? AND status = 'pending'`,
        ).run(approvedAt, String(id), String(userId));
        return own.changes === 1;
      }
      const r = db.prepare(
        `UPDATE cc_batches SET proposal_status = 'approving',
           proposal_json = json_set(proposal_json, '$.status', 'approving', '$.approvedAt', ?), updated_at = unixepoch()
         WHERE user_id = ? AND proposal_status = 'pending' AND json_extract(proposal_json, '$.id') = ?`,
      ).run(approvedAt, String(userId), String(id));
      return r.changes === 1;
    },
  };
}
