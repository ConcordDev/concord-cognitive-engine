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

import { currentAiCaller } from "./ai-caller.js";
import { isBackgroundAiCall } from "./ai-allowance.js";
import { backgroundAiLevel, sampleBackgroundRow } from "./background-ai.js";
import { aggregateCosts, formatCost } from "./inference/cost-model.js";

/**
 * Calls nobody asked for keep one full row in a hundred; a person's calls keep
 * every row. Exact daily counts stay in ai_usage_daily (lib/ai-allowance.js).
 * @returns {{keep: boolean, oneIn: number}|null} null = keep it, it stands for itself
 */
export function sampleRow(callId) {
  return backgroundAiLevel() && isBackgroundAiCall(currentAiCaller()) ? sampleBackgroundRow(callId) : null;
}

/**
 * Write one inference span. Best-effort; a minimal build without the table is a
 * silent no-op. Never throws.
 * @param {object} span { inferenceId, spanType, brainUsed, modelUsed, tokensIn,
 *                        tokensOut, latencyMs, stepCount?, toolName?, lensId?, callerId?, error? }
 */
export function recordInferenceSpan(db, span = {}) {
  if (!db || !span) return { ok: false };
  try {
    const id = String(span.inferenceId || `inf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const sample = sampleRow(id);
    if (sample && !sample.keep) return { ok: true, sampledOut: true };
    db.prepare(`
      INSERT INTO inference_spans
        (inference_id, span_type, brain_used, model_used, tokens_in, tokens_out,
         latency_ms, step_count, tool_name, lens_id, caller_id, error)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      `${span.spanType || "chat"}${sample?.oneIn > 1 ? `:1in${sample.oneIn}` : ""}`,
      span.brainUsed || null, span.modelUsed || null,
      Math.max(0, Number(span.tokensIn) || 0), Math.max(0, Number(span.tokensOut) || 0),
      Math.max(0, Number(span.latencyMs) || 0), Math.max(0, Number(span.stepCount) || 0),
      span.toolName || null, span.lensId || null, span.callerId || null,
      span.error ? String(span.error).slice(0, 500) : null,
    );
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

/**
 * Aggregate the cost story over a window. Returns call count, token totals, a per-brain
 * breakdown, and the dollar cost (via the existing cost-model). This is the artifact the
 * /api/admin/inference-costs route + /lenses/ops-telemetry surface.
 */
export function aggregateInferenceCosts(db, { sinceHours = 24 } = {}) {
  const empty = { calls: 0, tokensIn: 0, tokensOut: 0, byBrain: {}, costUsd: 0, costLabel: "$0", sinceHours };
  if (!db) return empty;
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
  // A sampled background row ("infer:1in100") stands for that many calls.
  let calls = 0;
  rows = rows.map((r) => {
    const n = Number(/:1in(\d+)$/.exec(r.span_type || "")?.[1]) || 1;
    calls += n;
    return n === 1 ? r : { ...r, weight: n, tokens_in: (Number(r.tokens_in) || 0) * n, tokens_out: (Number(r.tokens_out) || 0) * n };
  });

  let tokensIn = 0, tokensOut = 0;
  const byBrain = {};
  for (const r of rows) {
    tokensIn += Number(r.tokens_in) || 0;
    tokensOut += Number(r.tokens_out) || 0;
    const b = r.brain_used || "unknown";
    if (!byBrain[b]) byBrain[b] = { calls: 0, tokensIn: 0, tokensOut: 0 };
    byBrain[b].calls += r.weight || 1;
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
