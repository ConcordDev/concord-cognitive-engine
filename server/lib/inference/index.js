// server/lib/inference/index.js
// @concord/inference — unified entry point for all brain calls.
// Replaces direct Ollama fetch() calls across the codebase with a typed,
// traced, royalty-aware, VRAM-managed inference interface.
//
// Self-training integration (Layer 1 convergence):
//  - Consults brain_active_models via getActiveBrainModel so the daily
//    Modelfile refresh in lib/brain-training/runner.js takes effect on
//    every inference call (was previously bypassed — only callBrain
//    used the lookup, splitting the corpus across two paths).
//  - Logs every successful call into brain_interactions for the
//    outcome resolver to score later (was previously unwired — the
//    inference module's ~20 call sites in emergent modules were
//    invisible to brain training).

import crypto from "node:crypto";
import { selectBrain, markBrainAvailable, markBrainUnavailable } from "./router.js";
import { assembleContext } from "./context-assembler.js";
import { pickTools } from "./tool-picker.js";
import { runAgentLoop } from "./agent-loop.js";
import { acquire } from "./semaphore.js";
import { emit as traceEmit } from "./tracer.js";
import { spansArePersisted } from "./thread-manager.js";
import { emitRoyaltyEvent, computeContributors } from "./royalty-hook.js";
import { parseCallerId, admitExecution } from "../background-governor.js";
import { BRAIN_CONFIG } from "../brain-config.js";
import { currentAiCaller } from "../ai-caller.js";
import { isBackgroundAiCall } from "../ai-allowance.js";
import { backgroundAiRefusal, isHeldBack, runAsBackground } from "../background-ai.js";

/**
 * @param {import('./types.js').InferRequest} req
 * @param {object} [db] - optional better-sqlite3 instance for DTU lookups
 * @returns {Promise<import('./types.js').InferResponse>}
 */
export async function infer(req, db) {
  // Background (non-user-facing) callers — `emergent:<id>:<kind>` — go
  // through the background governor. A denial returns an empty, typed
  // response (error: "bg_governor_denied:<reason>") rather than throwing,
  // so every existing caller's `result.error` handling records it.
  const bg = req && !req.brainOverride ? parseCallerId(req.callerId) : null;
  if (!bg) return _infer(req, db);
  // If nobody asked for this, stop before a brain is probed or a prompt built.
  const paused = isBackgroundAiCall(currentAiCaller()) ? backgroundAiRefusal(bg.kind) : null;
  if (paused) return deniedResponse(req, { reason: `background_ai_${paused}`, mode: "enforce" });
  // Route to the dedicated background brain when one is configured
  // (BRAIN_BACKGROUND_URL). CONCORD_BG_BRAIN=0 keeps the caller's role.
  // Routed calls are new under the governor, so they are enforced even in
  // shadow mode: a down background brain pauses them (no fallback).
  const toBackground = !!BRAIN_CONFIG.background && process.env.CONCORD_BG_BRAIN !== "0";
  // A sampled quality critique follows the agent's own call by design, so it
  // must not be refused by that agent's per-agent rate limit.
  const gate = admitExecution({ kind: bg.kind, agentId: bg.agentId, enforce: toBackground, skipAgentRate: bg.kind === "critique" });
  if (!gate.allow) {
    return deniedResponse(req, gate);
  }
  const routed = toBackground ? { ...req, role: "background" } : req;
  try {
    const out = await runAsBackground(bg.kind, () => _infer(routed, db), { inner: true, admitted: true });
    gate.release({ ok: !out?.error, error: out?.error });
    return out;
  } catch (err) {
    gate.release({ ok: false, error: err?.code || err?.message || "error" });
    throw err;
  }
}

function deniedResponse(req, gate) {
  return {
    inferenceId: req.traceId || `inf_${crypto.randomBytes(8).toString("hex")}`,
    brainUsed: null, modelUsed: null, steps: [], finalText: "", toolCalls: [],
    dtuContributors: [], tokensIn: 0, tokensOut: 0, latencyMs: 0, fallbacksUsed: [],
    error: `bg_governor_denied:${gate.reason}`,
    governor: { reason: gate.reason, mode: gate.mode },
  };
}

async function _infer(req, db) {
  const inferenceId = req.traceId || `inf_${crypto.randomBytes(8).toString("hex")}`;
  const startedAt = Date.now();

  traceEmit("start", inferenceId, {
    role: req.role,
    callerId: req.callerId,
    lensId: req.lensContext?.lens,
    scope: "public",
  });

  try {
    // Select brain with fallback
    const { handle, fallbacksUsed } = await selectBrain(req.role || "conscious", {
      brainOverride: req.brainOverride,
    });

    // Layer 1 wire: consult brain_active_models for the daily-refreshed
    // model tag. Falls back to handle.model when no swap has happened
    // yet (or db unavailable). The lookup is fail-safe.
    let activeModel = handle.model;
    if (db) {
      try {
        const { getActiveBrainModel } = await import("../brain-training/runner.js");
        activeModel = getActiveBrainModel(db, handle.name, handle.model);
      } catch { /* fall back to static handle.model */ }
    }

    // Assemble context
    const messages = await assembleContext(req, db);

    // Pick tools
    const tools = req.toolScope?.length
      ? await pickTools(req.intent, req.toolScope, req.toolBudget)
      : [];

    // Acquire VRAM slot
    const slot = await acquire(handle.name);
    let loopResult;

    try {
      loopResult = await runAgentLoop(
        { ...handle, model: activeModel },
        messages,
        tools,
        {
          maxSteps: req.maxSteps,
          stopWhen: req.stopWhen,
          signal: req.signal,
        },
      );
      markBrainAvailable(handle.name);
    } catch (err) {
      markBrainUnavailable(handle.name);
      throw err;
    } finally {
      slot.release();
    }

    // Told to wait (lib/background-ai.js): not a failure, so nothing is recorded.
    if (isHeldBack(loopResult.error)) return deniedResponse(req, { reason: loopResult.error, mode: "enforce" });

    const latencyMs = Date.now() - startedAt;
    const dtuContributors = computeContributors(req.dtuRefs, loopResult.steps);

    // Async royalty credit (non-blocking)
    emitRoyaltyEvent(inferenceId, dtuContributors, db);

    // Layer 1 wire: log to brain_interactions so the outcome resolver +
    // daily refresh see this call. Fail-safe — never blocks the user
    // path. Caller can attach _userId via req.callerId, _domain via
    // req.lensContext.lens. The intent is free text, never a domain.
    let interactionId = null;
    if (db) {
      try {
        const { logBrainInteraction } = await import("../brain-training/interaction-log.js");
        interactionId = logBrainInteraction(db, {
          brainId:   handle.name,
          userId:    req.callerId || null,
          prompt:    { messages, intent: req.intent, lens: req.lensContext?.lens },
          response:  { content: loopResult.finalText || "", model: activeModel, steps: loopResult.steps?.length || 0 },
          domain:    req.lensContext?.lens || null,
          latencyMs,
          tokensIn:  loopResult.tokensIn || 0,
          tokensOut: loopResult.tokensOut || 0,
        });
      } catch { /* logging never blocks */ }
    }

    /** @type {import('./types.js').InferResponse} */
    const response = {
      inferenceId,
      brainUsed: handle.name,
      modelUsed: activeModel,
      steps: loopResult.steps,
      finalText: loopResult.finalText || "",
      toolCalls: loopResult.toolCalls || [],
      dtuContributors,
      tokensIn: loopResult.tokensIn || 0,
      tokensOut: loopResult.tokensOut || 0,
      latencyMs,
      fallbacksUsed,
    };

    if (loopResult.terminated) response.terminated = loopResult.terminated;
    if (loopResult.error) response.error = loopResult.error;
    if (interactionId) response._interactionId = interactionId;

    traceEmit("finish", inferenceId, {
      role: req.role,
      callerId: req.callerId,
      lensId: req.lensContext?.lens,
      brainUsed: handle.name,
      modelUsed: activeModel,
      tokensIn: response.tokensIn,
      tokensOut: response.tokensOut,
      latencyMs,
      stepCount: loopResult.steps.length,
      terminated: loopResult.terminated,
      error: loopResult.error,
    });

    if (db) {
      try {
        const { meterInferenceWithBilling } = await import("../runtime/inference-billing-bridge.js");
        meterInferenceWithBilling(db, {
          inferenceId,
          spanType: "infer",
          brainUsed: handle.name,
          modelUsed: activeModel,
          tokensIn: response.tokensIn,
          tokensOut: response.tokensOut,
          latencyMs,
          stepCount: loopResult.steps?.length || 0,
          callerId: req.callerId,
          lensId: req.lensContext?.lens,
          path: req.path || req.econPath,
          missionId: req.missionId,
          stepIndex: req.stepIndex,
          usage: loopResult.usage,
          role: req.role,
          error: loopResult.error,
          spanStored: spansArePersisted(),
        });
      } catch { /* metering never blocks */ }
    }

    return response;
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    traceEmit("failure", inferenceId, {
      callerId: req.callerId,
      role: req.role,
      error: err?.message,
      latencyMs,
    });
    throw err;
  }
}

/**
 * Streaming inference — returns an async generator of text chunks.
 * Uses SSE-style chunked output from Ollama /api/chat with stream:true.
 *
 * @param {import('./types.js').InferRequest} req
 * @param {object} [db]
 * @returns {AsyncGenerator<{text?: string, done?: boolean, error?: string}>}
 */
export async function* inferStream(req, db) {
  const inferenceId = req.traceId || `inf_${crypto.randomBytes(8).toString("hex")}`;
  const startedAt = Date.now();

  traceEmit("start", inferenceId, { role: req.role, callerId: req.callerId, scope: "public" });

  const { handle, fallbacksUsed } = await selectBrain(req.role || "conscious", {
    brainOverride: req.brainOverride,
  });

  const messages = await assembleContext(req, db);
  const config = (await import("../brain-config.js")).BRAIN_CONFIG[handle.name];
  const url = `${handle.url}/api/chat`;

  const body = JSON.stringify({
    model: handle.model,
    stream: true,
    messages: messages.map(m => ({ role: m.role, content: m.content })),
    options: { temperature: req.temperature ?? config?.temperature ?? 0.7 },
  });

  const slot = await acquire(handle.name);
  let tokensIn = 0;
  let tokensOut = 0;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      signal: req.signal,
    });

    if (!res.ok) {
      traceEmit("failure", inferenceId, { role: req.role, callerId: req.callerId, brainUsed: handle.name, error: `Brain HTTP ${res.status}`, latencyMs: Date.now() - startedAt });
      yield { error: `Brain HTTP ${res.status}` };
      return;
    }

    markBrainAvailable(handle.name);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const lines = decoder.decode(value, { stream: true }).split("\n").filter(Boolean);
      for (const line of lines) {
        try {
          const j = JSON.parse(line);
          if (j.message?.content) yield { text: j.message.content };
          if (j.done) {
            tokensIn = j.prompt_eval_count || tokensIn;
            tokensOut = j.eval_count || tokensOut;
            const latencyMs = Date.now() - startedAt;
            traceEmit("finish", inferenceId, {
              role: req.role, callerId: req.callerId, lensId: req.lensContext?.lens,
              brainUsed: handle.name, modelUsed: handle.model, latencyMs, tokensIn, tokensOut,
            });
            if (db && (tokensIn > 0 || tokensOut > 0)) {
              try {
                const { meterInferenceWithBilling } = await import("../runtime/inference-billing-bridge.js");
                meterInferenceWithBilling(db, {
                  inferenceId,
                  spanType: "infer_stream",
                  brainUsed: handle.name,
                  modelUsed: handle.model,
                  provider: "ollama",
                  tokensIn,
                  tokensOut,
                  latencyMs,
                  callerId: req.callerId,
                  lensId: req.lensContext?.lens,
                  path: req.path || req.econPath,
                  billingSource: "provider",
                  role: req.role,
                  spanStored: spansArePersisted(),
                });
              } catch { /* metering never blocks */ }
            }
            yield { done: true };
            return;
          }
        } catch { /* skip malformed line */ }
      }
    }
  } catch (err) {
    markBrainUnavailable(handle.name);
    traceEmit("failure", inferenceId, { role: req.role, callerId: req.callerId, brainUsed: handle.name, error: err?.message, latencyMs: Date.now() - startedAt });
    yield { error: err?.message || "stream_error" };
  } finally {
    slot.release();
  }
}

// Re-export supporting utilities for callers that need direct access
export { getVramState } from "./semaphore.js";
export { getSpans, addListener } from "./tracer.js";
export { selectBrain } from "./router.js";
