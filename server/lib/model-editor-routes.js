// server/lib/model-editor-routes.js
//
// In-browser 3D model editor, server side. Editing itself is client-side;
// this module only persists results and reports optional capabilities.
//
//   GET  /api/model-editor/capabilities  — optional AI operation flags.
//        Flags are true only when an endpoint and a key are configured in
//        the environment. The key itself is never returned.
//   GET  /api/model-editor/owned?kind=model|texture
//        The caller's own uploaded models / images, for merge and texture
//        pickers. Only records owned by the caller are listed.
//   POST /api/model-editor/save-version  — raw GLB body, headers
//        x-parent-dtu-id, x-parent-version, x-title. Stores a NEW record
//        linked to its parent; the parent record is never modified. The
//        new record carries the parent's licence class verbatim, so an
//        edit can never upgrade a restricted asset.
//   POST /api/model-editor/ai/:op        — optional remote operation
//        (retexture | remesh). Refused unless configured, unless the
//        caller confirms the stated credit cost, and once the caller's
//        configured cap for the window is reached.
//
// Saved GLBs pass through the existing glb-normalize path before storage.

import fs from "fs";
import os from "os";
import path from "path";
import { storeArtifact } from "./artifact-store.js";
import { classifyProvenance } from "./asset-license-gate.js";
import { normalizeGlb } from "./asset-gen/organic/glb-normalize.js";

const GLB_MAGIC = 0x46546c67; // "glTF"
const MAX_GLB_BYTES = 64 * 1024 * 1024;

function fail(res, status, error, extra = {}) {
  return res.status(status).json({ ok: false, error, ...extra });
}

export function aiConfig(env = process.env) {
  const endpoint = String(env?.MODEL_EDITOR_AI_ENDPOINT || "").trim();
  const key = String(env?.MODEL_EDITOR_AI_KEY || "").trim();
  const creditCost = Number(env?.MODEL_EDITOR_AI_CREDIT_COST);
  const perUserCap = Number(env?.MODEL_EDITOR_AI_PER_USER_CAP);
  return {
    configured: Boolean(endpoint && key),
    endpoint,
    key,
    creditCost: Number.isFinite(creditCost) && creditCost > 0 ? creditCost : 1,
    perUserCap: Number.isFinite(perUserCap) && perUserCap > 0 ? perUserCap : 0,
  };
}

/** Capability flags for the client. Never includes the key or endpoint. */
export function modelEditorCapabilities(env = process.env) {
  const cfg = aiConfig(env);
  return {
    ok: true,
    aiRetexture: cfg.configured,
    aiRemesh: cfg.configured,
    creditCost: cfg.configured ? cfg.creditCost : null,
    perUserCap: cfg.configured ? cfg.perUserCap : null,
  };
}

export function ownerOf(dtu) {
  return dtu?.ownerId || dtu?.createdBy || dtu?.authorId || dtu?.meta?.ownerId || dtu?.meta?.createdBy || null;
}

/**
 * Licence class an edited version inherits: exactly the parent's class.
 * Editing never upgrades a restricted asset to a freer class.
 */
export function inheritedLicenseClass(parent) {
  return classifyProvenance(parent).licenseClass;
}

async function readBody(req, limit = MAX_GLB_BYTES) {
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

export function isGlb(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 20 && buf.readUInt32LE(0) === GLB_MAGIC;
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

/**
 * Persist an edited GLB as a new version of `parent`. Pure with respect to
 * the parent: it is read, never written. Dependencies are injected so the
 * behaviour is testable without a running server.
 */
export async function saveModelVersion({ deps, userId, parent, parentVersion, title, glbBytes }) {
  const normalized = await normalizeGlbBytes(glbBytes, deps.normalizeGlb);
  if (!normalized.ok) return { ok: false, status: 422, error: normalized.reason };

  const version = (Number.isFinite(parentVersion) ? parentVersion : Number(parent?.meta?.version) || 1) + 1;
  const licenseClass = inheritedLicenseClass(parent);
  const dtuId = deps.uid("artifact");
  const safeTitle = String(title || parent?.title || "Edited model").slice(0, 200);
  const artifactRef = await deps.storeArtifact(dtuId, normalized.bytes, "model/gltf-binary", `${safeTitle}.glb`);
  const now = new Date().toISOString();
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
    lineage: { parents: [parent.id], children: [] },
    authority: { score: 0.5 },
    meta: {
      createdBy: userId,
      ownerId: userId,
      lens: parent?.domain || "general",
      type: "model",
      kind: "model",
      tags: [parent?.domain || "general"],
      createdAt: now,
      parentDtuId: parent.id,
      parentVersion: version - 1,
      version,
      // Carried verbatim from the parent; an edit never upgrades it.
      ...(licenseClass !== "unknown" ? { license_class: licenseClass } : {}),
      ...(parent?.meta?.source ? { source: parent.meta.source } : {}),
      ...(parent?.meta?.generator ? { generator: parent.meta.generator } : {}),
    },
    createdAt: now,
  };
  deps.STATE.dtus.set(dtuId, dtu);
  try {
    deps.recordStorageDelta?.(deps.db, userId, artifactRef.sizeBytes || normalized.bytes.length, deps.STORAGE_REASONS?.UPLOAD, dtuId);
  } catch { /* accounting drift must not fail a stored version */ }
  try { deps.saveState?.(); } catch { /* best-effort persist */ }
  return { ok: true, dtuId, parentDtuId: parent.id, parentVersion: version - 1, version, licenseClass };
}

function ownedItems(STATE, userId, kind) {
  const out = [];
  for (const dtu of STATE.dtus.values()) {
    if (ownerOf(dtu) !== userId) continue;
    const format = dtu?.machine?.verifier?.format || dtu?.artifact?.type || "";
    const isModel = format === "model/gltf-binary" || dtu?.meta?.type === "model" || dtu?.machine?.kind === "model";
    const isImage = String(format).startsWith("image/");
    if (kind === "model" ? !isModel : !isImage) continue;
    out.push({
      dtuId: dtu.id,
      title: dtu.title || "Untitled",
      version: Number(dtu?.meta?.version) || 1,
      parentDtuId: dtu?.meta?.parentDtuId || null,
      url: `/api/media/${dtu.id}/stream`,
      createdAt: dtu.createdAt || dtu?.meta?.createdAt || null,
    });
  }
  out.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  return out.slice(0, 200);
}

export function mountModelEditorRoutes(app, deps) {
  const fullDeps = { storeArtifact, normalizeGlb, ...deps };
  const usage = new Map(); // userId -> credits used this process window

  app.get("/api/model-editor/capabilities", (req, res) => {
    res.json(modelEditorCapabilities(fullDeps.env));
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
      const parentId = String(req.headers["x-parent-dtu-id"] || "");
      const parent = parentId ? fullDeps.STATE.dtus.get(parentId) : null;
      if (!parent || ownerOf(parent) !== userId) return fail(res, 404, "Parent model not found.");
      const body = await readBody(req);
      if (!body) return fail(res, 413, "Model is too large.");
      if (!isGlb(body)) return fail(res, 400, "Expected a binary glTF (GLB) body.");
      try {
        fullDeps.assertHasSpaceFor?.(fullDeps.db, userId, body.length);
      } catch (e) {
        if (e?.code === "quota_exceeded") return res.status(413).json(e.payload || { ok: false, error: "Storage quota reached." });
        throw e;
      }
      const parentVersion = Number(req.headers["x-parent-version"]);
      const result = await saveModelVersion({
        deps: fullDeps,
        userId,
        parent,
        parentVersion: Number.isFinite(parentVersion) ? parentVersion : undefined,
        title: String(req.headers["x-title"] || ""),
        glbBytes: body,
      });
      if (!result.ok) return fail(res, result.status || 422, result.error);
      return res.json(result);
    } catch (err) {
      return fail(res, 500, String(err?.message || err || "Save failed"));
    }
  });

  app.post("/api/model-editor/ai/:op", async (req, res) => {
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
      const used = usage.get(userId) || 0;
      if (cfg.perUserCap > 0 && used + cfg.creditCost > cfg.perUserCap) {
        return fail(res, 429, "cap_reached", { creditCost: cfg.creditCost, perUserCap: cfg.perUserCap, used });
      }
      const parentId = String(req.headers["x-parent-dtu-id"] || "");
      const parent = parentId ? fullDeps.STATE.dtus.get(parentId) : null;
      if (!parent || ownerOf(parent) !== userId) return fail(res, 404, "Parent model not found.");
      const body = await readBody(req);
      if (!body) return fail(res, 413, "Model is too large.");
      if (!isGlb(body)) return fail(res, 400, "Expected a binary glTF (GLB) body.");

      const fetchFn = fullDeps.fetch || globalThis.fetch;
      const upstream = await fetchFn(cfg.endpoint, {
        method: "POST",
        headers: {
          "content-type": "model/gltf-binary",
          authorization: `Bearer ${cfg.key}`,
          "x-operation": op,
        },
        body,
      });
      if (!upstream.ok) return fail(res, 502, "upstream_failed");
      const resultBytes = Buffer.from(await upstream.arrayBuffer());
      if (!isGlb(resultBytes)) return fail(res, 502, "upstream_failed");
      usage.set(userId, used + cfg.creditCost);
      const saved = await saveModelVersion({
        deps: fullDeps,
        userId,
        parent,
        title: String(req.headers["x-title"] || ""),
        glbBytes: resultBytes,
      });
      if (!saved.ok) return fail(res, saved.status || 422, saved.error);
      return res.json({ ...saved, creditsUsed: cfg.creditCost, used: used + cfg.creditCost, perUserCap: cfg.perUserCap });
    } catch (err) {
      return fail(res, 500, String(err?.message || err || "Operation failed"));
    }
  });
}
