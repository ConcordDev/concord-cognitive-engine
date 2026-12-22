// server/lib/ai-checkpoint.js
//
// What happens to every request for a shared model, from any feature
// (called by lib/ollama-request-guard.js):
//   1. someone using their own key is answered by their key;
//   2. everyone else draws on the daily allowance (lib/ai-allowance.js).
// A refusal comes back as a normal 429 with a plain message, so callers handle
// it like any other model error and nothing is sent.

import { currentAiCaller, withoutOwnKey } from "./ai-caller.js";
import { reserveAiCall, estimateTokens, meterResponse, aiAllowanceDb, aiAllowanceConfigured } from "./ai-allowance.js";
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

/**
 * @param {{ slot: string, bodyText: string, generate: boolean, signal?: AbortSignal, send: () => Promise<Response> }} req
 */
export async function throughAiCheckpoint({ slot, bodyText, generate, signal, send }) {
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
  const estimate = estimateTokens(body);
  const held = reserveAiCall({ caller, slot, estimate });
  if (!held.ok) {
    return new Response(JSON.stringify({ error: held.error, message: held.message, retryAfterMs: held.retryAfterMs }), {
      status: 429, headers: { "content-type": "application/json", "retry-after": String(Math.ceil(held.retryAfterMs / 1000)) },
    });
  }
  try {
    const promptOnly = estimateTokens({ ...body, options: { num_predict: 1 } });
    return meterResponse(await send(), held, promptOnly);
  } catch (err) {
    // Refused connections cost nothing; a timeout may have been working all along.
    if (err?.name !== "AbortError" && err?.name !== "TimeoutError") held.settle(0);
    throw err;
  }
}
