// server/lib/emergents/quality/track.js
// Quality feedback loop: records outcomes, adjusts trust, detects patterns.

import crypto from "node:crypto";

// ── Outcome recording ─────────────────────────────────────────────────────────

/**
 * How many approvals leave a history row. CONCORD_QUALITY_APPROVAL_SAMPLE,
 * 0 to 1, default 0.01: approvals were nearly every row in a 676 MB table.
 */
export function approvalSampleRate() {
  const n = Number(process.env.CONCORD_QUALITY_APPROVAL_SAMPLE || NaN);
  return n >= 0 && n <= 1 ? n : 0.01;
}

/**
 * Insert a quality outcome record. `sample` below 1 keeps that share of them,
 * and each kept row says how many it stands for (stages.sampledOneIn).
 * Returns the new record id, or null when it wasn't kept or failed.
 */
export function recordQualityOutcome({ emergentId, taskId, artifactId, decision, stages, qualityScore }, db, { sample = 1, random = Math.random } = {}) {
  if (!db || !emergentId || (sample < 1 && random() >= sample)) return null;
  const id = "qh_" + crypto.randomBytes(8).toString("hex");
  try {
    db.prepare(`
      INSERT INTO emergent_quality_history
        (id, emergent_id, task_id, artifact_id, decision, quality_score, stages_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      emergentId,
      taskId || null,
      artifactId || null,
      decision,
      typeof qualityScore === "number" ? qualityScore : 0,
      JSON.stringify(sample < 1 ? { ...stages, sampledOneIn: Math.round(1 / sample) } : stages || {}),
      Date.now(),
    );
    return id;
  } catch {
    return null;
  }
}

// ── Trust adjustment ──────────────────────────────────────────────────────────

/**
 * Adjust the emergent_trust row based on quality outcome.
 * approve → verified_action_count++
 * reject  → violation_count++
 */
export function updateTrustFromOutcome(emergentId, decision, db) {
  if (!db || !emergentId) return;
  try {
    if (decision === "approve") {
      db.prepare(`
        UPDATE emergent_trust
        SET verified_action_count = verified_action_count + 1,
            last_updated = datetime('now')
        WHERE emergent_id = ?
      `).run(emergentId);
    } else if (decision === "reject") {
      db.prepare(`
        UPDATE emergent_trust
        SET violation_count = violation_count + 1,
            last_updated = datetime('now')
        WHERE emergent_id = ?
      `).run(emergentId);
    }
  } catch {
    // Row may not exist yet; non-fatal
  }
}

// ── Pattern detection ─────────────────────────────────────────────────────────

/**
 * Detect systemic quality problems for an emergent.
 * Returns { healthy: boolean, rejectionRate: number, window: number }.
 */
export function detectQualityPatterns(emergentId, db, { window = 10 } = {}) {
  if (!db || !emergentId) return { healthy: true, rejectionRate: 0, window: 0 };
  try {
    const rows = db.prepare(`
      SELECT decision, stages_json FROM emergent_quality_history
      WHERE emergent_id = ?
      ORDER BY created_at DESC
      LIMIT ?
    `).all(emergentId, window);

    if (!rows.length) return { healthy: true, rejectionRate: 0, window: 0 };

    const rejections = rows.filter(r => r.decision === "reject").length;
    // A sampled approval stands for the ones that weren't kept.
    const total = rows.reduce((n, r) => n + (Number(/"sampledOneIn":(\d+)/.exec(r.stages_json || "")?.[1]) || 1), 0);
    const rejectionRate = rejections / total;
    return {
      healthy: rejectionRate < 0.5,
      rejectionRate: Math.round(rejectionRate * 100) / 100,
      window: rows.length,
    };
  } catch {
    return { healthy: true, rejectionRate: 0, window: 0 };
  }
}
