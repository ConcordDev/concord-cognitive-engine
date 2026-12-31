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
// persisted in gen3d_usage (migration 582) when a db handle is supplied;
// without one they are process-local, never silently unlimited.
// Nothing here fabricates a result: capped, rejected, not-configured and
// provider-failed are all returned as named states with no model.

import crypto from "crypto";
import net from "net";
import { TASK_PROMPTS } from "../../prompt-registry.js";
import { isGlb } from "../../pollinations-image.js";
import { validateSafeFetchUrl, fetchWithPinnedIp, isPrivateIpAddress } from "../../ssrf-guard.js";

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
  const raw = env?.[name];
  // Empty/unset/invalid falls back to the default — never to 0. An
  // explicit "0" is a real value (cap/budget 0 blocks) and is kept.
  if (raw === undefined || raw === null || String(raw).trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min) return fallback;
  return Math.min(max, Math.floor(n));
}

export function gen3dConfig(env = process.env) {
  return {
    dailyCap: envInt(env, "GEN3D_DAILY_CAP", 3, 0, 10_000),
    // Per-user monthly generation cap (anonymous bucket included):
    // daily alone lets one account spend ~90 primary generations/month.
    userMonthlyCap: envInt(env, "GEN3D_USER_MONTHLY_CAP", 30, 0, 100_000),
    monthlyPrimaryBudget: envInt(env, "GEN3D_MONTHLY_PRIMARY_BUDGET", 100, 0, 1_000_000),
    // Fallback providers spend real money/GPU too: each gets its own
    // global monthly budget, charged when the provider accepts work.
    monthlyFalBudget: envInt(env, "GEN3D_MONTHLY_FAL_BUDGET", 100, 0, 1_000_000),
    monthlyHfBudget: envInt(env, "GEN3D_MONTHLY_HF_BUDGET", 100, 0, 1_000_000),
    monthlyConceptBudget: envInt(env, "GEN3D_MONTHLY_CONCEPT_BUDGET", 100, 0, 1_000_000),
    providerTimeoutMs: envInt(env, "GEN3D_TIMEOUT_MS", 480_000, 5_000, 1_800_000),
    pollMs: envInt(env, "GEN3D_POLL_MS", 5_000, 250, 60_000),
    maxGlbBytes: envInt(env, "GEN3D_MAX_GLB_BYTES", 64 * 1024 * 1024, 1024, 512 * 1024 * 1024),
    maxImageBytes: envInt(env, "GEN3D_MAX_IMAGE_BYTES", 12 * 1024 * 1024, 1024, 32 * 1024 * 1024),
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

const USAGE_COLUMNS = {
  scope: "TEXT NOT NULL DEFAULT ''", period: "TEXT NOT NULL DEFAULT ''",
  user_id: "TEXT NOT NULL DEFAULT ''", count: "INTEGER NOT NULL DEFAULT 0",
  updated_at: "INTEGER NOT NULL DEFAULT 0",
};

function ensureTableShape(db, table, columns, createSql) {
  db.exec(createSql);
  const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((r) => r.name));
  for (const [name, decl] of Object.entries(columns)) {
    if (!have.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${decl}`);
  }
  const after = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((r) => r.name));
  const missing = Object.keys(columns).filter((c) => !after.has(c));
  if (missing.length) {
    const err = new Error(`${table}_schema_invalid: missing ${missing.join(",")}`);
    err.code = `${table}_schema_invalid`;
    throw err;
  }
}

function ensureUsageTable(db) {
  // A partial pre-existing table (interrupted migration, hand-made stub)
  // is repaired column-by-column; a shape that cannot be repaired throws
  // a named schema error instead of silently miscounting.
  ensureTableShape(db, "gen3d_usage", USAGE_COLUMNS, `CREATE TABLE IF NOT EXISTS gen3d_usage (
    scope TEXT NOT NULL, period TEXT NOT NULL, user_id TEXT NOT NULL DEFAULT '',
    count INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (scope, period, user_id)) WITHOUT ROWID`);
  // A repaired partial table may lack the PK the upsert conflicts on.
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS gen3d_usage_key ON gen3d_usage (scope, period, user_id)");
}

const PROVENANCE_COLUMNS = {
  id: "TEXT NOT NULL DEFAULT ''", provider: "TEXT NOT NULL DEFAULT ''",
  task_id: "TEXT", license_class: "TEXT NOT NULL DEFAULT ''",
  user_id: "TEXT NOT NULL DEFAULT ''", raw_sha256: "TEXT",
  asset_sha256: "TEXT", asset_ref: "TEXT",
  created_at: "INTEGER NOT NULL DEFAULT 0",
};

export function ensureProvenanceTable(db) {
  ensureTableShape(db, "gen3d_generations", PROVENANCE_COLUMNS,
    `CREATE TABLE IF NOT EXISTS gen3d_generations (
      id TEXT PRIMARY KEY, provider TEXT NOT NULL, task_id TEXT,
      license_class TEXT NOT NULL, user_id TEXT NOT NULL DEFAULT '',
      raw_sha256 TEXT, asset_sha256 TEXT, asset_ref TEXT,
      created_at INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID`);
}

export const sha256Hex = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

/**
 * Server-side generation provenance: the record a licence claim is
 * verified against. Written only here, at generation time, bound to the
 * raw GLB hash (and later to the saved asset hash via bind). A declared
 * licence tag on an artifact is never this record.
 */
export function recordGenerationProvenance(db, { provider, taskId = null, licenseClass, userId = "", glbBuffer }) {
  if (!db) return null;
  ensureProvenanceTable(db);
  const id = crypto.randomUUID();
  db.prepare(`INSERT INTO gen3d_generations
    (id, provider, task_id, license_class, user_id, raw_sha256, created_at)
    VALUES (?, ?, ?, ?, ?, ?, unixepoch())`)
    .run(id, provider, taskId, licenseClass, String(userId || ""), glbBuffer ? sha256Hex(glbBuffer) : null);
  return id;
}

export function bindGenerationProvenance(db, id, { assetSha256 = null, assetRef = null, userId = null } = {}) {
  if (!db || !id) return false;
  ensureProvenanceTable(db);
  const row = db.prepare(
    "SELECT user_id, asset_sha256, asset_ref FROM gen3d_generations WHERE id = ?",
  ).get(id);
  if (!row) return false;
  // A provenance record binds once, to its generating user/asset:
  // rebinding it to different bytes or a different asset (which would
  // launder another file into the owned licence) is refused.
  if (row.asset_sha256 && assetSha256 && row.asset_sha256 !== assetSha256) return false;
  if (row.asset_ref && assetRef && String(row.asset_ref) !== String(assetRef)) return false;
  // Exact generating-user match only: a copied assetRef, or a
  // system-owned record, never authorises another user to attach
  // bytes (which would launder a different file into the licence).
  if (!userId || String(row.user_id || "") !== String(userId)) return false;
  const r = db.prepare(`UPDATE gen3d_generations
    SET asset_sha256 = COALESCE(?, asset_sha256), asset_ref = COALESCE(?, asset_ref)
    WHERE id = ?`).run(assetSha256, assetRef, id);
  return r.changes > 0;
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
  // Strict verdict: only ok===true approves. A parsed but malformed
  // verdict (missing/string/other ok) fails closed, never degrades to
  // the local guard as if the brain had approved.
  if (brain.ok !== true) {
    return { ok: false, reason: "moderation_malformed", error: "That request could not be checked. Describe a different object." };
  }
  const cleaned = localPromptGuard(brain.prompt);
  if (!cleaned.ok) {
    return { ok: false, reason: "moderation_malformed", error: "That request could not be checked. Describe a different object." };
  }
  const category = GEN3D_CATEGORIES[brain.category] ? brain.category : (hinted || "object");
  return {
    ok: true,
    prompt: cleaned.prompt,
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
  // Strict verdict: only ok===true approves; anything else fails closed.
  if (verdict.ok !== true) {
    return { ok: false, reason: "moderation_malformed", error: "That image could not be checked. Try a different image." };
  }
  return { ok: true };
}

// ── image input validation ──────────────────────────────────────────────────
// One core check for every image path (chat upload, organic queue,
// fetched URL, generated concept): decoded-size cap plus magic-byte
// sniff for png/jpeg/webp only. Declared mime is never trusted.

export function sniffImageMime(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 3) return null;
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF"
    && buf.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  return null;
}

export function validateImageBuffer(buf, maxBytes) {
  if (!Buffer.isBuffer(buf) || !buf.length) return { ok: false, reason: "bad_image" };
  if (buf.length > maxBytes) return { ok: false, reason: "image_too_large" };
  const mime = sniffImageMime(buf);
  if (!mime) return { ok: false, reason: "bad_image" };
  return { ok: true, mime, bytes: buf.length };
}

export function validateImageB64(imageB64, maxBytes) {
  if (typeof imageB64 !== "string" || !imageB64.trim()) return { ok: false, reason: "bad_image" };
  let raw = imageB64.trim();
  let declaredMime = null;
  if (raw.startsWith("data:")) {
    const comma = raw.indexOf(",");
    if (comma < 0) return { ok: false, reason: "bad_image" };
    declaredMime = raw.slice(5, comma).split(";")[0].toLowerCase();
    if (!/;base64$/i.test(raw.slice(0, comma))) return { ok: false, reason: "bad_image" };
    raw = raw.slice(comma + 1);
  }
  const compact = raw.replace(/\s+/g, "");
  // Bound before decoding: base64 expands ~4/3, so an over-cap payload
  // is refused without materialising it.
  if (compact.length > Math.ceil(maxBytes / 3) * 4 + 4) return { ok: false, reason: "image_too_large" };
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) return { ok: false, reason: "bad_image" };
  const buf = Buffer.from(compact, "base64");
  const v = validateImageBuffer(buf, maxBytes);
  if (!v.ok) return v;
  if (declaredMime && declaredMime !== v.mime) return { ok: false, reason: "bad_image" };
  return { ...v, imageB64: compact };
}

// ── provider plumbing ───────────────────────────────────────────────────────

const sleepDefault = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function isAbort(err) {
  return err?.name === "AbortError" || err?.name === "TimeoutError" || /aborted|timed?\s*out/i.test(String(err?.message || ""));
}

const MAX_PROVIDER_JSON_BYTES = 1024 * 1024;

async function fetchJson(fetchImpl, url, init, timeoutMs) {
  const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(Math.max(1, timeoutMs)) });
  let body = null;
  // Bounded body: provider JSON is small; an unbounded res.json() lets a
  // hostile/broken endpoint stream gigabytes into memory. Stream with a
  // hard cap when a body reader exists; fall back to text/json with a
  // size check for injected test doubles.
  try {
    const declared = Number(res?.headers?.get?.("content-length"));
    if (Number.isFinite(declared) && declared > MAX_PROVIDER_JSON_BYTES) {
      body = null;
      try { await res?.body?.cancel?.(); } catch { /* already closed */ }
    } else if (res?.body && typeof res.body.getReader === "function") {
      const reader = res.body.getReader();
      const chunks = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value?.length || 0;
        if (total > MAX_PROVIDER_JSON_BYTES) {
          try { await reader.cancel(); } catch { /* already closed */ }
          chunks.length = 0;
          break;
        }
        chunks.push(Buffer.from(value));
      }
      if (chunks.length) body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } else if (typeof res?.text === "function") {
      const text = await res.text();
      if (text && text.length <= MAX_PROVIDER_JSON_BYTES) body = JSON.parse(text);
    } else if (typeof res?.json === "function") {
      const parsed = await res.json();
      if (parsed && JSON.stringify(parsed).length <= MAX_PROVIDER_JSON_BYTES) body = parsed;
    }
  } catch { body = null; }
  return { res, body, status: res?.status ?? (res?.ok ? 200 : 0) };
}

function providerErrorText(body) {
  return String(body?.error?.message || body?.error || body?.message || body?.detail || "").slice(0, 300);
}

/**
 * Poll HTTP classification: 401/403/404 (and other 4xx except 429) are
 * terminal provider failures — polling on only burns the deadline.
 * 429/5xx are transient but repeated ones (3 consecutive) are terminal
 * too. Returns a failure reason, or null to keep polling.
 */
export function pollHttpFailure(status, consecutiveTransient) {
  if (status >= 200 && status < 300) return null;
  if (status === 429 || status >= 500) {
    return consecutiveTransient >= 3 ? classifyProviderFailure(status, "") : null;
  }
  if (status >= 400) return classifyProviderFailure(status, "");
  return null;
}

function classifyProviderFailure(status, text) {
  const blob = `${status} ${text}`.toLowerCase();
  if (/moderation|content.?policy|safety|nsfw|prohibited/.test(blob)) return "rejected";
  if (status === 402 || /credit|quota|insufficient|balance|billing/.test(blob)) return "credits_exhausted";
  if (status === 401 || status === 403) return "provider_auth";
  if (status === 429) return "provider_rate_limited";
  return "provider_error";
}

/**
 * Synchronous first line for a provider/user URL: https only, no embedded
 * credentials, no local/metadata names, and IP literals (v4, v6,
 * v4-mapped, ULA, link-local) classified by ssrf-guard. DNS names are
 * fully validated + pinned on the real fetch path below.
 */
export function assertDownloadableUrl(url) {
  let parsed;
  try { parsed = new URL(url); } catch { return false; }
  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost")
    || host.endsWith(".local") || host === "metadata.google.internal"
    || host === "metadata.goog") return false;
  if (net.isIP(host)) return !isPrivateIpAddress(host);
  return true;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * Download a provider GLB. Never throws: every failure is a named
 * provider failure the caller falls through from.
 *
 * Real path (no injected transport): ssrf-guard validates DNS and the pinned
 * fetch revalidates every redirect hop (https enforced per hop), caps
 * the body while streaming, and pins the validated IP.
 * Injected transport (tests, embeddings): redirects are followed manually
 * with the same https + literal-IP revalidation per hop; no auth header
 * is ever attached to a download.
 */
async function downloadGlb(fetchImpl, url, { timeoutMs, maxBytes }) {
  if (!assertDownloadableUrl(url)) {
    return { ok: false, reason: "provider_error", error: "provider returned an unusable model URL" };
  }
  let res;
  try {
    if (fetchImpl === fetch) {
      const check = await validateSafeFetchUrl(url, { allowHttp: false });
      if (!check.ok) return { ok: false, reason: "provider_error", error: "provider returned an unusable model URL" };
      res = await fetchWithPinnedIp(check, {
        signal: AbortSignal.timeout(Math.max(1, timeoutMs)),
        timeoutMs: Math.max(1, timeoutMs), maxBytes, allowHttp: false,
      });
    } else {
      let current = url;
      for (let hop = 0; ; hop++) {
        if (!assertDownloadableUrl(current)) {
          return { ok: false, reason: "provider_error", error: "provider returned an unusable model URL" };
        }
        res = await fetchImpl(current, {
          redirect: "manual",
          signal: AbortSignal.timeout(Math.max(1, timeoutMs)),
        });
        const location = res?.headers?.get?.("location");
        if (!REDIRECT_STATUSES.has(res?.status) || !location) break;
        if (hop >= 5) return { ok: false, reason: "provider_error", error: "model download redirected too many times" };
        try { current = new URL(location, current).toString(); }
        catch { return { ok: false, reason: "provider_error", error: "provider returned an unusable model URL" }; }
      }
    }
  } catch (err) {
    if (err?.code === "SSRF_BODY_TOO_LARGE") {
      return { ok: false, reason: "model_too_large", error: "the generated model file is too large" };
    }
    if (err?.code === "SSRF_BLOCKED" || err?.code === "SSRF_TOO_MANY_REDIRECTS" || err?.code === "SSRF_PIN_FAILED") {
      return { ok: false, reason: "provider_error", error: "provider returned an unusable model URL" };
    }
    return {
      ok: false,
      reason: isAbort(err) ? "timeout" : "provider_unreachable",
      error: `model download failed (${String(err?.message || err).slice(0, 160)})`,
    };
  }
  if (!(res?.ok ?? (res?.status >= 200 && res?.status < 300))) {
    return { ok: false, reason: "provider_error", error: `model download failed (HTTP ${res?.status ?? "?"})` };
  }
  const declaredRaw = res.headers?.get?.("content-length");
  const declared = declaredRaw === null || declaredRaw === undefined ? NaN : Number(declaredRaw);
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { ok: false, reason: "model_too_large", error: "the generated model file is too large" };
  }
  let buf;
  try {
    if (res.body && typeof res.body.getReader === "function") {
      // Stream with a hard cap: never buffer an unbounded body and
      // check its size afterwards.
      const reader = res.body.getReader();
      const chunks = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value?.length || 0;
        if (total > maxBytes) {
          try { await reader.cancel(); } catch { /* already closed */ }
          return { ok: false, reason: "model_too_large", error: "the generated model file is too large" };
        }
        chunks.push(Buffer.from(value));
      }
      buf = Buffer.concat(chunks);
    } else if (Number.isFinite(declared) && declared >= 0 && declared <= maxBytes) {
      // No stream reader (test doubles): only a declared length within
      // the cap may use arrayBuffer(); an unbounded body is refused
      // before it is buffered. Real fetch responses stream above.
      buf = Buffer.from(await res.arrayBuffer());
    } else {
      return { ok: false, reason: "provider_error", error: "model download failed (unbounded body)" };
    }
  } catch (err) {
    return { ok: false, reason: isAbort(err) ? "timeout" : "provider_unreachable", error: `model download failed (${String(err?.message || err).slice(0, 160)})` };
  }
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
    // Submit threw mid-flight: the provider may have accepted (and
    // charged) the task, so the monthly reservation is kept.
    onAccepted(null);
    return { ok: false, reason: isAbort(err) ? "timeout" : "provider_unreachable", error: String(err?.message || err) };
  }
  const taskId = created.body?.id;
  // A 2xx submit means the provider accepted work (and spend) even if
  // the body is malformed: the monthly reservation is kept.
  if (!taskId && created.status >= 200 && created.status < 300) onAccepted(null);
  if (!taskId) {
    const text = providerErrorText(created.body);
    return { ok: false, reason: classifyProviderFailure(created.status, text), error: text || `HTTP ${created.status}` };
  }
  onAccepted(taskId);
  let transientPolls = 0;
  while (remain() > 0) {
    let polled;
    try {
      polled = await fetchJson(fetchImpl, `${MESHY_BASE}/tasks/${encodeURIComponent(taskId)}`,
        { headers }, Math.min(60_000, remain()));
    } catch (err) {
      return { ok: false, reason: isAbort(err) ? "timeout" : "provider_unreachable", error: String(err?.message || err), taskId };
    }
    transientPolls = (polled.status === 429 || polled.status >= 500) ? transientPolls + 1 : 0;
    const httpFailure = pollHttpFailure(polled.status, transientPolls);
    if (httpFailure) {
      const text = providerErrorText(polled.body);
      return { ok: false, reason: httpFailure, error: text || `HTTP ${polled.status}`, taskId };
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

/**
 * A fal queue URL may carry the auth header only when it is https on
 * the exact queue host, with no embedded credentials and no non-443
 * port. Anything else is refused before any credential is sent.
 */
export function isFalQueueUrl(url) {
  let parsed;
  try { parsed = new URL(url); } catch { return false; }
  return parsed.protocol === "https:"
    && parsed.hostname.toLowerCase() === "queue.fal.run"
    && !parsed.username && !parsed.password
    && (!parsed.port || parsed.port === "443");
}

/** Fallback provider: fal TRELLIS (image-to-3D) through the queue API. */
export async function falGenerate({
  imageUrl, config, fetchImpl = fetch, sleep = sleepDefault, deadlineMs = 0,
  onAccepted = () => {},
} = {}) {
  const headers = { Authorization: `Key ${config.falKey}`, "Content-Type": "application/json" };
  const remain = () => (deadlineMs > 0 ? deadlineMs - Date.now() : config.providerTimeoutMs);
  if (!/^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)*$/i.test(String(config.falModel || ""))) {
    return { ok: false, reason: "not_configured", error: "the fallback 3D model is not configured correctly" };
  }
  let submitted;
  try {
    submitted = await fetchJson(fetchImpl, `${FAL_QUEUE_BASE}/${config.falModel}`, {
      method: "POST", headers,
      body: JSON.stringify({ image_url: imageUrl, mesh_simplify: 0.95, texture_size: "1024" }),
    }, Math.min(60_000, remain()));
  } catch (err) {
    onAccepted(null); // submit may have been accepted; keep the budget
    return { ok: false, reason: isAbort(err) ? "timeout" : "provider_unreachable", error: String(err?.message || err) };
  }
  // Prefer URLs we construct from the request id; provider-returned
  // URLs are used only after the https + host allowlist check, so the
  // auth header can never be steered to another host.
  const requestId = typeof submitted.body?.request_id === "string" && submitted.body.request_id
    ? submitted.body.request_id : null;
  let statusUrl = submitted.body?.status_url;
  let responseUrl = submitted.body?.response_url;
  if (requestId && (!isFalQueueUrl(statusUrl) || !isFalQueueUrl(responseUrl))) {
    const base = `${FAL_QUEUE_BASE}/${config.falModel}/requests/${encodeURIComponent(requestId)}`;
    statusUrl = `${base}/status`;
    responseUrl = base;
  }
  // Only a 2xx submit is acceptance: queue URLs riding a 402/error body
  // are not spend, and counting them overcounts the monthly budget.
  if (submitted.status >= 200 && submitted.status < 300) onAccepted(requestId);
  if (!isFalQueueUrl(statusUrl) || !isFalQueueUrl(responseUrl)) {
    const text = providerErrorText(submitted.body);
    const badUrl = !!(statusUrl || responseUrl);
    return {
      ok: false,
      reason: badUrl ? "provider_error" : classifyProviderFailure(submitted.status, text),
      error: badUrl ? "provider returned an unusable queue URL" : (text || `HTTP ${submitted.status}`),
    };
  }
  let transientPolls = 0;
  let completed = false;
  while (remain() > 0) {
    let status;
    try {
      status = await fetchJson(fetchImpl, statusUrl, { headers }, Math.min(60_000, remain()));
    } catch (err) {
      return { ok: false, reason: isAbort(err) ? "timeout" : "provider_unreachable", error: String(err?.message || err) };
    }
    transientPolls = (status.status === 429 || status.status >= 500) ? transientPolls + 1 : 0;
    const httpFailure = pollHttpFailure(status.status, transientPolls);
    if (httpFailure) {
      const text = providerErrorText(status.body);
      return { ok: false, reason: httpFailure, error: text || `HTTP ${status.status}` };
    }
    if (status.body?.status === "COMPLETED") { completed = true; break; }
    if (status.body?.status === "FAILED") {
      const text = providerErrorText(status.body);
      return { ok: false, reason: classifyProviderFailure(0, text), error: text || "generation failed" };
    }
    await sleep(Math.min(config.pollMs, Math.max(0, remain())));
  }
  if (!completed) return { ok: false, reason: "timeout", error: "3D generation timed out before the model finished." };
  let result;
  try {
    result = await fetchJson(fetchImpl, responseUrl, { headers }, Math.min(60_000, remain()));
  } catch (err) {
    return { ok: false, reason: isAbort(err) ? "timeout" : "provider_unreachable", error: String(err?.message || err) };
  }
  if (result.status < 200 || result.status >= 300) {
    const text = providerErrorText(result.body);
    return { ok: false, reason: classifyProviderFailure(result.status, text), error: text || `HTTP ${result.status}` };
  }
  const glbUrl = result.body?.model_mesh?.url || result.body?.model_glb?.url
    || result.body?.mesh?.url || result.body?.glb?.url;
  if (!glbUrl) {
    const text = providerErrorText(result.body);
    return { ok: false, reason: text ? classifyProviderFailure(result.status, text) : "not_mesh", error: text || "the provider finished without a model file" };
  }
  return downloadGlb(fetchImpl, glbUrl, { timeoutMs: Math.min(120_000, remain()), maxBytes: config.maxGlbBytes });
}

async function fetchRemoteImage(imageUrl, maxBytes) {
  // SSRF-guarded + pinned, https on every redirect hop, body capped
  // while streaming, then the same sniff every other image path gets.
  const check = await validateSafeFetchUrl(imageUrl, { allowHttp: false });
  if (!check.ok) return { ok: false, reason: "blocked_url" };
  let res;
  try {
    res = await fetchWithPinnedIp(check, {
      signal: AbortSignal.timeout(15_000), timeoutMs: 15_000, maxBytes, allowHttp: false,
    });
  } catch (err) {
    return { ok: false, reason: err?.code === "SSRF_BODY_TOO_LARGE" ? "image_too_large" : "image_fetch_failed" };
  }
  if (!res.ok) return { ok: false, reason: "image_fetch_failed" };
  const buf = Buffer.from(await res.arrayBuffer());
  const v = validateImageBuffer(buf, maxBytes);
  if (!v.ok) return v;
  return { ok: true, imageB64: buf.toString("base64"), mime: v.mime };
}

// ── orchestration ───────────────────────────────────────────────────────────

function imageDataUrl(imageB64, imageUrl, mime = null) {
  if (imageUrl) return imageUrl;
  if (!imageB64) return null;
  const raw = rawImageB64(imageB64);
  // Mime comes from the sniffed bytes, never from a declared prefix.
  return `data:${mime || sniffImageMime(Buffer.from(raw, "base64")) || "image/png"};base64,${raw}`;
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
  fetchImageUrl = null, actorKind = null,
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
  // The anonymous bucket never spends the primary provider: only an
  // authenticated user, or an explicit system caller, may. Anonymous
  // requests still fall through to the fallback providers under the
  // shared daily cap.
  const owner = String(userId || "anonymous");
  // Kind is derived from identity; actorKind can only downgrade.
  // The anonymous bucket cannot claim "user", and "system" requires
  // an explicit system caller with no user identity of its own.
  const kind = actorKind === "system" && (!userId || owner === "system") ? "system"
    : actorKind === "anonymous"
      || !userId || ["anonymous", "anon", "guest"].includes(owner.toLowerCase())
      ? "anonymous" : "user";

  // Caps first: moderation/prep spend (brain + vision calls) is counted
  // against the per-user daily + monthly caps, anonymous bucket
  // included — otherwise rejected/anonymous requests loop the brain
  // for free. Reservations are kept on prep/moderation outcomes and
  // on success; provider-stage failures release them (below).
  const day = dayPeriod(now());
  const month = monthPeriod(now());
  let daily;
  let userMonthly;
  try {
    daily = reserveUsage(db, { scope: "user_day", period: day, userId: owner, cap: config.dailyCap });
    if (daily.ok) {
      userMonthly = reserveUsage(db, {
        scope: "user_month", period: month, userId: owner, cap: config.userMonthlyCap,
      });
      if (!userMonthly.ok) {
        releaseUsage(db, { scope: "user_day", period: day, userId: owner });
      }
    }
  } catch {
    return { ok: false, stage: "cap", reason: "usage_unavailable", error: "3D generation is unavailable right now. Try again in a minute.", attempts };
  }
  if (!daily.ok) {
    return {
      ok: false, stage: "cap", reason: "daily_cap",
      error: `You've reached today's limit of ${config.dailyCap} 3D generation${config.dailyCap === 1 ? "" : "s"}. Try again tomorrow.`,
      attempts,
    };
  }
  if (!userMonthly.ok) {
    return {
      ok: false, stage: "cap", reason: "monthly_cap",
      error: `You've reached this month's limit of ${config.userMonthlyCap} 3D generations. Try again next month.`,
      attempts,
    };
  }
  let dailyReleased = false;
  const releaseDaily = () => {
    if (dailyReleased) return;
    dailyReleased = true;
    try { releaseUsage(db, { scope: "user_day", period: day, userId: owner }); } catch { /* named at reserve time */ }
    try { releaseUsage(db, { scope: "user_month", period: month, userId: owner }); } catch { /* named at reserve time */ }
  };

  // Prepare: text is cleaned/categorized; an image is only moderated.
  let preparedPrompt = null;
  let category = GEN3D_CATEGORIES[categoryHint] ? categoryHint : "object";
  let budget = Number(lod0MaxTris) > 0 ? Math.floor(lod0MaxTris) : GEN3D_CATEGORIES[category];
  let imageMime = null;
  if (hasImage) {
    if (!imageB64 && imageUrl) {
      // Fetch the image (SSRF-guarded) so it can be moderated here and
      // handed to every provider the same way an upload is.
      const fetched = fetchImageUrl
        ? await fetchImageUrl(imageUrl).catch(() => null)
        : await fetchRemoteImage(imageUrl, config.maxImageBytes).catch(() => null);
      if (!fetched?.ok || !fetched.imageB64) {
        return { ok: false, stage: "input", reason: fetched?.reason || "image_fetch_failed", error: "That image could not be loaded. Upload the image instead.", attempts };
      }
      imageB64 = fetched.imageB64;
      imageUrl = null;
    }
    const v = validateImageB64(imageB64, config.maxImageBytes);
    if (!v.ok) {
      return {
        ok: false, stage: "input", reason: v.reason,
        error: v.reason === "image_too_large"
          ? "That image is too large. Upload a smaller image."
          : "That image can't be used. Upload a PNG, JPEG or WebP image.",
        attempts,
      };
    }
    imageB64 = v.imageB64;
    imageMime = v.mime;
    const mod = await moderateImageRequest({ imageB64, env, callVision });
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

  const fail = (reason, error, stage = "provider") => {
    // Moderation rejections count (prep/moderation spend is not
    // refunded, whichever stage rejected); provider failures release.
    if (stage !== "moderation") releaseDaily();
    return { ok: false, stage, reason, error, attempts, category, lod0MaxTris: budget };
  };
  const succeed = (r, provider, licenseClass) => {
    // Licence class is evidenced by a server provenance record, never
    // by declaration alone. Without a db record the primary result is
    // conservatively blocked_pending; fallback providers have no
    // evidenced licence class in-repo, so they are blocked_pending too.
    let provenanceId = null;
    let evidencedClass = licenseClass;
    if (db) {
      try {
        provenanceId = recordGenerationProvenance(db, {
          provider, taskId: r.taskId || null, licenseClass, userId: owner, glbBuffer: r.glbBuffer,
        });
      } catch { provenanceId = null; }
    }
    if (provider === "meshy" && !provenanceId) evidencedClass = "blocked_pending";
    return {
      ok: true, glbBuffer: r.glbBuffer, provider, licenseClass: evidencedClass,
      provenanceId, glbSha256: sha256Hex(r.glbBuffer), category,
      lod0MaxTris: budget, prompt: preparedPrompt, conceptB64: r.conceptB64 || null,
      taskId: r.taskId || null, attempts, releaseDaily,
      seconds: Math.round((Date.now() - t0) / 1000),
    };
  };
  const remain = () => (deadlineMs > 0 ? deadlineMs - Date.now() : Infinity);
  // Global monthly provider budgets: reserve before spend, keep once
  // the provider accepts work, release when it never did.
  const reserveBudget = (scope, cap) => {
    try {
      const r = reserveUsage(db, { scope, period: month, userId: "", cap });
      let released = false;
      return r.ok ? { ok: true, release: () => {
        if (released) return;
        released = true;
        try { releaseUsage(db, { scope, period: month, userId: "" }); } catch { /* ignore */ }
      } } : { ok: false, reason: "monthly_budget_exhausted" };
    } catch {
      return { ok: false, reason: "usage_unavailable" };
    }
  };

  let conceptB64 = hasImage ? imageB64 : null;
  let conceptMime = imageMime;
  // An uploaded/fetched image was already moderated above; a generated
  // concept has not been seen by anyone and must be moderated before
  // any fallback provider receives it. Brain/vision down = fail closed
  // for fal/HF (the primary provider moderates server-side itself).
  let conceptModerated = hasImage;
  let conceptFailure = null;
  const NO_SPEND = ["not_configured", "no_python_env", "bad_token", "concept_required"];
  const ensureConcept = async () => {
    // One concept attempt per generation: fallback legs share the
    // outcome instead of reserving/spending the concept budget again.
    if (conceptFailure) return conceptFailure;
    if (!conceptB64 && !imageUrl) {
      if (!conceptImage) return { ok: false, reason: "no_concept_image" };
      const budget = reserveBudget("concept_month", config.monthlyConceptBudget);
      if (!budget.ok) return { ok: false, reason: budget.reason };
      let made;
      try { made = await conceptImage({ prompt: preparedPrompt, seed }); }
      catch (err) {
        conceptFailure = { ok: false, reason: "concept_failed", error: String(err?.message || err) };
        return conceptFailure;
      }
      if (!made?.ok || !made.imageB64) {
        // No-spend outcomes give the reservation back; an invoked
        // concept run keeps it.
        if (made?.spent === false || NO_SPEND.includes(made?.reason)) budget.release();
        conceptFailure = { ok: false, reason: made?.reason || "concept_failed", error: made?.error };
        return conceptFailure;
      }
      const v = validateImageB64(made.imageB64, config.maxImageBytes);
      if (!v.ok) {
        conceptFailure = { ok: false, reason: v.reason === "image_too_large" ? "image_too_large" : "concept_failed" };
        return conceptFailure;
      }
      conceptB64 = v.imageB64;
      conceptMime = v.mime;
      conceptModerated = false;
    }
    if (conceptB64 && !conceptModerated) {
      const mod = await moderateImageRequest({ imageB64: conceptB64, env, callVision });
      if (!mod.ok) return { ok: false, reason: mod.reason, error: mod.error, moderation: true };
      conceptModerated = true;
    }
    return { ok: true };
  };

  // 1) Primary provider.
  if (!config.meshyKey) {
    attempts.push({ provider: "meshy", reason: "not_configured" });
  } else if (kind === "anonymous") {
    attempts.push({ provider: "meshy", reason: "anonymous_primary_blocked" });
  } else if (remain() < 5_000) {
    attempts.push({ provider: "meshy", reason: "timeout" });
  } else {
    let monthly = null;
    try {
      monthly = reserveUsage(db, { scope: "primary_month", period: month, userId: "", cap: config.monthlyPrimaryBudget });
    } catch { monthly = null; }
    if (!monthly) {
      attempts.push({ provider: "meshy", reason: "usage_unavailable" });
    } else if (!monthly.ok) {
      attempts.push({ provider: "meshy", reason: "monthly_budget_exhausted" });
    } else {
      let accepted = false;
      let r;
      try {
        r = await meshyGenerate({
          prompt: preparedPrompt, imageUrl: imageDataUrl(imageB64, imageUrl, imageMime),
          lod0MaxTris: budget, config, fetchImpl, sleep, deadlineMs,
          onAccepted: () => { accepted = true; },
        });
      } catch (err) {
        r = { ok: false, reason: "provider_error", error: String(err?.message || err) };
      }
      if (!accepted) {
        try { releaseUsage(db, { scope: "primary_month", period: month, userId: "" }); } catch { /* ignore */ }
      }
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
      if (concept.moderation && concept.reason === "rejected") {
        // Counted: prep/moderation spend is not refunded.
        return { ok: false, stage: "moderation", reason: "rejected", error: "That request can't be turned into a 3D model. Describe a different object.", attempts };
      }
    } else {
      const budget = reserveBudget("fal_month", config.monthlyFalBudget);
      if (!budget.ok) {
        attempts.push({ provider: "fal", reason: budget.reason });
      } else {
      let accepted = false;
      let r;
      try {
        r = await falGenerate({
          imageUrl: imageDataUrl(conceptB64, imageUrl, conceptMime), config, fetchImpl, sleep, deadlineMs,
          onAccepted: () => { accepted = true; },
        });
      } catch (err) {
        r = { ok: false, reason: "provider_error", error: String(err?.message || err) };
      }
      if (!accepted) budget.release();
      attempts.push({ provider: "fal", reason: r.ok ? "ok" : r.reason });
      if (r.ok) return succeed({ ...r, conceptB64 }, "fal", "blocked_pending");
      if (r.reason === "rejected") {
        return fail("rejected", "That request can't be turned into a 3D model. Describe a different object.", "moderation");
      }
      }
    }
  }

  // 3) Hugging Face fallback (existing pipeline, supplied by the caller).
  // It only ever receives a moderated concept image: a prompt-only call
  // would generate its concept inside the HF leg, unmoderated.
  if (!hfGenerate) {
    attempts.push({ provider: "huggingface", reason: "not_configured" });
  } else if (remain() < 5_000) {
    attempts.push({ provider: "huggingface", reason: "timeout" });
  } else {
    const concept = hasImage ? { ok: true } : await ensureConcept();
    if (!concept.ok || !conceptB64) {
      attempts.push({ provider: "huggingface", reason: concept.reason || "no_concept_image" });
      if (concept.moderation && concept.reason === "rejected") {
        // Counted: prep/moderation spend is not refunded.
        return { ok: false, stage: "moderation", reason: "rejected", error: "That request can't be turned into a 3D model. Describe a different object.", attempts };
      }
    } else {
      const budget = reserveBudget("hf_month", config.monthlyHfBudget);
      if (!budget.ok) {
        attempts.push({ provider: "huggingface", reason: budget.reason });
      } else {
        const r = await hfGenerate({
          prompt: preparedPrompt, imageB64: conceptB64, imageUrl: null, seed,
          conceptReason: null,
        }).catch((err) => ({ ok: false, reason: "provider_error", error: String(err?.message || err) }));
        // No-spend outcomes give the budget back; an invoked mesh run keeps it.
        if (!r?.ok && (r?.spent === false
          || ["not_configured", "no_python_env", "bad_token", "concept_required"].includes(r?.reason))) {
          budget.release();
        }
        const oversize = r?.ok && r.glbBuffer
          && r.glbBuffer.length > config.maxGlbBytes;
        attempts.push({ provider: "huggingface", reason: oversize ? "model_too_large" : (r?.ok ? "ok" : (r?.reason || "provider_error")) });
        if (r?.ok && !oversize && isGlb(r.glbBuffer)) {
          return succeed({ ...r, conceptB64: r.conceptB64 || conceptB64 }, "huggingface", "blocked_pending");
        }
        if (r?.ok && !oversize) attempts[attempts.length - 1].reason = "not_mesh";
        if (!r?.ok && r?.reason === "rejected") {
          return fail("rejected", "That request can't be turned into a 3D model. Describe a different object.", "moderation");
        }
      }
    }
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
