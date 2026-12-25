// server/lib/autonomy/runs.js
//
// The record of what Concord did by itself (table autonomy_runs, migration
// 553). Every try is written, with the reason when nothing came of it. The
// daily limit is counted from here, so it survives a restart.

import { randomUUID } from "node:crypto";

/** @returns {{ id: string, ok: boolean, status: string, reason?: string, outputId?: string }} */
export function recordRun(db, { job, actorId, status, reason = null, outputId = null, detail = {}, now = Date.now() }) {
  const id = randomUUID();
  db.prepare("INSERT INTO autonomy_runs (id, job, actor_id, status, reason, output_id, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(id, job, actorId, status, reason, outputId, JSON.stringify(detail), now);
  return { id, ok: status === "done", status, ...(reason ? { reason } : {}), ...(outputId ? { outputId } : {}) };
}

/** When this job last tried, in ms. 0 for never. */
export const lastRunAt = (db, job) => db.prepare("SELECT MAX(created_at) AS at FROM autonomy_runs WHERE job = ?").get(job).at || 0;

/** The newest finished runs of a job, with their details. */
export const recentRuns = (db, job, limit = 50) => db.prepare("SELECT * FROM autonomy_runs WHERE job = ? AND status = 'done' ORDER BY created_at DESC, rowid DESC LIMIT ?").all(job, limit)
  .map((r) => ({ ...r, detail: JSON.parse(r.detail_json) }));
