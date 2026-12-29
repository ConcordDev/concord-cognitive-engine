// server/lib/asset-gen/organic/remote-3d.js
//
// Remote 3D generation: one request in, one real GLB out, or an honest
// named failure. This replaces the retired local generation service the
// chat tool and the organic asset pipeline used to call.
//
// Flow:
//   text  -> multimodal brain cleans the prompt, picks a category (code
//            maps the category to a triangle budget), rejects junk/unsafe
//   image -> straight to image-to-3D; the brain only moderates, it never
//            rewrites the image into a prompt
//   -> primary provider (Meshy API v2) -> fal TRELLIS -> Hugging Face
//      fallback (supplied by the caller, see providers.js)
//   -> caller normalizes (glb-normalize.js), saves, and shows the model
//      in the existing viewer / asset registry.
//
// Keys come from the environment only (MESHY_API_KEY, FAL_KEY). A missing
// key skips that provider cleanly. Caps: a per-user daily cap and a
// global monthly primary-provider budget, both env-configurable and
// persisted in gen3d_usage (migration 563) when a db handle is supplied;
// without one they are process-local, never silently unlimited.
// Nothing here fabricates a result: capped, rejected, not-configured and
// provider-failed are all returned as named states with no model.

import { TASK_PROMPTS } from "../../prompt-registry.js";
import { isGlb } from "../../pollinations-image.js";

export const GEN3D_CATEGORIES = Object.freeze({
  critter: 6_000,
  fauna: 10_000,
  character: 15_000,
  monster: 15_000,
  hybrid: 15_000,
  mount: 15_000,
  boss: 32_000,
  flora: 8_000,
  architecture: 15_000,
  environment: 8_000,
  prop: 8_000,
  vehicle: 15_000,
  object: 10_000,
});

const MESHY_BASE = "https://api.meshy.ai/openapi/v2";
const FAL_QUEUE_BASE = "https://queue.fal.run";

function envInt(env, name, fallback, min, max) {
  const n = Number(env?.[name]);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

export function gen3dConfig(env = process.env) {
  return {
    dailyCap: envInt(env, "GEN3D_DAILY_CAP", 3, 0, 10_000),
    monthlyPrimaryBudget: envInt(env, "GEN3D_MONTHLY_PRIMARY_BUDGET", 100, 0, 1_000_000),
    providerTimeoutMs: envInt(env, "GEN3D_TIMEOUT_MS", 480_000, 5_000, 1_800_000),
    pollMs: envInt(env, "GEN3D_POLL_MS", 5_000, 250, 60_000),
    maxGlbBytes: envInt(env, "GEN3D_MAX_GLB_BYTES", 64 * 1024 * 1024, 1024, 512 * 1024 * 1024),
    meshyKey: String(env?.MESHY_API_KEY || "").trim() || null,
    falKey: String(env?.FAL_KEY || "").trim() || null,
    meshyTextureModel: String(env?.MESHY_TEXTURE_MODEL || "meshy-7").trim(),
    falModel: String(env?.GEN3D_FAL_MODEL || "fal-ai/trellis").trim(),
    requireVision: String(env?.GEN3D_REQUIRE_VISION || "").trim() === "1",
  };
}

// ── usage counters ──────────────────────────────────────────────────────────
// Reservation semantics: reserve() increments only while under the cap and
// returns whether it did; release() gives a reservation back. A generation
// keeps its daily reservation only when it produces a model, and keeps its
// monthly primary reservation once the primary provider accepts a task.

const memoryUsage = new Map();

function usageKey(scope, period, userId) {
  return `${scope}\n${period}\n${userId}`;
}

function ensureUsageTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS gen3d_usage (
    scope TEXT NOT NULL, period TEXT NOT NULL, user_id TEXT NOT NULL DEFAULT '',
    count INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (scope, period, user_id)) WITHOUT ROWID`);
}

export function reserveUsage(db, { scope, period, userId = "", cap }) {
  if (!(cap > 0)) return { ok: false, count: cap, cap };
  if (db) {
    ensureUsageTable(db);
    const row = db.prepare(`
      INSERT INTO gen3d_usage (scope, period, user_id, count, updated_at)
      VALUES (?, ?, ?, 1, unixepoch())
      ON CONFLICT(scope, period, user_id) DO UPDATE
        SET count = count + 1, updated_at = unixepoch()
        WHERE gen3d_usage.count < ?
      RETURNING count
    `).get(scope, period, userId, cap);
    if (row) return { ok: true, count: row.count, cap };
    const cur = db.prepare(
      "SELECT count FROM gen3d_usage WHERE scope = ? AND period = ? AND user_id = ?",
    ).get(scope, period, userId);
    return { ok: false, count: cur?.count ?? cap, cap };
  }
  const key = usageKey(scope, period, userId);
  const count = memoryUsage.get(key) || 0;
  if (count >= cap) return { ok: false, count, cap };
  memoryUsage.set(key, count + 1);
  return { ok: true, count: count + 1, cap };
}

export function releaseUsage(db, { scope, period, userId = "" }) {
  if (db) {
    ensureUsageTable(db);
    db.prepare(`
      UPDATE gen3d_usage SET count = MAX(count - 1, 0), updated_at = unixepoch()
      WHERE scope = ? AND period = ? AND user_id = ?
    `).run(scope, period, userId);
    return;
  }
  const key = usageKey(scope, period, userId);
  memoryUsage.set(key, Math.max((memoryUsage.get(key) || 0) - 1, 0));
}

export function usageCount(db, { scope, period, userId = "" }) {
  if (db) {
    ensureUsageTable(db);
    return db.prepare(
      "SELECT count FROM gen3d_usage WHERE scope = ? AND period = ? AND user_id = ?",
    ).get(scope, period, userId)?.count ?? 0;
  }
  return memoryUsage.get(usageKey(scope, period, userId)) || 0;
}

const dayPeriod = (now) => now.toISOString().slice(0, 10);
const monthPeriod = (now) => now.toISOString().slice(0, 7);

// ── request preparation (multimodal brain) ──────────────────────────────────

function parseBrainJson(text) {
  const raw = String(text || "");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(raw.slice(start, end + 1)); } catch { return null; }
}

const JUNK_RE = /^(?:https?:\/\/\S+|\S*[{}[\];=<>]\S*)$/i;

export function localPromptGuard(prompt) {
  const clean = String(prompt || "").replace(/\s+/g, " ").trim();
  if (clean.length < 3) return { ok: false, reason: "empty_prompt", error: "Describe the object you want as a 3D model." };
  if (!/[a-z]/i.test(clean) || JUNK_RE.test(clean)) {
    return { ok: false, reason: "rejected", error: "That does not describe a 3D object. Describe the object you want instead." };
  }
  return { ok: true, prompt: clean.slice(0, 800) };
}

async function defaultBrainChat(args) {
  const { brainChat } = await import("../../byo-router.js");
  return brainChat(args);
}

async function defaultCallVision(imageB64, prompt, opts) {
  const { callVision } = await import("../../vision-inference.js");
  return callVision(imageB64, prompt, opts);
}

/**
 * Clean a text request and pick its category/LOD budget. The brain's word
 * is validated by code: unknown categories fall back to "object", the
 * budget always comes from GEN3D_CATEGORIES (or the caller's plan budget),
 * and a brain outage degrades to the deterministic local guard unless
 * GEN3D_REQUIRE_VISION=1. Provider-side moderation stays on either way.
 */
export async function prepareTextRequest({
  prompt, categoryHint = null, lod0MaxTris = null, db = null, userId = null,
  env = process.env, brainChat = defaultBrainChat, timeoutMs = 30_000,
} = {}) {
  const guard = localPromptGuard(prompt);
  if (!guard.ok) return guard;
  const hinted = GEN3D_CATEGORIES[categoryHint] ? categoryHint : null;
  const budgetFor = (category) => {
    const planned = Number(lod0MaxTris);
    if (Number.isFinite(planned) && planned > 0) return Math.floor(planned);
    return GEN3D_CATEGORIES[category] || GEN3D_CATEGORIES.object;
  };
  let brain = null;
  try {
    const r = await brainChat({
      db, userId, slot: "multimodal",
      messages: [
        { role: "system", content: TASK_PROMPTS.gen3dPrepare({ categories: Object.keys(GEN3D_CATEGORIES) }) },
        { role: "user", content: guard.prompt },
      ],
      opts: { temperature: 0.1, maxTokens: 400, timeoutMs },
    });
    if (r?.ok !== false) brain = parseBrainJson(r?.text ?? r?.content);
  } catch { brain = null; }
  if (!brain) {
    if (gen3dConfig(env).requireVision) {
      return { ok: false, reason: "vision_unavailable", error: "3D generation is unavailable right now. Try again in a minute." };
    }
    const category = hinted || "object";
    return { ok: true, prompt: guard.prompt, category, lod0MaxTris: budgetFor(category), preparedBy: "local" };
  }
  if (brain.ok === false) {
    return { ok: false, reason: "rejected", error: "That request can't be turned into a 3D model. Describe a different object." };
  }
  const cleaned = localPromptGuard(brain.prompt);
  const category = GEN3D_CATEGORIES[brain.category] ? brain.category : (hinted || "object");
  return {
    ok: true,
    prompt: cleaned.ok ? cleaned.prompt : guard.prompt,
    category,
    lod0MaxTris: budgetFor(category),
    preparedBy: "vision",
  };
}

/** Moderation only for image input; the image itself is never rewritten. */
export async function moderateImageRequest({
  imageB64, env = process.env, callVision = defaultCallVision, timeoutMs = 30_000,
} = {}) {
  void env;
  let verdict = null;
  try {
    const r = await callVision(imageB64, TASK_PROMPTS.gen3dImageModeration(), { timeoutMs });
    if (r?.ok) verdict = parseBrainJson(r.content);
  } catch { verdict = null; }
  if (!verdict) {
    return { ok: false, reason: "vision_unavailable", error: "That image could not be checked right now. Try again in a minute." };
  }
  if (verdict.ok === false) {
    return { ok: false, reason: "rejected", error: "That image can't be turned into a 3D model." };
  }
  return { ok: true };
}

// ── provider plumbing ───────────────────────────────────────────────────────

const sleepDefault = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function isAbort(err) {
  return err?.name === "AbortError" || err?.name === "TimeoutError" || /aborted|timed?\s*out/i.test(String(err?.message || ""));
}

async function fetchJson(fetchImpl, url, init, timeoutMs) {
  const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(Math.max(1, timeoutMs)) });
  let body = null;
  try { body = await res.json(); } catch { body = null; }
  return { res, body, status: res?.status ?? (res?.ok ? 200 : 0) };
}

function providerErrorText(body) {
  return String(body?.error?.message || body?.error || body?.message || body?.detail || "").slice(0, 300);
}

function classifyProviderFailure(status, text) {
  const blob = `${status} ${text}`.toLowerCase();
  if (/moderation|content.?policy|safety|nsfw|prohibited/.test(blob)) return "rejected";
  if (status === 402 || /credit|quota|insufficient|balance|billing/.test(blob)) return "credits_exhausted";
  if (status === 401 || status === 403) return "provider_auth";
  if (status === 429) return "provider_rate_limited";
  return "provider_error";
}

function assertDownloadableUrl(url) {
  let parsed;
  try { parsed = new URL(url); } catch { return false; }
  if (parsed.protocol !== "https:") return false;
  const host = parsed.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host === "::1") return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const [a, b] = host.split(".").map(Number);
    if (a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)) return false;
  }
  return true;
}

async function downloadGlb(fetchImpl, url, { timeoutMs, maxBytes }) {
  if (!assertDownloadableUrl(url)) return { ok: false, reason: "provider_error", error: "provider returned an unusable model URL" };
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(Math.max(1, timeoutMs)) });
  if (!(res?.ok ?? (res?.status >= 200 && res?.status < 300))) {
    return { ok: false, reason: "provider_error", error: `model download failed (HTTP ${res?.status ?? "?"})` };
  }
  const declared = Number(res.headers?.get?.("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { ok: false, reason: "model_too_large", error: "the generated model file is too large" };
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > maxBytes) return { ok: false, reason: "model_too_large", error: "the generated model file is too large" };
  if (!isGlb(buf)) return { ok: false, reason: "not_mesh", error: "the provider did not return a 3D model file" };
  return { ok: true, glbBuffer: buf };
}

/**
 * Primary provider: Meshy API v2, one-call text-to-3D or image-to-3D,
 * polled through the shared task route. `onAccepted` fires once the task
 * exists provider-side (that is when the monthly reservation is kept).
 */
export async function meshyGenerate({
  prompt = null, imageUrl = null, lod0MaxTris, config, fetchImpl = fetch,
  sleep = sleepDefault, deadlineMs = 0, onAccepted = () => {},
} = {}) {
  const headers = { Authorization: `Bearer ${config.meshyKey}`, "Content-Type": "application/json" };
  const remain = () => (deadlineMs > 0 ? deadlineMs - Date.now() : config.providerTimeoutMs);
  const body = imageUrl
    ? {
        image_url: imageUrl, should_texture: true, texture_model: config.meshyTextureModel,
        target_formats: ["glb"], target_polycount: lod0MaxTris, should_remesh: true,
        topology: "triangle", moderation: true,
      }
    : {
        prompt: String(prompt).slice(0, 800), should_texture: true,
        texture_model: config.meshyTextureModel, target_formats: ["glb"],
        target_polycount: lod0MaxTris, should_remesh: true,
        topology: "triangle", moderation: true,
      };
  const route = imageUrl ? "/image-to-3d" : "/text-to-3d";
  let created;
  try {
    created = await fetchJson(fetchImpl, `${MESHY_BASE}${route}`,
      { method: "POST", headers, body: JSON.stringify(body) }, Math.min(60_000, remain()));
  } catch (err) {
    return { ok: false, reason: isAbort(err) ? "timeout" : "provider_unreachable", error: String(err?.message || err) };
  }
  const taskId = created.body?.id;
  if (!taskId) {
    const text = providerErrorText(created.body);
    return { ok: false, reason: classifyProviderFailure(created.status, text), error: text || `HTTP ${created.status}` };
  }
  onAccepted(taskId);
  while (remain() > 0) {
    let polled;
    try {
      polled = await fetchJson(fetchImpl, `${MESHY_BASE}/tasks/${encodeURIComponent(taskId)}`,
        { headers }, Math.min(60_000, remain()));
    } catch (err) {
      return { ok: false, reason: isAbort(err) ? "timeout" : "provider_unreachable", error: String(err?.message || err), taskId };
    }
    const task = polled.body || {};
    if (task.status === "SUCCEEDED") {
      const glbUrl = task.output?.model_urls?.glb;
      if (!glbUrl) return { ok: false, reason: "not_mesh", error: "the provider finished without a model file", taskId };
      const dl = await downloadGlb(fetchImpl, glbUrl, { timeoutMs: Math.min(120_000, remain()), maxBytes: config.maxGlbBytes });
      return dl.ok ? { ...dl, taskId } : { ...dl, taskId };
    }
    if (task.status === "FAILED" || task.status === "CANCELED") {
      const text = String(task.task_error?.message || task.status);
      return { ok: false, reason: classifyProviderFailure(0, text), error: text, taskId };
    }
    const retryAfter = Number(polled.res?.headers?.get?.("retry-after"));
    const wait = Number.isFinite(retryAfter) && retryAfter > 0
      ? Math.max(1_000, Math.min(15_000, retryAfter * 1000))
      : config.pollMs;
    await sleep(Math.min(wait, Math.max(0, remain())));
  }
  return { ok: false, reason: "timeout", error: "3D generation timed out before the model finished.", taskId };
}

/** Fallback provider: fal TRELLIS (image-to-3D) through the queue API. */
export async function falGenerate({
  imageUrl, config, fetchImpl = fetch, sleep = sleepDefault, deadlineMs = 0,
} = {}) {
  const headers = { Authorization: `Key ${config.falKey}`, "Content-Type": "application/json" };
  const remain = () => (deadlineMs > 0 ? deadlineMs - Date.now() : config.providerTimeoutMs);
  let submitted;
  try {
    submitted = await fetchJson(fetchImpl, `${FAL_QUEUE_BASE}/${config.falModel}`, {
      method: "POST", headers,
      body: JSON.stringify({ image_url: imageUrl, mesh_simplify: 0.95, texture_size: "1024" }),
    }, Math.min(60_000, remain()));
  } catch (err) {
    return { ok: false, reason: isAbort(err) ? "timeout" : "provider_unreachable", error: String(err?.message || err) };
  }
  const statusUrl = submitted.body?.status_url;
  const responseUrl = submitted.body?.response_url;
  if (!statusUrl || !responseUrl) {
    const text = providerErrorText(submitted.body);
    return { ok: false, reason: classifyProviderFailure(submitted.status, text), error: text || `HTTP ${submitted.status}` };
  }
  while (remain() > 0) {
    let status;
    try {
      status = await fetchJson(fetchImpl, statusUrl, { headers }, Math.min(60_000, remain()));
    } catch (err) {
      return { ok: false, reason: isAbort(err) ? "timeout" : "provider_unreachable", error: String(err?.message || err) };
    }
    if (status.body?.status === "COMPLETED") break;
    if (status.body?.status === "FAILED") {
      const text = providerErrorText(status.body);
      return { ok: false, reason: classifyProviderFailure(0, text), error: text || "generation failed" };
    }
    await sleep(Math.min(config.pollMs, Math.max(0, remain())));
  }
  if (remain() <= 0) return { ok: false, reason: "timeout", error: "3D generation timed out before the model finished." };
  let result;
  try {
    result = await fetchJson(fetchImpl, responseUrl, { headers }, Math.min(60_000, remain()));
  } catch (err) {
    return { ok: false, reason: isAbort(err) ? "timeout" : "provider_unreachable", error: String(err?.message || err) };
  }
  const glbUrl = result.body?.model_mesh?.url || result.body?.model_glb?.url
    || result.body?.mesh?.url || result.body?.glb?.url;
  if (!glbUrl) {
    const text = providerErrorText(result.body);
    return { ok: false, reason: text ? classifyProviderFailure(result.status, text) : "not_mesh", error: text || "the provider finished without a model file" };
  }
  return downloadGlb(fetchImpl, glbUrl, { timeoutMs: Math.min(120_000, remain()), maxBytes: config.maxGlbBytes });
}

async function fetchRemoteImage(imageUrl) {
  const { validateSafeFetchUrl, fetchWithPinnedIp } = await import("../../ssrf-guard.js");
  const check = await validateSafeFetchUrl(imageUrl);
  if (!check.ok) return { ok: false, reason: "blocked_url" };
  const res = await fetchWithPinnedIp(check, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) return { ok: false, reason: "image_fetch_failed" };
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length || buf.length > 12 * 1024 * 1024) return { ok: false, reason: "image_fetch_failed" };
  return { ok: true, imageB64: buf.toString("base64") };
}

// ── orchestration ───────────────────────────────────────────────────────────

function imageDataUrl(imageB64, imageUrl) {
  if (imageUrl) return imageUrl;
  if (!imageB64) return null;
  const raw = String(imageB64).trim();
  if (raw.startsWith("data:image/")) return raw;
  const mime = raw.startsWith("/9j/") ? "image/jpeg" : raw.startsWith("UklGR") ? "image/webp" : "image/png";
  return `data:${mime};base64,${raw}`;
}

function rawImageB64(imageB64) {
  if (!imageB64) return null;
  const raw = String(imageB64).trim();
  const comma = raw.indexOf(",");
  return raw.startsWith("data:") && comma >= 0 ? raw.slice(comma + 1) : raw;
}

/**
 * Generate one 3D model. Exactly one of `prompt` / image input is the
 * subject; an image wins when both are present and skips prompt rewriting.
 *
 * deps: fetchImpl, sleep, brainChat, callVision, hfGenerate (the Hugging
 * Face fallback: async ({prompt, imageB64, seed}) -> {ok, glbBuffer,
 * conceptB64?, reason?, error?}), conceptImage (async ({prompt, seed}) ->
 * {ok, imageB64, reason?}; makes the reference image the image-only
 * fallback providers need for a text request), now.
 *
 * @returns {Promise<{ok:true, glbBuffer, provider, licenseClass, category,
 *   lod0MaxTris, prompt, conceptB64, attempts} | {ok:false, reason, error, attempts}>}
 */
export async function generate3dRemote({
  prompt = null, imageB64 = null, imageUrl = null, categoryHint = null,
  lod0MaxTris = null, seed = 0, userId = null, db = null, deadlineMs = 0,
  env = process.env, fetchImpl = fetch, sleep = sleepDefault,
  brainChat = defaultBrainChat, callVision = defaultCallVision,
  hfGenerate = null, conceptImage = null, now = () => new Date(),
  fetchImageUrl = null,
} = {}) {
  const config = gen3dConfig(env);
  const attempts = [];
  const t0 = Date.now();
  const hasImage = !!(imageB64 || imageUrl);
  if (!hasImage && !String(prompt || "").trim()) {
    return { ok: false, stage: "input", reason: "empty_prompt", error: "Describe the object you want as a 3D model.", attempts };
  }
  if (imageUrl && !assertDownloadableUrl(imageUrl)) {
    return { ok: false, stage: "input", reason: "bad_image_url", error: "That image link can't be used. Upload the image instead.", attempts };
  }

  // Prepare: text is cleaned/categorized; an image is only moderated.
  let preparedPrompt = null;
  let category = GEN3D_CATEGORIES[categoryHint] ? categoryHint : "object";
  let budget = Number(lod0MaxTris) > 0 ? Math.floor(lod0MaxTris) : GEN3D_CATEGORIES[category];
  if (hasImage) {
    if (!imageB64 && imageUrl) {
      // Fetch the image (SSRF-guarded) so it can be moderated here and
      // handed to every provider the same way an upload is.
      const fetched = fetchImageUrl
        ? await fetchImageUrl(imageUrl).catch(() => null)
        : await fetchRemoteImage(imageUrl).catch(() => null);
      if (!fetched?.ok || !fetched.imageB64) {
        return { ok: false, stage: "input", reason: "image_fetch_failed", error: "That image could not be loaded. Upload the image instead.", attempts };
      }
      imageB64 = fetched.imageB64;
      imageUrl = null;
    }
    const mod = await moderateImageRequest({ imageB64: rawImageB64(imageB64), env, callVision });
    if (!mod.ok) return { ok: false, stage: "moderation", reason: mod.reason, error: mod.error, attempts };
  } else {
    const prep = await prepareTextRequest({
      prompt, categoryHint, lod0MaxTris, db, userId, env, brainChat,
    });
    if (!prep.ok) return { ok: false, stage: "prepare", reason: prep.reason, error: prep.error, attempts };
    preparedPrompt = prep.prompt;
    category = prep.category;
    budget = prep.lod0MaxTris;
  }

  // Per-user daily cap: reserved now, kept only on success.
  const owner = String(userId || "anonymous");
  const day = dayPeriod(now());
  const daily = reserveUsage(db, { scope: "user_day", period: day, userId: owner, cap: config.dailyCap });
  if (!daily.ok) {
    return {
      ok: false, stage: "cap", reason: "daily_cap",
      error: `You've reached today's limit of ${config.dailyCap} 3D generation${config.dailyCap === 1 ? "" : "s"}. Try again tomorrow.`,
      attempts,
    };
  }
  const releaseDaily = () => releaseUsage(db, { scope: "user_day", period: day, userId: owner });
  const fail = (reason, error, stage = "provider") => {
    releaseDaily();
    return { ok: false, stage, reason, error, attempts, category, lod0MaxTris: budget };
  };
  const succeed = (r, provider, licenseClass) => ({
    ok: true, glbBuffer: r.glbBuffer, provider, licenseClass, category,
    lod0MaxTris: budget, prompt: preparedPrompt, conceptB64: r.conceptB64 || null,
    taskId: r.taskId || null, attempts,
    seconds: Math.round((Date.now() - t0) / 1000),
  });
  const remain = () => (deadlineMs > 0 ? deadlineMs - Date.now() : Infinity);
  let conceptB64 = hasImage ? rawImageB64(imageB64) : null;
  const ensureConcept = async () => {
    if (conceptB64 || imageUrl) return { ok: true };
    if (!conceptImage) return { ok: false, reason: "no_concept_image" };
    const made = await conceptImage({ prompt: preparedPrompt, seed });
    if (!made?.ok || !made.imageB64) return { ok: false, reason: made?.reason || "concept_failed", error: made?.error };
    conceptB64 = rawImageB64(made.imageB64);
    return { ok: true };
  };

  // 1) Primary provider.
  if (!config.meshyKey) {
    attempts.push({ provider: "meshy", reason: "not_configured" });
  } else if (remain() < 5_000) {
    attempts.push({ provider: "meshy", reason: "timeout" });
  } else {
    const month = monthPeriod(now());
    const monthly = reserveUsage(db, { scope: "primary_month", period: month, userId: "", cap: config.monthlyPrimaryBudget });
    if (!monthly.ok) {
      attempts.push({ provider: "meshy", reason: "monthly_budget_exhausted" });
    } else {
      let accepted = false;
      const r = await meshyGenerate({
        prompt: preparedPrompt, imageUrl: imageDataUrl(imageB64, imageUrl),
        lod0MaxTris: budget, config, fetchImpl, sleep, deadlineMs,
        onAccepted: () => { accepted = true; },
      });
      if (!accepted) releaseUsage(db, { scope: "primary_month", period: month, userId: "" });
      attempts.push({ provider: "meshy", reason: r.ok ? "ok" : r.reason });
      if (r.ok) return succeed(r, "meshy", "owned");
      if (r.reason === "rejected") {
        return fail("rejected", "That request can't be turned into a 3D model. Describe a different object.", "moderation");
      }
    }
  }

  // 2) fal TRELLIS fallback (image-to-3D; a text request needs a concept).
  if (!config.falKey) {
    attempts.push({ provider: "fal", reason: "not_configured" });
  } else if (remain() < 5_000) {
    attempts.push({ provider: "fal", reason: "timeout" });
  } else {
    const concept = await ensureConcept();
    if (!concept.ok) {
      attempts.push({ provider: "fal", reason: concept.reason });
    } else {
      const r = await falGenerate({
        imageUrl: imageDataUrl(conceptB64, imageUrl), config, fetchImpl, sleep, deadlineMs,
      });
      attempts.push({ provider: "fal", reason: r.ok ? "ok" : r.reason });
      if (r.ok) return succeed({ ...r, conceptB64 }, "fal", "tradeable");
      if (r.reason === "rejected") {
        return fail("rejected", "That request can't be turned into a 3D model. Describe a different object.", "moderation");
      }
    }
  }

  // 3) Hugging Face fallback (existing pipeline, supplied by the caller).
  if (!hfGenerate) {
    attempts.push({ provider: "huggingface", reason: "not_configured" });
  } else if (remain() < 5_000) {
    attempts.push({ provider: "huggingface", reason: "timeout" });
  } else {
    const concept = hasImage ? { ok: true } : await ensureConcept();
    const r = await hfGenerate({
      prompt: preparedPrompt, imageB64: conceptB64, imageUrl, seed,
      conceptReason: concept.ok ? null : concept.reason,
    }).catch((err) => ({ ok: false, reason: "provider_error", error: String(err?.message || err) }));
    attempts.push({ provider: "huggingface", reason: r?.ok ? "ok" : (r?.reason || "provider_error") });
    if (r?.ok && isGlb(r.glbBuffer)) {
      return succeed({ ...r, conceptB64: r.conceptB64 || conceptB64 }, "huggingface", "tradeable");
    }
    if (r?.ok) attempts[attempts.length - 1].reason = "not_mesh";
  }

  const configured = attempts.some((a) => a.reason !== "not_configured");
  if (!configured) {
    return fail("not_configured", "3D generation is not configured on this server yet.");
  }
  if (attempts.some((a) => a.reason === "timeout") && remain() < 5_000) {
    return fail("timeout", "3D generation timed out before the model finished. Try again in a moment.");
  }
  return fail("provider_unavailable", "3D generation is unavailable right now. Try again in a minute.");
}
