// Durable push-proposal store for Concord Code batches (CC-PL-13).
// Backs server/lib/code-push-governance.js (setProposalStore) with the
// cc_batches row of the batch the proposal pushes (migration 523:
// proposal_json, proposal_status). One live proposal per batch.
//
// Every read and write is scoped by user_id. The approve claim is one
// conditional UPDATE (pending -> approving), so two approvals of the same
// proposal, even from two processes or after a restart, cannot both win.

export function createBatchProposalStore(db) {
  const byId = (id, userId) => db.prepare(
    "SELECT proposal_json FROM cc_batches WHERE user_id = ? AND json_extract(proposal_json, '$.id') = ?",
  ).get(String(userId), String(id));
  return {
    /** Persist an entry into its batch row. False when the batch is missing, not the user's, or holds a live proposal. */
    save(entry) {
      if (!entry?.batchId) return false;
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
      return db.prepare("SELECT proposal_json FROM cc_batches WHERE user_id = ? AND proposal_json IS NOT NULL").all(String(userId))
        .map((r) => { try { return JSON.parse(r.proposal_json); } catch { return null; } }).filter(Boolean);
    },
    /** Atomic pending -> approving. True only for the one caller that wins. */
    claimApprove(id, userId, approvedAt) {
      const r = db.prepare(
        `UPDATE cc_batches SET proposal_status = 'approving',
           proposal_json = json_set(proposal_json, '$.status', 'approving', '$.approvedAt', ?), updated_at = unixepoch()
         WHERE user_id = ? AND proposal_status = 'pending' AND json_extract(proposal_json, '$.id') = ?`,
      ).run(approvedAt, String(userId), String(id));
      return r.changes === 1;
    },
  };
}
