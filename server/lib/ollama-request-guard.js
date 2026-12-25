// server/lib/ollama-request-guard.js
//
// One chokepoint on every request Concord sends to a brain's Ollama, fixing
// two ways the brains quietly fight the box they run on. Both were measured
// on a RunPod pod on 2026-09-27; both apply to the docker-compose deploy too.
//
// 1. num_ctx is PINNED per model.
//    Ollama loads a model once per (model, num_ctx). ~23 call sites talk to
//    the brains and they disagree on num_ctx (4096 from one path, 32768 from
//    a conscious→subconscious fallback, the adaptive profile's value from a
//    third), so the same 7B blob was reloaded 260 times in ~20 minutes —
//    every reload evicts the other resident models, burns CPU, and blocks
//    the request behind it. Earlier fixes corrected individual call sites
//    (see _brainNameForModel in server.js and the lockstep note in
//    brain-profiles.js) and new sites kept reintroducing it. Here, a request
//    whose `model` is a configured brain's model always carries that brain's
//    contextWindow (capped by CONCORD_NUM_CTX_CAP), whatever the caller sent.
//    A caller that needs a bigger window for a model raises the brain's
//    configured window (BRAIN_<NAME>_CONTEXT), so every caller moves together.
//    Unknown models pass through untouched. Off switch:
//    CONCORD_OLLAMA_PIN_CTX=0.
//
// 2. CPU threads are capped per brain (opt-in).
//    llama.cpp sizes its thread pool from the HOST's physical cores, not the
//    container's quota: on a 128-thread host with a 6.8-CPU quota the runner
//    started 64 threads, exhausted the quota, and CFS throttled the whole
//    cgroup — the Node event loop stalled past 900 ms and every request was
//    shed as `service_overloaded`. docker-compose caps each Ollama container
//    at 0.6–4 CPUs with nothing telling llama.cpp. Set:
//      OLLAMA_NUM_THREAD=4          default for every brain endpoint
//      BRAIN_<NAME>_NUM_THREAD=2    per brain (CONSCIOUS, SUBCONSCIOUS,
//                                   UTILITY, REPAIR, MULTIMODAL/VISION)
//    sized to that Ollama's CPU allowance. A caller's explicit num_thread is
//    kept — but note num_thread is also a load key, so keep it uniform.
//
// 3. Thinking is OFF by default on chat/generate.
//    The brains are thinking models (qwen3.5 family). By default they spend
//    the token budget on a separate `thinking` field and return an EMPTY
//    answer: measured 2026-10-08 on prod, concord-conscious with
//    num_predict 200 returned content "" and 200 tokens of thinking
//    (done_reason "length"); with think:false it answered in 0.2 s. Every
//    caller reads `response` / `message.content`, so the empty answer
//    surfaced as "The conscious brain is not responding." A request that sets
//    `think` itself is left alone. CONCORD_OLLAMA_THINK=1 restores the model
//    default everywhere.
//
// 4. Reasoning-effort models (the gpt-oss family) ignore think:false.
//    They cannot switch reasoning off; a boolean `think` is dropped and the
//    model reasons at its default effort, so think:false never took effect.
//    Measured 2026-11-04: num_predict 64 with think:false returned content ""
//    and 245 chars of thinking (done_reason "length"); think:"low" answered
//    in 18 tokens. Live, 44 of 245 background calls failed with
//    "empty_answer: model only produced thinking", which opened the
//    background breaker, and chat follow-ups that came back empty fell
//    through to the raw tool-results reply. For these models a request with
//    think:false (or no think while thinking is off by default) is sent
//    think:"low". think:true keeps the model's default effort, and an
//    explicit level string is kept. CONCORD_GPT_OSS_THINK=low|medium|high
//    picks the level; CONCORD_GPT_OSS_THINK=model leaves requests untouched.
//
// 5. Every chat/generate request goes through lib/ai-checkpoint.js: the
//    person's own key if they chose that, else the daily AI allowance.
//
// Pinned by tests/ollama-request-guard.test.js.

import { throughAiCheckpoint } from "./ai-checkpoint.js";
import { noteSentRequest } from "./chat/reply-record.js";

const OLLAMA_PATHS = new Set(["/api/chat", "/api/generate", "/api/embed", "/api/embeddings"]);
const GENERATION_PATHS = new Set(["/api/chat", "/api/generate"]);

export function thinkingDisabled(env = process.env) {
  return String(env.CONCORD_OLLAMA_THINK ?? "0") !== "1";
}

const REASONING_LEVELS = new Set(["low", "medium", "high"]);
// Kimi K3 (kimi-k3.1-pro:cloud) is listed too. Measured 2026-11-05: with
// think:false it only announces a tool ("I'll look up the latest news…") and
// never writes the call, and its reasoning can leak into the reply; with
// think:"low" it writes the tool call in ~3 s and keeps reasoning separate.
const REASONING_EFFORT_MODEL_RE = /(?:^|[/:])(?:gpt-oss|kimi)(?:[:\-_.]|$)/i;

/** True for models that take a reasoning level instead of a think on/off switch. */
export function usesReasoningLevels(model) {
  return typeof model === "string" && REASONING_EFFORT_MODEL_RE.test(model.trim());
}

/** The level sent instead of think:false to a reasoning-effort model, or null to leave requests alone. */
export function reasoningLevelFor(env = process.env) {
  const v = String(env.CONCORD_GPT_OSS_THINK ?? "low").trim().toLowerCase();
  if (v === "model" || v === "off" || v === "0") return null;
  return REASONING_LEVELS.has(v) ? v : "low";
}

function positiveInt(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n <= 1 << 20 ? n : null;
}

function envKeysFor(brain) {
  const b = String(brain).toUpperCase();
  return b === "MULTIMODAL" ? ["BRAIN_MULTIMODAL_NUM_THREAD", "BRAIN_VISION_NUM_THREAD"] : [`BRAIN_${b}_NUM_THREAD`];
}

function originsOf(cfg) {
  const out = [];
  for (const u of [...(Array.isArray(cfg?.urls) ? cfg.urls : []), cfg?.url].filter(Boolean)) {
    try { out.push(new URL(u).origin); } catch { /* skip */ }
  }
  return out;
}

/**
 * origin → thread cap, from brain configs + env.
 * @returns {Map<string, number>}
 */
export function buildThreadMap(brains, env = process.env) {
  const fallback = positiveInt(env.OLLAMA_NUM_THREAD);
  const map = new Map();
  for (const [name, cfg] of Object.entries(brains || {})) {
    let cap = null;
    for (const k of envKeysFor(name)) cap = cap ?? positiveInt(env[k]);
    cap = cap ?? fallback;
    if (!cap) continue;
    // Several brains can share one Ollama: one quota per container, so the
    // smallest configured cap for that endpoint is the safe one.
    for (const origin of originsOf(cfg)) map.set(origin, map.has(origin) ? Math.min(map.get(origin), cap) : cap);
  }
  return map;
}

/**
 * model tag → pinned num_ctx. When two brains run the same model the larger
 * window wins (one load that serves both, never a smaller one that truncates).
 * @returns {Map<string, number>}
 */
export function buildContextMap(brains, env = process.env) {
  const map = new Map();
  if (String(env.CONCORD_OLLAMA_PIN_CTX ?? "1") === "0") return map;
  const cap = positiveInt(env.CONCORD_NUM_CTX_CAP) || 32768;
  for (const cfg of Object.values(brains || {})) {
    const model = typeof cfg?.model === "string" ? cfg.model.trim() : "";
    const win = positiveInt(cfg?.contextWindow);
    if (!model || !win) continue;
    const ctx = Math.min(cap, win);
    map.set(model, Math.max(map.get(model) || 0, ctx));
  }
  // The optional light chat model runs on the conscious brain's host with the same prompts.
  const light = String(env.CONCORD_CHAT_LIGHT_MODEL ?? "").trim();
  const main = map.get(brains?.conscious?.model?.trim?.());
  if (light && main && !map.has(light)) map.set(light, main);
  return map;
}

// Which brain a request is for. The model name decides, then the host. Brains
// that share a model count as the heaviest one.
const SLOT_ORDER = ["conscious", "multimodal", "subconscious", "utility", "repair"];
export function slotForRequest(brains, origin, model) {
  const named = SLOT_ORDER.filter((s) => brains?.[s]);
  const slot = named.find((s) => brains[s].model === model && originsOf(brains[s]).includes(origin))
    || named.find((s) => brains[s].model === model)
    || "conscious";
  return slot === "multimodal" ? "vision" : slot;
}

/** Returns the rewritten body string, or null when nothing should change. */
export function guardBody(bodyText, { threads = null, ctxForModel = null, disableThink = false, reasoningLevel = null } = {}) {
  if (typeof bodyText !== "string") return null;
  let body;
  try { body = JSON.parse(bodyText); } catch { return null; }
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const options = body.options && typeof body.options === "object" ? { ...body.options } : {};
  let changed = false;
  if (threads && options.num_thread == null) { options.num_thread = threads; changed = true; }
  const pinned = ctxForModel && typeof body.model === "string" ? ctxForModel.get(body.model) : null;
  if (pinned && options.num_ctx !== pinned) { options.num_ctx = pinned; changed = true; }
  let think;
  if (reasoningLevel && usesReasoningLevels(body.model) && (body.think === false || (disableThink && body.think === undefined))) {
    // think:false is a no-op for these models; ask for the lowest effort instead.
    think = reasoningLevel;
  } else if (disableThink && body.think === undefined) {
    think = false;
  }
  if (think !== undefined) changed = true;
  return changed ? JSON.stringify({ ...body, ...(think !== undefined ? { think } : {}), options }) : null;
}

let _installed = null;

/**
 * Wrap globalThis.fetch once (re-calling refreshes the maps). Only requests
 * to a configured brain origin's inference paths are touched.
 * @returns {{threads: Map<string,number>, ctx: Map<string,number>}}
 */
export function installOllamaRequestGuard(brains, env = process.env) {
  const threads = buildThreadMap(brains, env);
  const ctx = buildContextMap(brains, env);
  const origins = new Set(Object.values(brains || {}).flatMap(originsOf));
  // Older call sites reach the model host by these names instead of a brain's.
  const metered = new Set([...origins, ...originsOf({ urls: [env.OLLAMA_URL, env.OLLAMA_BASE_URL, env.OLLAMA_HOST, env.OLLAMA_PROXY_URL, env.CONCORD_2B_URL] })]);
  const disableThink = thinkingDisabled(env);
  const reasoningLevel = reasoningLevelFor(env);
  if (_installed) { Object.assign(_installed, { threads, ctx, origins, metered, brains, disableThink, reasoningLevel }); return { threads, ctx }; }
  if (typeof globalThis.fetch !== "function") return { threads, ctx };
  const inner = globalThis.fetch;
  const state = { threads, ctx, origins, metered, brains, disableThink, reasoningLevel };
  globalThis.fetch = function ollamaGuardedFetch(input, init) {
    let checkpoint = null;
    try {
      const raw = typeof input === "string" ? input : input instanceof URL ? input.href : null;
      if (raw && init && typeof init.body === "string") {
        const u = new URL(raw);
        const pathname = u.pathname.replace(/\/+$/, "");
        if (state.origins.has(u.origin) && OLLAMA_PATHS.has(pathname)) {
          const next = guardBody(init.body, {
            threads: state.threads.get(u.origin),
            ctxForModel: state.ctx,
            disableThink: state.disableThink && GENERATION_PATHS.has(pathname),
            reasoningLevel: GENERATION_PATHS.has(pathname) ? state.reasoningLevel : null,
          });
          if (next) init = { ...init, body: next };
        }
        if (state.metered.has(u.origin)) {
          if (GENERATION_PATHS.has(pathname)) {
            let model = null;
            try { model = JSON.parse(init.body).model; } catch { /* not JSON: counted as the main brain */ }
            checkpoint = { target: `${u.origin}${pathname} ${model || ""}`.trim(), slot: slotForRequest(state.brains, u.origin, model), bodyText: init.body, generate: pathname === "/api/generate", signal: init.signal };
          }
        }
      }
    } catch { /* never let the guard break a request */ }
    if (checkpoint) {
      return throughAiCheckpoint({ ...checkpoint, send: () => { noteSentRequest(checkpoint.slot, checkpoint.bodyText); return inner.call(this, input, init); } });
    }
    return inner.call(this, input, init);
  };
  _installed = state;
  return { threads, ctx };
}
