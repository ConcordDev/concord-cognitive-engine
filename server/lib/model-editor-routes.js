// server/lib/model-editor-routes.js
//
// In-browser 3D model editor, server side. Editing itself is client-side;
// this module only persists results and reports optional capabilities.
//
//   GET  /api/model-editor/capabilities  — optional AI operation flags
//        (signed-in callers only). Flags are true only when an endpoint
//        and a key are configured in the environment. The key itself is
//        never returned.
//   GET  /api/model-editor/owned?kind=model|texture
//        The caller's own models / images for merge and texture pickers,
//        across every real record shape (generation media DTUs, artifact
//        uploads, saved versions), each with the stream URL that actually
//        serves its bytes. Records without bytes are not listed.
//   POST /api/model-editor/save-version  — raw GLB body. Headers:
//        x-parent-dtu-id (optional; absent = local-file import),
//        x-merged-source-ids / x-texture-source-ids (comma-separated ids
//        of owned records merged in / used as textures),
//        x-local-import: "1" when any merged/texture content came from a
//        local file, x-title. Stores a NEW record; version numbers are
//        derived server-side (monotonic per parent, client claims are
//        ignored) and parents' lineage.children are updated. The saved
//        record carries the MOST RESTRICTIVE licence class and the full
//        raw-asset / creative provenance of everything that went into it,
//        so an edit or merge can never upgrade a restricted asset.
//   POST /api/model-editor/ai/:op        — optional remote operation
//        (retexture | remesh). Refused unless configured and the caller
//        confirms the stated credit cost. Credits are Sparks (gameplay
//        currency, no real-world value; Concord Coin / payments are not
//        touched). The debit and the persisted usage-ledger reservation
//        happen atomically before the upstream call and are refunded on
//        any failure, so usage is only ever charged on success. A finite
//        per-user cap applies by default whenever AI is configured.
//
// Saved GLBs are inspected before storage (size, triangle budget,
// external URIs refused — nothing is ever fetched) and pass through the
// existing glb-normalize path.

import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";
import { storeArtifact } from "./artifact-store.js";
import { classifyProvenance } from "./asset-license-gate.js";
import { normalizeGlb } from "./asset-gen/organic/glb-normalize.js";

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a;
export const MAX_GLB_BYTES = 64 * 1024 * 1024;
export const MAX_GLB_TRIANGLES = 5_000_000;
const CREATIVE_LABEL = "Concordia design via ConKay — game item, not a real-world plan.";

function fail(res, status, error, extra = {}) {
  return res.status(status).json({ ok: false, error, ...extra });
}

export function aiConfig(env = process.env) {
  const endpoint = String(env?.MODEL_EDITOR_AI_ENDPOINT || "").trim();
  const key = String(env?.MODEL_EDITOR_AI_KEY || "").trim();
  const creditCost = Number(env?.MODEL_EDITOR_AI_CREDIT_COST);
  const perUserCap = Number(env?.MODEL_EDITOR_AI_PER_USER_CAP);
  const windowDays = Number(env?.MODEL_EDITOR_AI_CAP_WINDOW_DAYS);
  const timeoutMs = Number(env?.MODEL_EDITOR_AI_TIMEOUT_MS);
  return {
    configured: Boolean(endpoint && key),
    endpoint,
    key,
    creditCost: Number.isFinite(creditCost) && creditCost > 0 ? Math.ceil(creditCost) : 1,
    // Finite by default: configuring an endpoint must never silently mean
    // unlimited spend. An explicit env value overrides the default.
    perUserCap: Number.isFinite(perUserCap) && perUserCap > 0 ? perUserCap : 20,
    capWindowDays: Number.isFinite(windowDays) && windowDays > 0 ? windowDays : 30,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0
      ? Math.min(300_000, Math.max(1_000, timeoutMs)) : 60_000,
  };
}

/** Capability flags for the client. Never includes the key or endpoint. */
export function modelEditorCapabilities(env = process.env, usage = null) {
  const cfg = aiConfig(env);
  return {
    ok: true,
    aiRetexture: cfg.configured,
    aiRemesh: cfg.configured,
    creditCost: cfg.configured ? cfg.creditCost : null,
    perUserCap: cfg.configured ? cfg.perUserCap : null,
    capWindowDays: cfg.configured ? cfg.capWindowDays : null,
    used: cfg.configured && usage ? usage.used : null,
    remaining: cfg.configured && usage ? Math.max(0, cfg.perUserCap - usage.used) : null,
    sparksBalance: usage ? usage.sparksBalance : null,
  };
}

export function ownerOf(dtu) {
  return dtu?.ownerId || dtu?.createdBy || dtu?.authorId || dtu?.author
    || dtu?.meta?.ownerId || dtu?.meta?.createdBy || null;
}

// ── Record shapes ────────────────────────────────────────────────────────
// Generation results are media DTUs (type "media", author, mediaType,
// mimeType, storageRef.artifactRef). Uploads and saved versions are
// artifact DTUs (artifact.type, machine.verifier.format). The stream URL
// differs per shape; a media URL for an artifact record (or vice versa)
// serves nothing.

export function recordMime(dtu) {
  return dtu?.mimeType || dtu?.artifact?.type
    || dtu?.storageRef?.artifactRef?.type
    || dtu?.machine?.verifier?.format || "";
}

export function isMediaRecord(dtu) {
  return dtu?.type === "media" || typeof dtu?.mediaType === "string";
}

export function hasBytes(dtu) {
  if (isMediaRecord(dtu)) return Boolean(dtu?.storageRef?.artifactRef?.diskPath);
  return Boolean(dtu?.artifact?.diskPath || dtu?.artifact?.hash);
}

export function isModelRecord(dtu) {
  if (!dtu) return false;
  // Exact verified GLB mime only. A PNG (or a model/gltf+json record)
  // labelled "model" in meta/mediaType is not a GLB the editor can open:
  // trusting the label made it a dead picker entry and let it pose as a
  // save parent whose provenance the saved GLB would inherit.
  return recordMime(dtu) === "model/gltf-binary";
}

const TEXTURE_MIMES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"]);

export function isTextureRecord(dtu) {
  if (!dtu) return false;
  return TEXTURE_MIMES.has(recordMime(dtu));
}

/** The URL that actually streams this record's bytes. */
export function streamUrlFor(dtu) {
  return isMediaRecord(dtu)
    ? `/api/media/${encodeURIComponent(dtu.id)}/stream`
    : `/api/artifact/${encodeURIComponent(dtu.id)}/stream`;
}

export function ownedItems(STATE, userId, kind) {
  const out = [];
  for (const dtu of STATE.dtus.values()) {
    if (ownerOf(dtu) !== userId) continue;
    if (kind === "model" ? !isModelRecord(dtu) : !isTextureRecord(dtu)) continue;
    // A picker entry whose URL serves metadata JSON instead of bytes is a
    // dead control; only list records that really stream.
    if (!hasBytes(dtu)) continue;
    out.push({
      dtuId: dtu.id,
      title: dtu.title || dtu.originalFilename || "Untitled",
      version: Number(dtu?.meta?.version) || 1,
      parentDtuId: dtu?.meta?.parentDtuId || null,
      url: streamUrlFor(dtu),
      licenseClass: classifyProvenance(dtu).licenseClass,
      createdAt: dtu.createdAt || dtu?.meta?.createdAt || null,
    });
  }
  out.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  return out.slice(0, 200);
}

// ── Licence / provenance ─────────────────────────────────────────────────

const RESTRICTIVENESS = { tradeable: 0, unknown: 1, in_game_only: 2, blocked_pending: 3 };

/** Most restrictive class wins; unknown outranks tradeable (unproven ≠ free). */
export function mostRestrictiveLicenseClass(classes) {
  let worst = "tradeable";
  for (const c of classes || []) {
    const cls = RESTRICTIVENESS[c] !== undefined ? c : "unknown";
    if (RESTRICTIVENESS[cls] > RESTRICTIVENESS[worst]) worst = cls;
  }
  return worst;
}

/** Licence class an edited version inherits from its parent alone. */
export function inheritedLicenseClass(parent) {
  return classifyProvenance(parent).licenseClass;
}

function provenanceFields(record) {
  const meta = record?.meta ?? {};
  const data = record?.data ?? {};
  const pick = (...vals) => vals.find((v) => typeof v === "string" && v) || null;
  return {
    source: pick(meta.source, data.source, record?.source),
    generator: pick(meta.generator, data.generator),
    assetSource: pick(meta.assetSource, data.assetSource),
    provenance: pick(meta.provenance, data.provenance),
    file: pick(meta.file, data.file, meta.fileName, data.fileName, record?.originalFilename),
    design_origin: pick(meta.design_origin, data.design_origin),
    label: pick(meta.label, data.label),
    labels: [...(Array.isArray(meta.labels) ? meta.labels : []),
      ...(Array.isArray(data.labels) ? data.labels : [])].filter((l) => typeof l === "string"),
  };
}

/**
 * Provenance meta for a saved version: the most restrictive licence class
 * across parent + every declared merged/texture source (+ local-file
 * imports, honestly "unknown"), with raw-asset and creative markers
 * carried so the marketplace licence gate keeps refusing what it refused
 * before the edit.
 */
export function provenanceForSave({ parent = null, sources = [], localImport = false, title = "model" }) {
  const records = [parent, ...sources].filter(Boolean);
  const classes = records.map((r) => classifyProvenance(r).licenseClass);
  if (localImport || records.length === 0) classes.push("unknown");
  const licenseClass = mostRestrictiveLicenseClass(classes);
  const fields = records.map(provenanceFields);
  const isCreative = records.some((r) => classifyProvenance(r).isCreative);
  const labels = [...new Set(fields.flatMap((f) => [f.label, ...f.labels]).filter(Boolean))];
  if (isCreative && !labels.some((l) => l.includes("Concordia design via ConKay"))) {
    labels.push(CREATIVE_LABEL);
  }
  const join = (key) => {
    const vals = [...new Set(fields.map((f) => f[key]).filter(Boolean))];
    if (localImport && key === "source") vals.push("local file import (user-declared, unverified)");
    return vals.length ? vals.join(" + ") : null;
  };
  const meta = {
    license_class: licenseClass,
    // The saved record IS a raw GLB file; say so, with its file name, so
    // raw-asset licence rules apply to it exactly as to its sources.
    isRawAsset: true,
    file: `${String(title || "model").replace(/[^\w-]+/g, "-")}.glb`,
    provenance_sources: records.map((r) => ({
      dtuId: r.id,
      licenseClass: classifyProvenance(r).licenseClass,
      source: provenanceFields(r).source,
      generator: provenanceFields(r).generator,
    })),
    ...(localImport ? { localImport: true } : {}),
  };
  for (const key of ["source", "generator", "assetSource", "provenance"]) {
    const v = join(key);
    if (v) meta[key] = v;
  }
  if (isCreative) meta.design_origin = "conkay_creative";
  else {
    const origin = fields.map((f) => f.design_origin).find(Boolean);
    if (origin) meta.design_origin = origin;
  }
  if (labels.length) {
    meta.label = labels[0];
    meta.labels = labels;
  }
  return { licenseClass, meta };
}

// ── GLB inspection (import safety) ───────────────────────────────────────

export function isGlb(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 20 && buf.readUInt32LE(0) === GLB_MAGIC;
}

/**
 * Structural pre-guard for an untrusted GLB: header/chunk bounds, JSON
 * parse, external buffer/image URIs refused (nothing is ever fetched),
 * triangle budget from accessor counts. Errors are generic codes; no
 * parser internals leak to the caller.
 */
export function inspectGlb(buf, { maxTriangles = MAX_GLB_TRIANGLES } = {}) {
  const bad = (error, status = 400) => ({ ok: false, status, error });
  if (!Buffer.isBuffer(buf) || buf.length < 20) return bad("invalid_glb");
  if (buf.readUInt32LE(0) !== GLB_MAGIC) return bad("invalid_glb");
  if (buf.readUInt32LE(4) !== 2) return bad("invalid_glb");
  const declaredLength = buf.readUInt32LE(8);
  if (declaredLength !== buf.length) return bad("invalid_glb");
  const jsonLength = buf.readUInt32LE(12);
  if (buf.readUInt32LE(16) !== CHUNK_JSON) return bad("invalid_glb");
  if (20 + jsonLength > buf.length) return bad("invalid_glb");
  let json;
  try {
    json = JSON.parse(buf.subarray(20, 20 + jsonLength).toString("utf8"));
  } catch {
    return bad("invalid_glb");
  }
  if (!json || typeof json !== "object" || !String(json.asset?.version || "").startsWith("2")) {
    return bad("invalid_glb");
  }
  for (const list of [json.buffers, json.images]) {
    for (const entry of list || []) {
      const uri = entry?.uri;
      if (typeof uri === "string" && uri && !uri.startsWith("data:")) {
        return bad("external_uri_refused");
      }
    }
  }
  // GPU instancing multiplies geometry the editor cannot represent (it
  // would silently keep one copy) and would bypass the triangle budget
  // if uncounted. Refuse it outright, client and server alike.
  const extensionsUsed = [...(json.extensionsUsed || []), ...(json.extensionsRequired || [])];
  if (extensionsUsed.includes("EXT_mesh_gpu_instancing")
    || (json.nodes || []).some((n) => n?.extensions?.EXT_mesh_gpu_instancing)) {
    return bad("instancing_not_supported", 422);
  }
  const accessors = Array.isArray(json.accessors) ? json.accessors : [];
  let triangles = 0;
  for (const mesh of json.meshes || []) {
    for (const prim of mesh?.primitives || []) {
      const mode = prim?.mode ?? 4;
      if (!Number.isInteger(mode) || mode < 0 || mode > 6) return bad("invalid_glb");
      const accessorAt = (ref) => {
        if (ref === undefined) return null;
        if (!Number.isInteger(ref) || ref < 0 || ref >= accessors.length) return undefined;
        return accessors[ref];
      };
      const idx = accessorAt(prim?.indices);
      const pos = accessorAt(prim?.attributes?.POSITION);
      if (idx === undefined || pos === undefined) return bad("invalid_glb");
      const count = idx ? idx.count : pos ? pos.count : NaN;
      // Counts must be non-negative integers: a negative or fractional
      // count must never slip the budget arithmetic below.
      if (!Number.isInteger(count) || count < 0) return bad("invalid_glb");
      if (mode === 4) triangles += Math.floor(count / 3);
      else if (mode === 5 || mode === 6) triangles += Math.max(0, count - 2); // strip / fan
      else return bad("unsupported_primitive_mode", 422); // points / lines: editor cannot preserve them
      if (triangles > maxTriangles) return bad("too_many_triangles", 413);
    }
  }
  return { ok: true, triangles, json };
}

async function readBody(req, limit = MAX_GLB_BYTES) {
  const declared = Number(req.headers?.["content-length"]);
  if (Number.isFinite(declared) && declared > limit) return null;
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > limit) return null;
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

/** Normalize via the shared glb-normalize path; returns stored-ready bytes. */
export async function normalizeGlbBytes(buf, normalize = normalizeGlb) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "model-editor-"));
  const src = path.join(dir, "in.glb");
  const dest = path.join(dir, "out.glb");
  try {
    await fs.promises.writeFile(src, buf);
    const result = await normalize(src, dest);
    if (!result?.ok) return { ok: false, reason: result?.reason || "normalize_failed" };
    return { ok: true, bytes: await fs.promises.readFile(dest) };
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// ── Version saves ────────────────────────────────────────────────────────

/**
 * Next version for a parent, derived from server records only: the
 * parent's own version and every existing child's version. Client claims
 * never enter into it.
 */
export function nextVersionFor(STATE, parent) {
  let max = Number(parent?.meta?.version) || 1;
  for (const dtu of STATE.dtus.values()) {
    if (dtu?.meta?.parentDtuId === parent.id) {
      max = Math.max(max, Number(dtu.meta.version) || 0);
    }
  }
  for (const childId of parent?.lineage?.children || []) {
    const child = STATE.dtus.get(childId);
    if (child) max = Math.max(max, Number(child?.meta?.version) || 0);
  }
  return max + 1;
}

/**
 * Persist an edited GLB as a new version. `parent` may be null for a
 * local-file import. `sources` are the owned records declared as merged
 * in / used as textures; their licence classes bound the result.
 * The parent record's content is never rewritten — only its
 * lineage.children gains the new id.
 */
export async function saveModelVersion({ deps, userId, parent = null, sources = [], localImport = false, title, glbBytes }) {
  const inspected = inspectGlb(glbBytes);
  if (!inspected.ok) return { ok: false, status: inspected.status, error: inspected.error };
  const normalized = await normalizeGlbBytes(glbBytes, deps.normalizeGlb);
  if (!normalized.ok) {
    const known = normalized.reason === "unsupported_required_extension";
    return { ok: false, status: 422, error: known ? normalized.reason : "invalid_glb" };
  }

  const safeTitle = String(title || parent?.title || "Edited model").slice(0, 200);
  let dtuId = deps.uid("artifact");
  while (deps.STATE.dtus.has(dtuId)) dtuId = deps.uid("artifact");
  const artifactRef = await deps.storeArtifact(dtuId, normalized.bytes, "model/gltf-binary", `${safeTitle}.glb`);
  const { licenseClass, meta: provenanceMeta } = provenanceForSave({
    parent, sources, localImport, title: safeTitle,
  });
  const parents = [...new Set([parent?.id, ...sources.map((s) => s.id)].filter(Boolean))];
  const now = new Date().toISOString();

  // Critical section: version derivation + insert + lineage links with no
  // await between them, so concurrent saves cannot collide on a version.
  const version = parent ? nextVersionFor(deps.STATE, parent) : 1;
  const parentVersion = parent ? (Number(parent?.meta?.version) || 1) : null;
  const dtu = {
    id: dtuId,
    tier: "regular",
    scope: "local",
    visibility: "private",
    domain: parent?.domain || "general",
    title: safeTitle,
    ownerId: userId,
    createdBy: userId,
    authorId: userId,
    human: { summary: safeTitle, bullets: [] },
    core: { definitions: [], claims: [], examples: [] },
    machine: {
      kind: "model",
      verifier: { format: "model/gltf-binary", sizeBytes: artifactRef.sizeBytes, hash: artifactRef.hash },
    },
    artifact: artifactRef,
    lineage: { parents, children: [] },
    authority: { score: 0.5 },
    meta: {
      createdBy: userId,
      ownerId: userId,
      lens: parent?.domain || "general",
      type: "model",
      kind: "model",
      tags: [parent?.domain || "general"],
      createdAt: now,
      parentDtuId: parent?.id || null,
      parentVersion,
      version,
      ...provenanceMeta,
    },
    createdAt: now,
  };
  deps.STATE.dtus.set(dtuId, dtu);
  for (const record of [parent, ...sources].filter(Boolean)) {
    record.lineage = record.lineage || { parents: [], children: [] };
    record.lineage.children = Array.isArray(record.lineage.children) ? record.lineage.children : [];
    if (!record.lineage.children.includes(dtuId)) record.lineage.children.push(dtuId);
  }
  try {
    deps.recordStorageDelta?.(deps.db, userId, artifactRef.sizeBytes || normalized.bytes.length, deps.STORAGE_REASONS?.UPLOAD, dtuId);
  } catch { /* accounting drift must not fail a stored version */ }
  try { deps.saveState?.(); } catch { /* best-effort persist */ }
  return {
    ok: true, dtuId, parentDtuId: parent?.id || null, parentVersion, version,
    licenseClass, url: streamUrlFor(dtu),
  };
}

// ── AI credit ledger ─────────────────────────────────────────────────────

export function ensureAiUsageTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS model_editor_ai_usage (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    op TEXT NOT NULL,
    credits INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'reserved',
    created_at INTEGER NOT NULL,
    settled_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_model_editor_ai_usage_user
    ON model_editor_ai_usage (user_id, created_at);`);
}

export function aiUsageInWindow(db, userId, windowDays) {
  ensureAiUsageTable(db);
  const since = Date.now() - windowDays * 24 * 60 * 60 * 1000;
  const row = db.prepare(
    `SELECT COALESCE(SUM(credits), 0) AS used FROM model_editor_ai_usage
     WHERE user_id = ? AND status IN ('reserved', 'committed') AND created_at >= ?`,
  ).get(userId, since);
  return Number(row?.used) || 0;
}

/**
 * Atomically reserve credits: cap check + Sparks debit + ledger row in
 * one transaction. The conditional debit (sparks >= cost) makes
 * overspend impossible even across processes. Refund on any failure.
 */
export function reserveAiCredits(db, { userId, op, creditCost, perUserCap, capWindowDays }) {
  if (!db || typeof db.prepare !== "function" || typeof db.transaction !== "function") {
    return { ok: false, status: 503, error: "ai_unavailable" };
  }
  let outcome;
  try {
    ensureAiUsageTable(db);
    const id = `meai_${crypto.randomUUID()}`;
    const tx = db.transaction(() => {
      const used = aiUsageInWindow(db, userId, capWindowDays);
      if (used + creditCost > perUserCap) {
        outcome = { ok: false, status: 429, error: "cap_reached", used, perUserCap, creditCost };
        return;
      }
      const debit = db.prepare(
        `UPDATE users SET sparks = sparks - ? WHERE id = ? AND sparks >= ?`,
      ).run(creditCost, userId, creditCost);
      if (debit.changes !== 1) {
        outcome = { ok: false, status: 402, error: "insufficient_credits", creditCost };
        return;
      }
      db.prepare(
        `INSERT INTO sparks_ledger (id, user_id, delta, reason, world_id) VALUES (?, ?, ?, ?, NULL)`,
      ).run(crypto.randomUUID(), userId, -creditCost, `model_editor_ai:${op}`);
      db.prepare(
        `INSERT INTO model_editor_ai_usage (id, user_id, op, credits, status, created_at)
         VALUES (?, ?, ?, ?, 'reserved', ?)`,
      ).run(id, userId, op, creditCost, Date.now());
      outcome = { ok: true, reservationId: id, used: used + creditCost };
    });
    tx();
  } catch {
    return { ok: false, status: 503, error: "ai_unavailable" };
  }
  return outcome;
}

export function settleAiCredits(db, reservationId, commit) {
  if (!db || !reservationId) return;
  ensureAiUsageTable(db);
  const tx = db.transaction(() => {
    const row = db.prepare(
      `SELECT * FROM model_editor_ai_usage WHERE id = ? AND status = 'reserved'`,
    ).get(reservationId);
    if (!row) return;
    if (commit) {
      db.prepare(`UPDATE model_editor_ai_usage SET status = 'committed', settled_at = ? WHERE id = ?`)
        .run(Date.now(), reservationId);
    } else {
      db.prepare(`UPDATE users SET sparks = sparks + ? WHERE id = ?`).run(row.credits, row.user_id);
      db.prepare(
        `INSERT INTO sparks_ledger (id, user_id, delta, reason, world_id) VALUES (?, ?, ?, ?, NULL)`,
      ).run(crypto.randomUUID(), row.user_id, row.credits, `model_editor_ai_refund:${row.op}`);
      db.prepare(`UPDATE model_editor_ai_usage SET status = 'refunded', settled_at = ? WHERE id = ?`)
        .run(Date.now(), reservationId);
    }
  });
  tx();
}

async function readBoundedResponse(upstream, limit = MAX_GLB_BYTES, signal = null) {
  const declared = Number(upstream.headers?.get?.("content-length"));
  if (Number.isFinite(declared) && declared > limit) return null;
  if (upstream.body && typeof upstream.body.getReader === "function") {
    const reader = upstream.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      if (signal?.aborted) {
        try { await reader.cancel(); } catch { /* already closed */ }
        const err = new Error("aborted"); err.name = "AbortError"; throw err;
      }
      // A trickling body must not outlive the deadline: race each read
      // against the abort signal, not just the initial fetch.
      const { done, value } = signal
        ? await Promise.race([
            reader.read(),
            new Promise((_, reject) => signal.addEventListener("abort", () => {
              reader.cancel().catch(() => {});
              const err = new Error("aborted"); err.name = "AbortError"; reject(err);
            }, { once: true })),
          ])
        : await reader.read();
      if (done) break;
      total += value.length;
      if (total > limit) {
        try { await reader.cancel(); } catch { /* already closed */ }
        return null;
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  }
  const buf = Buffer.from(signal
    ? await Promise.race([
        upstream.arrayBuffer(),
        new Promise((_, reject) => signal.addEventListener("abort", () => {
          const err = new Error("aborted"); err.name = "AbortError"; reject(err);
        }, { once: true })),
      ])
    : await upstream.arrayBuffer());
  return buf.length > limit ? null : buf;
}

// ── Routes ───────────────────────────────────────────────────────────────

export const MAX_SOURCE_IDS = 64;

/**
 * Parse a declared-source id list. More than MAX_SOURCE_IDS entries is a
 * hard 4xx, never a truncation: silently dropping the 65th source would
 * drop its licence class from the saved record (licence laundering).
 */
function parseIdList(value) {
  const entries = String(value || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (entries.length > MAX_SOURCE_IDS) return null;
  return [...new Set(entries)];
}

/** Resolve parent + declared sources; every record must be the caller's. */
function resolveSaveRecords(deps, userId, headers, { requireParent }) {
  const parentId = String(headers["x-parent-dtu-id"] || "");
  let parent = null;
  if (parentId) {
    parent = deps.STATE.dtus.get(parentId) || null;
    if (!parent || ownerOf(parent) !== userId) return { error: [404, "Parent model not found."] };
    if (!isModelRecord(parent)) return { error: [422, "parent_not_model"] };
  } else if (requireParent) {
    return { error: [404, "Parent model not found."] };
  }
  const mergedIds = parseIdList(headers["x-merged-source-ids"]);
  const textureIds = parseIdList(headers["x-texture-source-ids"]);
  if (mergedIds === null || textureIds === null) {
    return { error: [400, "too_many_sources"] };
  }
  const sources = [];
  const seen = new Set();
  // Kind checks: merged sources must be GLB models, texture sources must
  // be images. A record of the wrong kind cannot lend (or launder)
  // provenance through the wrong slot. Every declared occurrence is
  // checked, even duplicates across lists; only the push is deduped.
  for (const [ids, kindOk] of [[mergedIds, isModelRecord], [textureIds, isTextureRecord]]) {
    for (const id of ids) {
      const record = deps.STATE.dtus.get(id) || null;
      if (!record || ownerOf(record) !== userId) return { error: [404, "Declared source not found."] };
      if (!kindOk(record)) return { error: [422, "source_kind_mismatch"] };
      if (id !== parentId && !seen.has(id)) {
        seen.add(id);
        sources.push(record);
      }
    }
  }
  const localImport = String(headers["x-local-import"] || "") === "1" || !parent;
  return { parent, sources, localImport };
}

function quotaCheck(deps, userId, bytes) {
  try {
    deps.assertHasSpaceFor?.(deps.db, userId, bytes);
    return null;
  } catch (e) {
    if (e?.code === "quota_exceeded") {
      return { status: 413, body: e.payload || { ok: false, error: "Storage quota reached." } };
    }
    throw e;
  }
}

export function mountModelEditorRoutes(app, deps) {
  const fullDeps = { storeArtifact, normalizeGlb, ...deps };

  app.get("/api/model-editor/capabilities", (req, res) => {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Sign in to use the model editor.");
    const cfg = aiConfig(fullDeps.env);
    let usage = null;
    if (cfg.configured && fullDeps.db) {
      try {
        const balance = fullDeps.db.prepare(`SELECT sparks FROM users WHERE id = ?`).get(userId);
        usage = {
          used: aiUsageInWindow(fullDeps.db, userId, cfg.capWindowDays),
          sparksBalance: balance ? Number(balance.sparks) || 0 : null,
        };
      } catch { usage = null; }
    }
    return res.json(modelEditorCapabilities(fullDeps.env, usage));
  });

  app.get("/api/model-editor/owned", (req, res) => {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Sign in to list your models.");
    const kind = req.query?.kind === "texture" ? "texture" : "model";
    return res.json({ ok: true, kind, items: ownedItems(fullDeps.STATE, userId, kind) });
  });

  app.post("/api/model-editor/save-version", async (req, res) => {
    try {
      const userId = req.user?.id;
      if (!userId) return fail(res, 401, "Sign in to save a version.");
      const resolved = resolveSaveRecords(fullDeps, userId, req.headers, { requireParent: false });
      if (resolved.error) return fail(res, resolved.error[0], resolved.error[1]);
      const body = await readBody(req);
      if (!body) return fail(res, 413, "Model is too large.");
      const inspected = inspectGlb(body);
      if (!inspected.ok) return fail(res, inspected.status, inspected.error);
      const quota = quotaCheck(fullDeps, userId, body.length);
      if (quota) return res.status(quota.status).json(quota.body);
      const result = await saveModelVersion({
        deps: fullDeps,
        userId,
        parent: resolved.parent,
        sources: resolved.sources,
        localImport: resolved.localImport,
        title: String(req.headers["x-title"] || ""),
        glbBytes: body,
      });
      if (!result.ok) return fail(res, result.status || 422, result.error);
      return res.json(result);
    } catch {
      return fail(res, 500, "Save failed.");
    }
  });

  app.post("/api/model-editor/ai/:op", async (req, res) => {
    let reservationId = null;
    try {
      const userId = req.user?.id;
      if (!userId) return fail(res, 401, "Sign in to use this operation.");
      const op = String(req.params.op || "");
      if (op !== "retexture" && op !== "remesh") return fail(res, 404, "Unknown operation.");
      const cfg = aiConfig(fullDeps.env);
      if (!cfg.configured) return fail(res, 404, "not_configured");
      if (String(req.headers["x-confirm-credit-cost"] || "") !== String(cfg.creditCost)) {
        return fail(res, 409, "confirmation_required", { creditCost: cfg.creditCost });
      }
      const resolved = resolveSaveRecords(fullDeps, userId, req.headers, { requireParent: true });
      if (resolved.error) return fail(res, resolved.error[0], resolved.error[1]);
      const body = await readBody(req);
      if (!body) return fail(res, 413, "Model is too large.");
      const inspected = inspectGlb(body);
      if (!inspected.ok) return fail(res, inspected.status, inspected.error);
      const quota = quotaCheck(fullDeps, userId, body.length);
      if (quota) return res.status(quota.status).json(quota.body);

      // Reserve before any upstream spend; refunded on every failure path
      // below, committed only after the result is saved.
      const reservation = reserveAiCredits(fullDeps.db, {
        userId, op, creditCost: cfg.creditCost,
        perUserCap: cfg.perUserCap, capWindowDays: cfg.capWindowDays,
      });
      if (!reservation.ok) {
        return fail(res, reservation.status, reservation.error, {
          creditCost: cfg.creditCost, perUserCap: cfg.perUserCap, used: reservation.used ?? null,
        });
      }
      reservationId = reservation.reservationId;
      const refund = () => {
        try { settleAiCredits(fullDeps.db, reservationId, false); } catch { /* ledger row stays reserved for audit */ }
        reservationId = null;
      };

      const fetchFn = fullDeps.fetch || globalThis.fetch;
      const controller = new AbortController();
      // The deadline stays armed through the upstream body read AND the
      // save: clearing it when headers arrive let a trickling body (or a
      // hanging save) hold the credit reservation forever.
      const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
      const timedOut = () => controller.signal.aborted;
      try {
        let upstream;
        try {
          upstream = await fetchFn(cfg.endpoint, {
            method: "POST",
            headers: {
              "content-type": "model/gltf-binary",
              authorization: `Bearer ${cfg.key}`,
              "x-operation": op,
            },
            body,
            signal: controller.signal,
          });
        } catch (err) {
          refund();
          const wasTimeout = timedOut() || err?.name === "AbortError";
          return fail(res, wasTimeout ? 504 : 502, wasTimeout ? "upstream_timeout" : "upstream_failed");
        }
        if (!upstream.ok) { refund(); return fail(res, 502, "upstream_failed"); }
        let resultBytes;
        try {
          resultBytes = await readBoundedResponse(upstream, MAX_GLB_BYTES, controller.signal);
        } catch (err) {
          refund();
          const wasTimeout = timedOut() || err?.name === "AbortError";
          return fail(res, wasTimeout ? 504 : 502, wasTimeout ? "upstream_timeout" : "upstream_failed");
        }
        if (!resultBytes) { refund(); return fail(res, 502, "upstream_result_too_large"); }
        if (timedOut()) { refund(); return fail(res, 504, "upstream_timeout"); }
        const resultInspected = inspectGlb(resultBytes);
        if (!resultInspected.ok) { refund(); return fail(res, 502, "upstream_failed"); }
        const resultQuota = quotaCheck(fullDeps, userId, resultBytes.length);
        if (resultQuota) { refund(); return res.status(resultQuota.status).json(resultQuota.body); }

        let saved;
        try {
          // Race the save against the same deadline; on timeout the
          // reservation is refunded rather than held by a hanging save.
          saved = await Promise.race([
            saveModelVersion({
              deps: fullDeps,
              userId,
              parent: resolved.parent,
              sources: resolved.sources,
              localImport: String(req.headers["x-local-import"] || "") === "1",
              title: String(req.headers["x-title"] || ""),
              glbBytes: resultBytes,
            }),
            new Promise((_, reject) => controller.signal.addEventListener("abort", () => {
              const err = new Error("aborted"); err.name = "AbortError"; reject(err);
            }, { once: true })),
          ]);
        } catch (err) {
          refund();
          const wasTimeout = timedOut() || err?.name === "AbortError";
          return fail(res, wasTimeout ? 504 : 500, wasTimeout ? "upstream_timeout" : "Operation failed.");
        }
        if (!saved.ok) { refund(); return fail(res, saved.status || 422, saved.error); }
        if (timedOut()) { refund(); return fail(res, 504, "upstream_timeout"); }
        settleAiCredits(fullDeps.db, reservationId, true);
        reservationId = null;
        return res.json({
          ...saved, creditsUsed: cfg.creditCost,
          used: reservation.used, perUserCap: cfg.perUserCap,
        });
      } finally {
        clearTimeout(timer);
      }
    } catch {
      if (reservationId) {
        try { settleAiCredits(fullDeps.db, reservationId, false); } catch { /* audit row remains */ }
      }
      return fail(res, 500, "Operation failed.");
    }
  });
}
