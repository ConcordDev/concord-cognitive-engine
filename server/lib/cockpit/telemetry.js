// Failure telemetry on top of agent_action_log (no new table).
import { classifyFailure } from "./failure-taxonomy.js";
import { cockpitFlag } from "./flags.js";
import { recordAction } from "../agent-action-log.js";

/**
 * Record one tool outcome in agent_action_log. Never throws, never awaits the caller.
 * @param {object} db
 * @param {{ userId: string, sessionId?: string|null, surface: string, call: {tool:string, params?:object}, result: object }} e
 */
export function recordToolOutcomeEvent(db, e) {
  try {
    if (!cockpitFlag("TELEMETRY") || !db || !e?.userId || !e.call || !e.result) return;
    const failedCheck = e.call.tool === "run_recipe" && e.result.passed === false;
    const p = recordAction(db, {
      userId: e.userId,
      sessionId: e.sessionId || null,
      action: `tool:${e.call.tool}`,
      input: e.call.params ?? null,
      output: e.result.result ?? e.result.error ?? null,
      tool: e.call.tool,
      outcome: failedCheck ? `error:verify_failed|${e.surface}` :
        e.result.ok ? `ok|${e.surface}` : `error:${classifyFailure(e.result).class}|${e.surface}`,
    });
    if (p && typeof p.catch === "function") p.catch(() => {});
  } catch { /* telemetry never blocks a turn */ }
}

/**
 * @param {object} db
 * @param {{ userId?: string|null, sinceSec: number }} q   userId null means all users
 */
export function failureCounts(db, q) {
  try {
    const params = [q.sinceSec];
    let sql = "SELECT tool, outcome FROM agent_action_log WHERE created_at >= ? AND action LIKE 'tool:%'";
    if (q.userId) { sql += " AND user_id = ?"; params.push(q.userId); }
    sql += " ORDER BY created_at DESC LIMIT 50001";
    const rows = db.prepare(sql).all(...params);
    const truncated = rows.length > 50000;
    if (truncated) rows.pop();
    const byClass = Object.create(null);
    const byTool = Object.create(null);
    let failed = 0;
    for (const row of rows) {
      const outcome = String(row.outcome || "");
      const tool = row.tool || "unknown";
      const t = (byTool[tool] ||= { calls: 0, failed: 0 });
      t.calls += 1;
      if (outcome === "ok" || outcome.startsWith("ok|")) continue;
      failed += 1;
      t.failed += 1;
      const m = /^error:([a-z_]+)/.exec(outcome);
      const cls = m ? m[1] : "unclassified";
      byClass[cls] = (byClass[cls] || 0) + 1;
    }
    return { ok: true, total: rows.length, failed, truncated, byClass: { ...byClass }, byTool: { ...byTool } };
  } catch {
    return { ok: false, reason: "no_table" };
  }
}

export function runMetrics(db, { sinceSec, userId }) {
    const filter = `r.created_at >= ?${userId ? " AND r.user_id = ?" : ""}`;
    const args = userId ? [sinceSec, userId] : [sinceSec];
    const totals = db.prepare(`SELECT COUNT(*) AS runs, COUNT(*) FILTER (WHERE status='done') AS completed,
      COUNT(*) FILTER (WHERE status='failed') AS failed, COUNT(*) FILTER (WHERE status='cancelled') AS cancelled,
      SUM(json_extract(usage_json,'$.modelCalls')) AS modelCalls,
      SUM(json_extract(usage_json,'$.toolCalls')) AS toolCalls,
      SUM(json_extract(usage_json,'$.pricedCalls')) AS pricedCalls,
      SUM(json_extract(usage_json,'$.estimatedUsd')) AS estimatedUsd,
      AVG(finished_at-created_at) AS meanTerminalSeconds
      FROM cockpit_runs r WHERE ${filter}`).get(...args);
    const steps = db.prepare(`SELECT COALESCE(SUM(MAX(0,s.attempts-1)),0) AS retries,
      COUNT(*) FILTER (WHERE s.status='done' AND s.receipt_json IS NOT NULL) AS receipted
      FROM cockpit_runs r JOIN cockpit_steps s ON s.run_id=r.id AND s.plan_version=r.plan_version WHERE ${filter}`).get(...args);
    const terminal = totals.completed + totals.failed + totals.cancelled;
    return { ...totals, ...steps, completionRate: terminal ? totals.completed / terminal : null,
      estimatedUsd: totals.pricedCalls ? totals.estimatedUsd : null };
}
