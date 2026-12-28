// lib/brain-config.js
// Five-Brain Cognitive Architecture — Configuration
//
// Each brain has a dedicated Ollama instance, model, temperature profile,
// timeout, priority, and concurrency limit. The repair brain always runs
// at highest priority (0). Conscious (user-facing) beats subconscious (autonomous).

// Adaptive system monitoring and resource scaling
import { podProfile, podNumber } from "./pod-profile.js";
import './system-monitor.js';
import { systemMonitor } from './system-monitor.js';

// Private/High Power Mode, concurrency item (b) — pickBrainEndpoint's
// opt-in cloud pool candidates (see that function's own header comment
// below). No cycle risk: platform-providers.js -> byo-providers.js /
// platform-providers-budget.js, neither of which imports this file.
import { platformProviderIdForSlot } from "./platform-providers.js";
import { isAirgapEnabled, isLocalOrInternalHost, urlHostname } from "./airgap.js";

// Environment-based toggle for adaptive brain scaling
const ADAPTIVE_BRAIN_SCALING = process.env.CONCORD_ADAPTIVE_BRAIN_SCALING !== 'false';

// Concurrency Refactor Phase 4 — fail-fast ollama-proxy cutover.
// When OLLAMA_PROXY_URL is set, every local Ollama endpoint (http/https scheme)
// is rewritten to the proxy address. The proxy reads `model` from each request
// body, so one URL serves all brains. Non-http endpoints (cloudflare://, cloud
// sentinels) pass through untouched. Applied inside _parseEndpoints so it covers
// BOTH the static BRAIN_CONFIG.<brain>.url/.urls reads (chat-parallel-brains,
// conversation-memory/summarizer, oracle-brain, repair-brain, brain-router, and
// the ~4 direct server.js fetch sites) AND pickBrainEndpoint's candidate list.
// Default unset → behaviour unchanged.
const _OLLAMA_PROXY_URL = process.env.OLLAMA_PROXY_URL || "";
function _applyProxy(list) {
  if (!_OLLAMA_PROXY_URL) return list;
  const mapped = list.map((u) =>
    typeof u === "string" && /^https?:\/\//i.test(u) ? _OLLAMA_PROXY_URL : u,
  );
  return [...new Set(mapped)];
}

// Phase D — multi-endpoint scale-out.
// If BRAIN_<NAME>_URLS is set (comma-separated), it overrides the singular
// BRAIN_<NAME>_URL and a round-robin picker spreads requests across the
// list. Legacy singular form still works unchanged.
function _parseEndpoints(plural, singular, fallback) {
  if (plural) {
    const list = String(plural).split(",").map(s => s.trim()).filter(Boolean);
    if (list.length) return _applyProxy(list);
  }
  return _applyProxy([singular || fallback]);
}

// Single-instance fallback: someone who just ran `ollama serve` (or set
// only OLLAMA_HOST/OLLAMA_URL, without reading the five-brain multi-port
// docs) has ONE Ollama listening with every model pulled into it. Before
// this fix, only conscious+vision honored OLLAMA_HOST/OLLAMA_URL —
// subconscious/utility/repair always fell straight to an unreachable
// Docker hostname (`ollama-subconscious:11434` etc.) regardless of what
// was actually running, which is why a plain single-Ollama bare-metal
// setup reported "no brains connected" even with models pulled and
// running. A specific BRAIN_<NAME>_URL still wins when set (real
// multi-instance deployments are unaffected).
const _singleInstanceFallback = process.env.OLLAMA_URL || process.env.OLLAMA_HOST;

const _conscious_urls = _parseEndpoints(
  process.env.BRAIN_CONSCIOUS_URLS,
  process.env.BRAIN_CONSCIOUS_URL || _singleInstanceFallback,
  "http://ollama-conscious:11434",
);
const _subconscious_urls = _parseEndpoints(
  process.env.BRAIN_SUBCONSCIOUS_URLS,
  process.env.BRAIN_SUBCONSCIOUS_URL || _singleInstanceFallback,
  "http://ollama-subconscious:11434",
);
const _utility_urls = _parseEndpoints(
  process.env.BRAIN_UTILITY_URLS,
  process.env.BRAIN_UTILITY_URL || _singleInstanceFallback,
  "http://ollama-utility:11434",
);
const _repair_urls = _parseEndpoints(
  process.env.BRAIN_REPAIR_URLS,
  process.env.BRAIN_REPAIR_URL || _singleInstanceFallback,
  "http://ollama-repair:11434",
);
const _vision_urls = _parseEndpoints(
  process.env.BRAIN_VISION_URLS,
  process.env.BRAIN_VISION_URL || process.env.BRAIN_MULTIMODAL_URL || _singleInstanceFallback,
  "http://ollama-vision:11434",
);

// Single-Ollama "hot-swap" collapse (Mac self-host).
// The A40 deploy runs 7 Ollama instances, each with ONE resident model — so
// pointing every brain slot at its own differentiated model is free there.
// A single-Ollama box (one `ollama serve`, OLLAMA_MAX_LOADED_MODELS defaults
// to 1) pointing 4 brain slots at 4 different models makes Ollama evict and
// reload a model from disk on nearly every cross-brain call. That model
// churn dominates latency and, under memory pressure, thrashes swap.
// Set BRAIN_LOCAL_UNIFIED_MODEL to force every LOCAL (http/https) brain slot
// onto one model so Ollama never swaps. Cloud slots (cloudflare://, cloud
// sentinels) are untouched. An explicit per-slot BRAIN_<NAME>_MODEL still
// wins if you deliberately want one slot differentiated.
// Background brain (2026-10-18 pod offload): a dedicated, NON-user-facing
// Ollama instance (pod :11436 via the com.concord.pod-bg-tunnel forward) for
// emergent idle behaviour, minor-agent tasks, dreams and embeddings. Only
// defined when BRAIN_BACKGROUND_URL(S) is set. Deliberately NOT routed through
// OLLAMA_PROXY_URL — the proxy points at the user-facing instance, and the
// whole point is that background work never queues behind (or in front of)
// chat. There is no fallback chain: if this brain is down the background
// governor's breaker pauses background work instead.
const _background_urls = (() => {
  const raw = process.env.BRAIN_BACKGROUND_URLS || process.env.BRAIN_BACKGROUND_URL || "";
  const list = String(raw).split(",").map((u) => u.trim().replace(/\/+$/, "")).filter(Boolean);
  return list.length ? list : null;
})();

const _localUnifiedModel = String(process.env.BRAIN_LOCAL_UNIFIED_MODEL || "").trim();
/**
 * The small local model named by BRAIN_LOCAL_UNIFIED_MODEL, read at call time
 * (so tests and operators see the live env), or null when unset. Answer
 * labelling (lib/answer-confidence.js) uses this to recognise backup-model replies.
 */
export function getLocalUnifiedModel() {
  const m = String(process.env.BRAIN_LOCAL_UNIFIED_MODEL || "").trim();
  return m || null;
}
/** The Mac fallback proxy (Ollama behind the local proxy, 2B models only). */
const _MAC_FALLBACK_PORT = "11480";
function _isMacFallbackUrl(u) {
  try {
    const x = new URL(String(u).trim());
    return ["127.0.0.1", "localhost", "[::1]"].includes(x.hostname) && x.port === _MAC_FALLBACK_PORT;
  } catch {
    return false;
  }
}
/**
 * True when answers are being served by the Mac local fallback rather than the
 * pod. BRAIN_LOCAL_UNIFIED_MODEL is NOT a usable signal: in pod mode it names
 * the pod's model (concord-core-v6), so a model-name match cannot tell the two
 * apart. Decided from the routing, read at call time:
 *   1. BRAINS_MODE, when set, wins ("mac" -> true, anything else -> false).
 *   2. otherwise the Mac proxy: OLLAMA_PROXY_URL, or any BRAIN_CONSCIOUS/UTILITY
 *      URL(S), pointing at loopback :11480.
 * Pod tunnels (:11435/:11436 etc.) and an unset environment are not fallback.
 */
export function isMacFallbackMode(env = process.env) {
  const mode = String(env.BRAINS_MODE || "").trim().toLowerCase();
  if (mode) return mode === "mac";
  const urls = [
    env.OLLAMA_PROXY_URL,
    ...String(env.BRAIN_CONSCIOUS_URLS || env.BRAIN_CONSCIOUS_URL || "").split(","),
    ...String(env.BRAIN_UTILITY_URLS || env.BRAIN_UTILITY_URL || "").split(","),
  ].filter(Boolean);
  return urls.some(_isMacFallbackUrl);
}
function _isLocalHttpEndpoint(u) {
  return typeof u === "string" && /^https?:\/\//i.test(u);
}
/**
 * Resolve a brain slot's model, honoring BRAIN_LOCAL_UNIFIED_MODEL.
 * @param {string|undefined} perSlotEnv  value of BRAIN_<NAME>_MODEL (wins if set)
 * @param {string} fallback              the built-in default for this slot
 * @param {string} url                   the slot's resolved endpoint (a local
 *                                       http(s):// endpoint is collapsible; a
 *                                       cloudflare:// / cloud sentinel is not)
 * @returns {string}
 * Exported so the hand-written BRAIN object in server.js (the live source of
 * truth for the 4 cognitive brains) resolves models identically.
 */
export function resolveBrainModel(perSlotEnv, fallback, url) {
  if (perSlotEnv) return perSlotEnv; // explicit per-slot override always wins
  if (_localUnifiedModel && _isLocalHttpEndpoint(url)) return _localUnifiedModel;
  return fallback;
}
function _resolveBrainModel(perSlotEnv, fallback, urls) {
  return resolveBrainModel(perSlotEnv, fallback, urls && urls[0]);
}

// 4-lane cutover: vision/multimodal may be Cloudflare Workers AI (not A40 VRAM).
const _visionProvider = String(process.env.BRAIN_VISION_PROVIDER || "").toLowerCase().trim();
const _visionIsCloudflare = _visionProvider === "cloudflare"
  || _visionProvider === "workers-ai"
  || _visionProvider === "cf"
  || String(_vision_urls[0] || "").startsWith("cloudflare://");
const _visionEffectiveUrls = _visionIsCloudflare
  ? [process.env.BRAIN_VISION_URL || process.env.BRAIN_MULTIMODAL_URL || "cloudflare://workers-ai"]
  : _vision_urls;

const _consciousModel = _resolveBrainModel(process.env.BRAIN_CONSCIOUS_MODEL, "concord-conscious:latest", _conscious_urls);

export const BRAIN_CONFIG = Object.freeze({
  conscious: {
    url: _conscious_urls[0],
    urls: _conscious_urls,
    model: _consciousModel,
    role: "chat, deep reasoning, council deliberation, user-facing interactions",
    temperature: 0.7,
    // 180s (2026-09-09): on the A40 the conscious 30B blob lives on MooseFS
    // network storage — a COLD load runs 45-120s, and a shorter timeout
    // aborts it mid-load, which cancels the llama-server start and wedges
    // ollama's scheduler into a retry loop that never seats the model.
    // Once warm (keep_alive:-1) a call is fast; this only bites the first
    // request after an ollama restart. Override per-deployment.
    timeout: Number(process.env.BRAIN_CONSCIOUS_TIMEOUT_MS) || 180000,
    priority: 1,       // CRITICAL — user-facing
    // Bumped 3 → 8 to match OLLAMA_NUM_PARALLEL=8 on the conscious
    // service. Anything lower bottlenecks the JS queue while the GPU
    // sits idle.
    maxConcurrent: Number(process.env.BRAIN_CONSCIOUS_CONCURRENT) || 8,
    // High context for conscious brain — handles chat history, reasoning chains,
    // and complex user queries. This is the brain users interact with directly.
    // Conscious is USER-FACING — needs full conversation memory.
    //
    // 32768 (2026-09-09): conscious is the ONLY brain that needs a large
    // window — it carries the live conversation, reasoning chains and cited
    // context a person is actually reading. The background brains
    // (subconscious 4096 / utility 2048 / repair 2048) each run one
    // autonomous task at a time with a fresh, task-scoped prompt, so they
    // stay deliberately small. On the A40 (46GB) the KV budget with
    // OLLAMA_KV_CACHE_TYPE=q8_0 is ~5-6GB for conscious@32k on the 30B-A3B
    // (GQA) + <2GB combined for the three background brains — leaves the
    // 30B+14B+2B weights (~32GB) comfortably resident with MAX_LOADED_MODELS=3.
    // Raise past 32k per-deployment with BRAIN_CONSCIOUS_CONTEXT (also bump
    // CONCORD_NUM_CTX_CAP — server.js#_ollamaNumCtx clamps to it).
contextWindow: Math.min(Number(process.env.BRAIN_CONSCIOUS_CONTEXT) || 32768, 131072),
    maxTokens: 4096,   // Full output — let it think
  },
  // ConKay (GB-1541, founder-confirmed 2026-11-14): the majordomo mode of
  // Concord Chat gets its own slot so its model route is set independently
  // of the conscious brain. Deploy sets CONKAY_MODEL=kimi-k3.1-pro:cloud
  // (cloud tags serve through the same Ollama host as the conscious
  // endpoints). With CONKAY_MODEL unset the slot resolves to the conscious
  // model itself — exactly the pre-GB-1541 behaviour, when ConKay turns ran
  // on the conscious brain and no code read CONKAY_MODEL at all.
  conkay: {
    url: _conscious_urls[0],
    urls: _conscious_urls,
    model: _resolveBrainModel(process.env.CONKAY_MODEL, _consciousModel, _conscious_urls),
    role: "ConKay majordomo — agent-mode assistant persona with full tool access under the F0 gates",
    temperature: Number(process.env.CONKAY_TEMPERATURE) || 0.7,
    timeout: Number(process.env.CONKAY_TIMEOUT_MS) || 180000,
    priority: 1,       // CRITICAL — user-facing, same as conscious
    maxConcurrent: Number(process.env.CONKAY_CONCURRENT) || 4,
    contextWindow: Math.min(Number(process.env.CONKAY_CONTEXT) || 32768, 131072),
    maxTokens: 4096,
  },
  subconscious: {
    url: _subconscious_urls[0],
    urls: _subconscious_urls,
    model: _resolveBrainModel(process.env.BRAIN_SUBCONSCIOUS_MODEL, "qwen2.5:7b-instruct-q4_K_M", _subconscious_urls),
    role: "autogen, dream, evolution, synthesis, birth, background analysis",
    temperature: 0.85,
    timeout: podNumber("BRAIN_SUBCONSCIOUS_TIMEOUT_MS", { lean: 30000, pod: 90000 }),
    priority: 2,       // NORMAL — autonomous background
    // Bumped 4 → 12 to match OLLAMA_NUM_PARALLEL=12 on the
    // subconscious service.
    maxConcurrent: Number(process.env.BRAIN_SUBCONSCIOUS_CONCURRENT) || 12,
    // Moderate context for background generation tasks
    contextWindow: podNumber("BRAIN_SUBCONSCIOUS_CONTEXT", { lean: 4096, pod: 8192, leanMax: 4096, podMax: 32768 }),
    maxTokens: podNumber("BRAIN_SUBCONSCIOUS_MAX_TOKENS", { lean: 1200, pod: 2400 }),   // GPU: 7B brain can generate longer, more coherent DTUs
  },
  utility: {
    url: _utility_urls[0],
    urls: _utility_urls,
    model: _resolveBrainModel(process.env.BRAIN_UTILITY_MODEL, "qwen2.5:3b", _utility_urls),
    role: "lens interactions, entity actions, quick domain tasks, function calls",
    temperature: 0.3,
    timeout: podNumber("BRAIN_UTILITY_TIMEOUT_MS", { lean: 20000, pod: 45000 }),
    priority: 3,       // LOW — support tasks
    // Utility brain handles quick actions and lens interactions - doesn't need
    // large context windows. Tasks are typically short prompts with structured outputs.
    maxConcurrent: Number(process.env.BRAIN_UTILITY_CONCURRENT) || 16,
    // Reduced from 16384 - utility tasks are typically short function calls
    // and entity actions that don't need deep context
    contextWindow: podNumber("BRAIN_UTILITY_CONTEXT", { lean: 2048, pod: 4096, leanMax: 4096, podMax: 32768 }),
    maxTokens: podNumber("BRAIN_UTILITY_MAX_TOKENS", { lean: 800, pod: 1600 }),    // GPU: more complete outputs for entity actions
  },
  repair: {
    // 4-lane: repair is NOT a separate VRAM brain — set BRAIN_REPAIR_URL/MODEL
    // to the subconscious endpoint+model (alias). Call sites prefix REPAIR_MODE.
    url: _repair_urls[0],
    urls: _repair_urls,
    // Default matches the inline BRAIN declaration in server.js
    // (the hand-written object at server.js:14712 is the live source
    // of truth — see Phase 12 audit). 0.5b was the pre-Sprint-D
    // choice; 1.5b proved necessary for the auto-repair quality bar.
    model: _resolveBrainModel(process.env.BRAIN_REPAIR_MODEL, "qwen2.5:1.5b", _repair_urls),
    role: "error detection, auto-fix, runtime repair (aliased to subconscious when env matches)",
    temperature: 0.1,
    timeout: podNumber("BRAIN_REPAIR_TIMEOUT_MS", { lean: 10000, pod: 20000 }),
    priority: 0,       // HIGHEST — system health
    // Bumped 2 → 4 to match OLLAMA_NUM_PARALLEL=4 on repair.
    maxConcurrent: Number(process.env.BRAIN_REPAIR_CONCURRENT) || 4,
    contextWindow: podNumber("BRAIN_REPAIR_CONTEXT", { lean: 2048, pod: 4096, leanMax: 4096, podMax: 16384 }),
    maxTokens: podNumber("BRAIN_REPAIR_MAX_TOKENS", { lean: 500, pod: 1000 }),    // GPU: 1.5B can actually articulate error analysis now
  },
  multimodal: {
    // Resolution order:
    //   1. BRAIN_VISION_URLS / BRAIN_VISION_URL — preferred, set by docker-
    //      compose to point at the dedicated ollama-vision service.
    //   2. BRAIN_MULTIMODAL_URL — legacy alias.
    //   3. OLLAMA_URL / OLLAMA_HOST — single-Ollama deployments.
    //   4. ollama-vision:11434 — docker-compose default.
    url: _visionEffectiveUrls[0],
    urls: _visionEffectiveUrls,
    // Default Qwen2.5-VL 7B (Apache-2.0) — unifies the stack on the Qwen family
    // and removes the LLaVA/Vicuna→LLaMA + GPT-4-instruction-data license ambiguity
    // (CC-BY-NC heritage) that made the old `llava:13b-v1.6-vicuna` a commercial
    // exposure. q4-class quant ≈ 7GB VRAM; with OLLAMA_FLASH_ATTENTION + the RTX PRO
    // 4500's 5th-gen tensor cores this stays well within the vision container budget.
    // Override with BRAIN_VISION_MODEL to pin a different vision model per deployment.
    model: process.env.BRAIN_VISION_MODEL || process.env.OLLAMA_VISION_MODEL || (_visionIsCloudflare ? "@cf/meta/llama-3.2-11b-vision-instruct" : "qwen2.5vl:7b"),
    provider: _visionIsCloudflare ? "cloudflare" : "ollama",
    role: "vision analysis, image understanding, document layout, visual reasoning",
    temperature: 0.1,
    // Vision queries can take longer than chat — bumped 60s → 120s.
    timeout: Number(process.env.BRAIN_VISION_TIMEOUT_MS) || 120000,
    priority: 2,
    // RTX PRO 4500 + 16GB container memory comfortably handles 8 parallel
    // vision queries; bumped from 2 so the food-vision endpoint and
    // personal-locker upload pipeline don't serialize.
    maxConcurrent: Number(process.env.BRAIN_VISION_CONCURRENT) || 8,
    contextWindow: podNumber("BRAIN_MULTIMODAL_CONTEXT", { lean: 4096, pod: 8192, leanMax: 4096, podMax: 32768 }),
    maxTokens: 1500,
  },
  ...(_background_urls ? {
    background: {
      url: _background_urls[0],
      urls: _background_urls,
      model: process.env.BRAIN_BACKGROUND_MODEL || "concord-core-v6:latest",
      role: "non-user-facing background work: emergent idle behaviour, minor-agent tasks, dreams, embeddings",
      temperature: 0.7,
      timeout: Number(process.env.BRAIN_BACKGROUND_TIMEOUT_MS) || 60000,
      priority: 3,
      maxConcurrent: Number(process.env.BRAIN_BACKGROUND_CONCURRENT) || 4,
      contextWindow: podNumber("BRAIN_BACKGROUND_CONTEXT", { lean: 4096, pod: 8192, leanMax: 8192, podMax: 16384 }),
      maxTokens: Number(process.env.BRAIN_BACKGROUND_MAX_TOKENS) || 400,
      // concord-core-v6 is a thinking model; with thinking on it spends
      // ~1800 tokens per call. Background output is short and structured.
      think: process.env.BRAIN_BACKGROUND_THINK === "1" ? true : false,
    },
  } : {}),
});

/** True when a dedicated background brain is configured. */
/**
 * Does Concord's shared AI currently run on someone else's cloud? True when a
 * chat slot points at a non-http endpoint or its model is tagged as hosted by
 * an outside provider. Lock's "local first" and
 * "cloud is opt-in" lines read this instead of claiming it by construction.
 */
export function sharedAiRunsInCloud(cfg = BRAIN_CONFIG) {
  const slots = ["conscious", "subconscious", "utility", "conkay"];
  return slots.some((k) => {
    const b = cfg?.[k];
    if (!b) return false;
    const url = String(b.url || "");
    if (url && !/^https?:\/\//i.test(url)) return true;
    return /(?::|-)cloud$/i.test(String(b.model || ""));
  });
}

export function hasBackgroundBrain() { return !!BRAIN_CONFIG.background; }

/**
 * Map from system/subsystem names to brain assignments.
 * Used by the brain router to determine which brain handles each call.
 */
export const SYSTEM_TO_BRAIN = Object.freeze({
  // Conscious brain — user-facing and sovereign
  chat: "conscious",
  sovereign_decree: "conscious",
  entity_dialogue: "conscious",

  // Subconscious brain — autonomous generation + unsaid analysis
  autogen: "subconscious",
  autogen_pipeline: "subconscious",
  meta_derivation: "subconscious",
  dream_synthesis: "subconscious",
  chat_unsaid: "subconscious",

  // Utility brain — analytical and support tasks + conversation compression
  hlr_engine: "utility",
  agent_system: "utility",
  hypothesis_engine: "utility",
  council_voices: "utility",
  research_jobs: "utility",
  chat_summary: "utility",

  // Repair brain — self-healing + entity consistency
  repair_cortex: "repair",
  repair_diagnosis: "repair",
  chat_consistency: "repair",

  // Multimodal brain — vision, image analysis, visual reasoning
  "multimodal.vision_analyze": "multimodal",
  "multimodal.vision_describe": "multimodal",
  personal_locker_vision: "multimodal",
  lens_vision: "multimodal",
});

/**
 * Map brain names to LLM queue priority levels.
 */
export const BRAIN_PRIORITY = Object.freeze({
  repair: 0,       // CRITICAL
  conscious: 1,    // HIGH
  conkay: 1,       // HIGH — user-facing (GB-1541)
  subconscious: 2, // NORMAL
  multimodal: 2,   // NORMAL — vision queries piggyback on subconscious priority
  utility: 3,      // LOW
  // background: LOW — never ahead of user work (only when configured)
  ...(BRAIN_CONFIG.background ? { background: 3 } : {}),
});

/**
 * Get the brain config for a system name.
 * @param {string} systemName - e.g., "chat", "autogen", "repair_cortex"
 * @returns {{ brainName: string, config: object }}
 */
export function getBrainForSystem(systemName) {
  const brainName = SYSTEM_TO_BRAIN[systemName] || "conscious";
  return { brainName, config: getActiveBrainConfig()[brainName] };
}

// ── Hardware-adaptive profile ────────────────────────────────────────────
//
// The static BRAIN_CONFIG above targets the RTX PRO 4500 Blackwell deploy.
// For workstations / smaller GPUs / CPU-only test runs, the profile system
// in `brain-profiles.js` probes the hardware and selects appropriate model
// + concurrency settings. Resolution order: env override → nvidia-smi
// probe → 32GB default. Explicit BRAIN_*_MODEL / BRAIN_*_CONCURRENT env
// vars still win.

let _activeConfig = null;
let _activeProfile = null;
let _activeSource = null;

/**
 * One-time initialization. Must be awaited before getActiveBrainConfig
 * returns the hardware-tuned config. Safe to call multiple times — second
 * call is a no-op. Until called, getActiveBrainConfig() returns the static
 * BRAIN_CONFIG.
 */
export async function initBrainProfile(opts = {}) {
  if (_activeConfig && !opts.force) return { profile: _activeProfile, source: _activeSource };
  const { resolveProfile, applyProfile } = await import("./brain-profiles.js");
  const r = await resolveProfile(opts);
  _activeProfile = r.profile;
  _activeSource = r.source;
  _activeConfig = applyProfile(BRAIN_CONFIG, r.profile);
  return { profile: r.profile, source: r.source, choice: r.choice, gpuInfo: r.gpuInfo };
}

/**
 * Get the active (possibly profile-merged) brain config. Falls back to the
 * static BRAIN_CONFIG when initBrainProfile() hasn't been called yet.
 */
export function getActiveBrainConfig() {
  let config = _activeConfig || BRAIN_CONFIG;

  // Apply adaptive scaling when enabled
  // The monitor measures the machine the backend runs on. With the brains on the pod that says nothing about
  // them, so the pod profile never shrinks their context, concurrency or timeouts or switches the subconscious off.
  if (ADAPTIVE_BRAIN_SCALING && !podProfile() && systemMonitor.metrics.memory.total > 0) {
    const settings = systemMonitor.getRecommendedSettings();
    const stress = systemMonitor.getSystemStressLevel();

    // Critical brain is never scaled down
    const scaled = { ...config };

    if (stress.score > 30) {
      // Scale down non-critical brains based on system load
      const { contextScale, concurrentLimit, timeoutScale } = settings;

      // Conscious brain (user-facing chat) should NEVER lose context capacity
      // even under load - it's the core user experience. Only reduce concurrency.
      const brainScales = {
        conscious: { 
          context: 1.0, // Always keep full context for conscious brain
          concurrent: Math.max(0.5, concurrentLimit * 0.5) 
        },
        utility: { 
          // Utility does quick actions - can scale context aggressively
          // even under normal load since tasks are typically short
          context: Math.max(0.25, contextScale * 0.5),
          concurrent: Math.max(0.5, concurrentLimit * 0.5) 
        },
        subconscious: { 
          context: Math.max(0.25, contextScale * 0.75),
          concurrent: Math.max(0.25, concurrentLimit * 0.5) 
        },
        multimodal: { 
          context: Math.max(0.5, contextScale * 0.75),
          concurrent: Math.max(0.5, concurrentLimit * 0.5) 
        }
      };

      for (const [brainName, cfg] of Object.entries(scaled)) {
        if (brainName === 'repair') continue; // Never scale repair

        const scale = brainScales[brainName];
        if (scale) {
          scaled[brainName] = {
            ...cfg,
            contextWindow: brainName === 'conscious' ? cfg.contextWindow : // Preserve conscious context
                             Math.floor(cfg.contextWindow * scale.context),
            maxConcurrent: Math.max(
              brainName === 'repair' ? 2 : Math.floor(cfg.maxConcurrent * scale.concurrent),
              brainName === 'repair' ? 4 : 2
            ),
            timeout: Math.floor(cfg.timeout * timeoutScale)
          };

          // Deactivate background brains under heavy load
          if (brainName === 'subconscious' && stress.score > 70) {
            scaled[brainName] = { ...scaled[brainName], active: false };
          }
          if (brainName === 'multimodal' && stress.score > 75) {
            scaled[brainName] = { ...scaled[brainName], active: false };
          }
        }
      }
    }

    config = scaled;
  }

  return config;
}

// Get adaptive system status
export function getSystemStatus() {
  if (!ADAPTIVE_BRAIN_SCALING) {
    return { adaptiveScaling: false, stressScore: 0 };
  }

  return {
    adaptiveScaling: true,
    stressScore: systemMonitor.getSystemStressLevel().score,
    recommendations: systemMonitor.getRecommendedSettings(),
    ...systemMonitor.getSystemStressLevel(),
    timestamp: systemMonitor.lastCheck
  };
}

/** Diagnostic — returns the resolved profile metadata. */
export function getActiveBrainProfile() {
  return { profile: _activeProfile, source: _activeSource };
}

// ── Phase D — multi-endpoint round-robin + inflight tracking ────────────────
//
// Per-endpoint inflight counters let us prefer the less-loaded endpoint when
// a brain has more than one. Without this, naive round-robin would oscillate
// between a wedged endpoint and a healthy one.

/** @type {Map<string, number>} endpoint URL → inflight count */
const _endpointInflight = new Map();
/** @type {Map<string, number>} endpoint URL → consecutive failures */
const _endpointFailures = new Map();
/** @type {Map<string, number>} endpoint URL → last health probe (epoch ms) */
const _endpointLastHealthy = new Map();
/** @type {Map<string, { ok: number, fail: number }>} endpoint URL → finished calls */
const _endpointCompleted = new Map();
/** @type {Map<string, number>} brain name → round-robin cursor */
const _rrCursor = new Map();

function _candidatesForBrain(brainName, { includeCloud = false } = {}) {
  const cfg = getActiveBrainConfig()[brainName];
  // Phase 4 proxy substitution already happened in _parseEndpoints when
  // BRAIN_CONFIG was built, so cfg.url/.urls are the proxy already if
  // OLLAMA_PROXY_URL is set — nothing to do here.
  let local = cfg
    ? (Array.isArray(cfg.urls) && cfg.urls.length ? cfg.urls : (cfg.url ? [cfg.url] : []))
    : [];
  if (isAirgapEnabled()) {
    // Air-gap: only loopback/internal brain endpoints are candidates, and
    // the cloud pool never joins — even if a slot was configured with a
    // public URL or a caller passes includeCloud.
    local = local.filter((u) => {
      const host = urlHostname(u);
      return host && isLocalOrInternalHost(host);
    });
    return local;
  }
  if (!includeCloud) return local;
  // Concurrency item (b) (Private/High Power Mode plan) — opt-in cloud
  // pool candidate. Only ever appended when a caller explicitly passes
  // `includeCloud: true`, which must only ever come from an
  // already-mode-gated High-Power-Mode call site (this function has no
  // mode awareness of its own — see the header note on pickBrainEndpoint
  // below). A sentinel string, never a real URL — real endpoints always
  // start with a URL scheme (http://...), so a caller distinguishes a
  // cloud pick with `candidate.startsWith("cloud:")` and dispatches it
  // via server/lib/platform-providers.js#platformProviderChat instead of
  // fetching it directly. Guarded with try/catch (not that a static ESM
  // import can meaningfully fail at this call site, but the platform-
  // providers.js call itself reads process.env and is defensive-coded to
  // never throw either way) so this optional path can never take down
  // the base local-only picker.
  let cloud = [];
  try {
    const providerId = platformProviderIdForSlot(brainName);
    if (providerId) cloud = [`cloud:${providerId}`];
  } catch { /* platform-providers.js unavailable or not configured — local-only */ }
  return [...local, ...cloud];
}

/**
 * Pick an endpoint URL for a brain. Strategy:
 *   1. Choose the endpoint with the fewest inflight calls.
 *   2. Tiebreak by round-robin cursor so multiple equal endpoints share load.
 *   3. Endpoints with ≥3 consecutive failures are deprioritised.
 *
 * `opts.includeCloud` (default false): when true, a configured High Power
 * Mode platform provider for this slot joins the pool as a `cloud:<id>`
 * sentinel candidate and competes on the SAME least-inflight + failure-
 * penalty + round-robin scoring as the local Ollama endpoints — so under
 * load, a call that would otherwise queue behind a busy local instance can
 * instead land on an operator-funded external endpoint with headroom.
 * NEVER pass `includeCloud: true` from a Private-Mode call site — this
 * function has no brain_mode awareness of its own; the caller is
 * responsible for having already gated on `mode !== 'private'` (the exact
 * same responsibility platform-providers.js#platformProviderChat's own
 * header already documents for itself). This primitive is not yet wired
 * into any live dispatch call site's precedence order (byo-router.js
 * #brainChat's BYO -> platform -> Ollama sequence stays as-is, tested and
 * unchanged) — it exists so a future caller CAN use pool-based selection
 * instead of the sequential fallback chain, without needing to touch this
 * function again.
 */
export function pickBrainEndpoint(brainName, opts = {}) {
  const candidates = _candidatesForBrain(brainName, opts);
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  let best = null;
  let bestScore = Infinity;
  let bestIdx = 0;
  candidates.forEach((url, idx) => {
    const inflight = _endpointInflight.get(url) || 0;
    const failures = _endpointFailures.get(url) || 0;
    // Heavy failure penalty so wedged endpoints are starved.
    const score = inflight + (failures >= 3 ? 1_000 : 0);
    if (score < bestScore) { best = url; bestScore = score; bestIdx = idx; }
  });

  // Round-robin tiebreak among equal-score endpoints.
  const ties = candidates
    .map((url, idx) => ({ url, idx, score: (_endpointInflight.get(url) || 0) + ((_endpointFailures.get(url) || 0) >= 3 ? 1_000 : 0) }))
    .filter(c => c.score === bestScore);
  if (ties.length > 1) {
    const cursor = (_rrCursor.get(brainName) || 0) % ties.length;
    best = ties[cursor].url;
    bestIdx = ties[cursor].idx;
    _rrCursor.set(brainName, cursor + 1);
  }

  return best;
}

/** Increment the inflight counter for an endpoint (call before the request). */
export function noteEndpointStart(url) {
  if (!url) return;
  _endpointInflight.set(url, (_endpointInflight.get(url) || 0) + 1);
}

/** Decrement the inflight counter for an endpoint (call after the request). */
export function noteEndpointFinish(url, { ok = true } = {}) {
  if (!url) return;
  const cur = _endpointInflight.get(url) || 0;
  _endpointInflight.set(url, Math.max(0, cur - 1));
  const done = _endpointCompleted.get(url) || { ok: 0, fail: 0 };
  if (ok) {
    _endpointFailures.set(url, 0);
    _endpointLastHealthy.set(url, Date.now());
    done.ok += 1;
  } else {
    _endpointFailures.set(url, (_endpointFailures.get(url) || 0) + 1);
    done.fail += 1;
  }
  _endpointCompleted.set(url, done);
}

/** Diagnostic snapshot — used by /api/admin/brain-endpoints. */
export function getEndpointStats() {
  const out = {};
  const config = getActiveBrainConfig();
  for (const [brainName, cfg] of Object.entries(config)) {
    const urls = Array.isArray(cfg.urls) && cfg.urls.length ? cfg.urls : [cfg.url];
    out[brainName] = urls.map((url) => {
      const done = _endpointCompleted.get(url) || { ok: 0, fail: 0 };
      return {
        url,
        inflight: _endpointInflight.get(url) || 0,
        failures: _endpointFailures.get(url) || 0,
        lastHealthyAt: _endpointLastHealthy.get(url) || 0,
        completedOk: done.ok,
        completedFail: done.fail,
      };
    });
  }
  return out;
}

/** Test-only — reset trackers between tests. */
export function _resetEndpointStats() {
  _endpointInflight.clear();
  _endpointFailures.clear();
  _endpointLastHealthy.clear();
  _endpointCompleted.clear();
  _rrCursor.clear();
}

/** Dynamic context for request — used by the context orchestrator. */
export function dynamicContextForRequest(brainName = 'conscious', request = {}) {
  if (request._useOrchestrator) {
    return null;
  }
  const config = getActiveBrainConfig();
  const brainConfig = config[brainName] || config.conscious;
  return brainConfig.contextWindow || 8192;
}
