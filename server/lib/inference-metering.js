// server/lib/inference-metering.js
//
// Wave 7 / Track D2 — token metering that PROVES the cost story. The inference_spans
// table (mig 058) has existed but nothing wrote to it, so the IP claim ("a thousand
// NPCs for the cost of ten") was unmeasured. This is the missing WRITER + the
// aggregation a buyer needs: "N actors ran M ticks for K LLM calls / T tokens / $C".
//
// recordInferenceSpan is the centralized hook every LLM call site calls (route it
// through the queue/selectBrain path so it can't be bypassed). It NEVER throws —
// metering must never break inference.
//
//   recordInferenceSpan(db, span)               -> { ok }
//   aggregateInferenceCosts(db, { sinceHours })  -> { calls, tokensIn, tokensOut, byBrain, costUsd, ... }

import { aggregateCosts, formatCost } from "./inference/cost-model.js";
import { createCallTally, isBackgroundCall } from "./inference/call-tally.js";

// Background calls get one row per this many (1 = a row for every call).
// Errors and calls a person is waiting for always get their own row.
const spanEvery = () => Math.max(1, Math.floor(Number(process.env.CONCORD_BG_SPAN_EVERY)) || 100);

// Ids that change with every call or every character would give each its own
// row, so the kind of caller is kept and the id is not.
function callerGroup(callerId) {
  const parts = String(callerId || "").split(":");
  if (parts[0] === "emergent") return `emergent:*:${parts[2] || "other"}`;
  if (["npc", "sub-cognition", "a2a"].includes(parts[0])) return `${parts[0]}:*`;
  return callerId || null;
}

const _spanTally = createCallTally({
  sums: ["tokensIn", "tokensOut", "latencyMs", "stepCount"],
  every: spanEvery,
  write: (db, row) => insertSpan(db, {
    ...row,
    latencyMs: Math.round(row.latencyMs / row.calls),
    stepCount: Math.round(row.stepCount / row.calls),
  }),
});

/**
 * Record one inference. Background calls are counted together (see spanEvery);
 * everything else is one row per call. Best-effort; a minimal build without the
 * table is a silent no-op. Never throws.
 * @param {object} span { inferenceId, spanType, brainUsed, modelUsed, tokensIn,
 *                        tokensOut, latencyMs, stepCount?, toolName?, lensId?, callerId?, role?, error? }
 */
export function recordInferenceSpan(db, span = {}) {
  if (!db || !span) return { ok: false };
  if (!span.error && spanEvery() > 1 && isBackgroundCall(span)) {
    const callerId = callerGroup(span.callerId);
    const key = [span.spanType, span.brainUsed, span.modelUsed, span.toolName, span.lensId, callerId].join("|");
    _spanTally.add(db, key, { ...span, callerId });
    return { ok: true, tallied: true };
  }
  return insertSpan(db, span);
}

function insertSpan(db, span) {
  try {
    const calls = Number(span.calls) || 1;
    // `calls` is named only when it matters, so a table from before the column still works.
    const stmt = calls > 1
      ? db.prepare(`
      INSERT INTO inference_spans
        (inference_id, span_type, brain_used, model_used, tokens_in, tokens_out,
         latency_ms, step_count, tool_name, lens_id, caller_id, error, calls)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
      : db.prepare(`
      INSERT INTO inference_spans
        (inference_id, span_type, brain_used, model_used, tokens_in, tokens_out,
         latency_ms, step_count, tool_name, lens_id, caller_id, error)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      String(span.inferenceId || `inf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`),
      String(span.spanType || "chat"),
      span.brainUsed || null, span.modelUsed || null,
      Math.max(0, Number(span.tokensIn) || 0), Math.max(0, Number(span.tokensOut) || 0),
      Math.max(0, Number(span.latencyMs) || 0), Math.max(0, Number(span.stepCount) || 0),
      span.toolName || null, span.lensId || null, span.callerId || null,
      span.error ? String(span.error).slice(0, 500) : null,
      ...(calls > 1 ? [calls] : []),
    );
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

/** Write the background calls still held in memory, so a read sees them. */
export function flushSpanTally(db) { _spanTally.flush(db); }

/**
 * Aggregate the cost story over a window. Returns call count, token totals, a per-brain
 * breakdown, and the dollar cost (via the existing cost-model). This is the artifact the
 * /api/admin/inference-costs route + /lenses/ops-telemetry surface.
 */
export function aggregateInferenceCosts(db, { sinceHours = 24 } = {}) {
  const empty = { calls: 0, tokensIn: 0, tokensOut: 0, byBrain: {}, costUsd: 0, costLabel: "$0", sinceHours };
  if (!db) return empty;
  flushSpanTally(db);
  let rows = [];
  try {
    rows = db.prepare(`
      SELECT * FROM inference_spans
      WHERE recorded_at >= datetime('now', ?)
    `).all(`-${Math.max(1, Number(sinceHours) || 24)} hours`);
  } catch {
    return empty;
  }
  if (!rows.length) return empty;

  let calls = 0, tokensIn = 0, tokensOut = 0;
  const byBrain = {};
  for (const r of rows) {
    const n = Number(r.calls) || 1;
    calls += n;
    tokensIn += Number(r.tokens_in) || 0;
    tokensOut += Number(r.tokens_out) || 0;
    const b = r.brain_used || "unknown";
    if (!byBrain[b]) byBrain[b] = { calls: 0, tokensIn: 0, tokensOut: 0 };
    byBrain[b].calls += n;
    byBrain[b].tokensIn += Number(r.tokens_in) || 0;
    byBrain[b].tokensOut += Number(r.tokens_out) || 0;
  }

  let costUsd = 0;
  try { costUsd = aggregateCosts(rows).totalUsd; } catch { /* cost-model optional */ }

  return {
    calls,
    tokensIn, tokensOut,
    byBrain,
    costUsd,
    costLabel: formatCost(costUsd),
    sinceHours,
  };
}
