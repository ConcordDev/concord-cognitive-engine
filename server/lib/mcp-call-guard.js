// server/lib/mcp-call-guard.js
//
// Admission control for POST /mcp/call.
//
// Why not a wall-clock Promise.race timeout (Option A): macros run in-process
// through callMCPTool → runMacro / lens handlers with no AbortSignal plumbing.
// Racing a timer would return early to the HTTP client while the work keeps
// occupying the event loop (and retries would amplify load). That is the
// documented antipattern in embodied/npc-dialogue.js. Interruption is unsafe.
//
// What this does (Option B):
//   1. Cap concurrent /mcp/call executions (env CONCORD_MCP_CALL_MAX_CONCURRENT).
//      Excess calls get 503 busy_retry + Retry-After — same shape as load-shed.
//   2. Log each admitted call's tool name + durationMs for future tuning.
//
// In-budget calls keep identical semantics and results. This module does not
// wrap dispatchMCP for non-HTTP callers (mission runtime, organs).

import logger from "../logger.js";
import { makeActorActionCap } from "./agent-guardrails.js";

const DEFAULT_MAX_CONCURRENT = 8;
const DEFAULT_RETRY_AFTER_S = 5;

let _active = 0;
const _activeByActor = new Map(); // actorId → in-flight count
/** @type {((entry: {tool:string, durationMs:number, ok:boolean}) => void) | null} */
let _logSinkForTest = null;

function _positiveInt(raw, fallback) {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : fallback;
}

// Per-account rate cap for /mcp/call (concurrency alone lets one account
// hammer sequentially without bound). Keyed by account id, else client IP.
const _rateCap = makeActorActionCap({
  perActorPerMin: Math.max(10, Number(process.env.CONCORD_MCP_CALL_RATE) || 120),
});
export function tryConsumeMcpCallRate(actorKey) {
  return _rateCap.tryConsume(String(actorKey || "mcp:anon"));
}

export function getMcpCallMaxConcurrent() {
  return _positiveInt(process.env.CONCORD_MCP_CALL_MAX_CONCURRENT, DEFAULT_MAX_CONCURRENT);
}

export function getMcpCallRetryAfterS() {
  return _positiveInt(process.env.CONCORD_MCP_CALL_RETRY_AFTER_S, DEFAULT_RETRY_AFTER_S);
}

export function getMcpCallActiveCount() {
  return _active;
}

export function getMcpCallMaxPerActor() {
  return _positiveInt(process.env.CONCORD_MCP_CALL_MAX_PER_ACTOR, 4);
}

/**
 * Try to admit one /mcp/call execution slot.
 * @returns {{ ok: true } | { ok: false, retryAfterS: number, body: object }}
 */
export function tryAcquireMcpCall(actorId = null) {
  const limit = getMcpCallMaxConcurrent();
  // Per-account ceiling inside the global one: a single account must not be
  // able to occupy every slot and starve everyone else.
  if (actorId && (_activeByActor.get(actorId) || 0) >= getMcpCallMaxPerActor()) {
    const retryAfterS = getMcpCallRetryAfterS();
    return {
      ok: false,
      retryAfterS,
      body: {
        ok: false,
        error: "service_overloaded",
        code: "busy_retry",
        message: "Too many concurrent calls for this account. Retry shortly.",
        reason: "mcp_call_per_actor_concurrency_cap",
        active: _activeByActor.get(actorId) || 0,
        limit: getMcpCallMaxPerActor(),
        retryAfterS,
      },
    };
  }
  if (_active >= limit) {
    const retryAfterS = getMcpCallRetryAfterS();
    return {
      ok: false,
      retryAfterS,
      body: {
        ok: false,
        error: "service_overloaded",
        code: "busy_retry",
        message: "Server is busy. Retry shortly.",
        reason: "mcp_call_concurrency_cap",
        active: _active,
        limit,
        retryAfterS,
      },
    };
  }
  _active += 1;
  if (actorId) _activeByActor.set(actorId, (_activeByActor.get(actorId) || 0) + 1);
  return { ok: true };
}

export function releaseMcpCall(actorId = null) {
  _active = Math.max(0, _active - 1);
  if (actorId) {
    const next = (_activeByActor.get(actorId) || 0) - 1;
    if (next <= 0) _activeByActor.delete(actorId); else _activeByActor.set(actorId, next);
  }
}

function _logDuration(tool, durationMs, ok) {
  const entry = { tool: String(tool || ""), durationMs, ok: ok !== false };
  if (typeof _logSinkForTest === "function") {
    try { _logSinkForTest(entry); } catch { /* test sink must not break prod path */ }
  }
  try {
    logger.log("info", "mcp", "mcp/call duration", entry);
  } catch { /* logging never fails the call */ }
}

/**
 * Run an admitted /mcp/call body under the concurrency cap + duration log.
 * Rejects admission without invoking `fn` when the cap is full.
 *
 * @param {string} tool
 * @param {() => Promise<any>} fn
 * @returns {Promise<
 *   | { admitted: true, result: any, durationMs: number }
 *   | { admitted: false, status: 503, retryAfterS: number, body: object }
 * >}
 */
export async function runGuardedMcpCall(tool, fn, { actorId = null } = {}) {
  const gate = tryAcquireMcpCall(actorId);
  if (!gate.ok) {
    return {
      admitted: false,
      status: 503,
      retryAfterS: gate.retryAfterS,
      body: gate.body,
    };
  }
  const started = Date.now();
  let result;
  let ok = true;
  try {
    result = await fn();
    ok = result?.ok !== false;
    return { admitted: true, result, durationMs: Date.now() - started };
  } catch (err) {
    ok = false;
    throw err;
  } finally {
    const durationMs = Date.now() - started;
    releaseMcpCall(actorId);
    _logDuration(tool, durationMs, ok);
  }
}

/** @param {((entry: {tool:string, durationMs:number, ok:boolean}) => void) | null} sink */
export function _setMcpCallLogSinkForTest(sink) {
  _logSinkForTest = sink;
}

export function _resetMcpCallGuardForTest() {
  _active = 0;
  _activeByActor.clear();
  _logSinkForTest = null;
  delete process.env.CONCORD_MCP_CALL_MAX_CONCURRENT;
  delete process.env.CONCORD_MCP_CALL_RETRY_AFTER_S;
  delete process.env.CONCORD_MCP_CALL_MAX_PER_ACTOR;
}
