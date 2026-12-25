// server/lib/ai-checkpoint.js
//
// What happens to every request for a shared model, from any feature
// (called by lib/ollama-request-guard.js):
//   1. someone using their own key is answered by their key;
//   2. work nobody asked for keeps to the background pace (lib/background-ai.js);
//   3. everyone else draws on the daily allowance (lib/ai-allowance.js).
// A refusal comes back as a normal 429 with a plain message, so callers handle
// it like any other model error and nothing is sent.

import { currentAiCaller, withoutOwnKey } from "./ai-caller.js";
import { admitBackgroundAi, currentSubsystem, noteTarget, targetStopped } from "./background-ai.js";
import { reserveAiCall, isBackgroundAiCall, estimateTokens, meterResponse, aiAllowanceDb, aiAllowanceConfigured } from "./ai-allowance.js";
import { ownKeyProvider, chatFromModelRequest, modelResponseFrom } from "./own-key.js";

// Imported on first use: byo-router reaches back to modules that load this one.
let _router = null;

async function viaOwnKey({ caller, slot, body, generate, signal }) {
  const db = aiAllowanceDb();
  const provider = ownKeyProvider(db, caller.userId, slot);
  if (!provider) return null;
  _router ||= await import("./byo-router.js");
  const { messages, opts } = chatFromModelRequest(body, provider);
  const r = await withoutOwnKey(() => _router.brainChat({ db, userId: caller.userId, slot, messages, opts: { ...opts, ...(signal ? { signal } : {}) } }));
  return modelResponseFrom(r, { generate: { on: generate, json: Boolean(body.format) }, stream: body.stream !== false });
}

const refused = ({ error, message, retryAfterMs }) => new Response(JSON.stringify({ error, message, retryAfterMs }), {
  status: 429, headers: { "content-type": "application/json", "retry-after": String(Math.ceil(retryAfterMs / 1000)) },
});

/**
 * `target` names the model and path, so one that is down can be left alone.
 * @param {{ target?: string, slot: string, bodyText: string, generate: boolean, signal?: AbortSignal, send: () => Promise<Response> }} req
 */
export async function throughAiCheckpoint({ target = "", slot, bodyText, generate, signal, send }) {
  if (!aiAllowanceConfigured()) return send();
  let body;
  try { body = JSON.parse(bodyText); } catch { return send(); }
  // Loading or unloading a model asks it nothing.
  if (generate ? !body.prompt : !body.messages?.length) return send();
  const caller = currentAiCaller();
  if (caller && !caller.ownKeyBypass && caller.userId !== "anon") {
    const own = await viaOwnKey({ caller, slot, body, generate, signal });
    if (own) return own;
  }
  const subsystem = isBackgroundAiCall(caller) ? currentSubsystem() || caller?.feature || slot : null;
  if (subsystem) {
    const down = targetStopped(target);
    if (down) return refused({ error: "model_left_alone", message: "This model keeps failing, so background AI is waiting before trying it again.", retryAfterMs: down });
    const pace = admitBackgroundAi(subsystem);
    if (!pace.ok) return refused({ error: "background_ai_paused", message: `Background AI is waiting (${pace.reason}).`, retryAfterMs: 600_000 });
  }
  const estimate = estimateTokens(body);
  const held = reserveAiCall({ caller, slot, estimate, subsystem });
  if (!held.ok) return refused(held);
  try {
    const promptOnly = estimateTokens({ ...body, options: { num_predict: 1 } });
    const res = await send();
    noteTarget(target, res.status);
    return meterResponse(res, held, promptOnly);
  } catch (err) {
    // Refused connections cost nothing; a timeout may have been working all along.
    if (err?.name !== "AbortError" && err?.name !== "TimeoutError") { held.settle(0); noteTarget(target, 0); }
    throw err;
  }
}
