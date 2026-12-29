// server/lib/chat/generate-3d.js
//
// generate_3d chat tool: a free-form 3D model from a text prompt or an
// uploaded image, through the remote provider flow in
// lib/asset-gen/organic/remote-3d.js (multimodal brain prepares/moderates,
// primary provider, then fallbacks). The returned GLB is normalized
// (glb-normalize.js), decimated and flattened into the same
// positions/indices "mesh" artifact conkay_design produces, so the chat
// renders it in the existing 3D viewer with no frontend change; the GLB
// bytes ride along so the saved artifact is the real textured model.
// Honest failures only: capped, rejected, not configured, provider down,
// timeout. Never a placeholder mesh.

import { NodeIO } from "@gltf-transform/core";
import { MeshoptSimplifier } from "meshoptimizer";
import { isGlb } from "../pollinations-image.js";
import { JSON_MESH_BUDGET_REPLY, MESH_BUDGET_REPLY } from "./route-3d-ask.js";
import { applyRequestedScale } from "./mesh-scale.js";
import { generate3dAsset } from "../asset-gen/organic/providers.js";
import { normalizeGlbBuffer } from "../asset-gen/organic/glb-normalize.js";
import { bindGenerationProvenance, sha256Hex } from "../asset-gen/organic/remote-3d.js";

export const THREE_D_TIMEOUT_REPLY = "3D generation timed out before the model finished. Try again in a moment.";

/**
 * Remote generation takes a minute or more. Start it only when at least
 * this much of the turn is left. Override: GEN3D_MIN_TURN_MS.
 */
export function gen3dMinTurnMs(env = process.env) {
  const n = Number(env?.GEN3D_MIN_TURN_MS);
  if (Number.isFinite(n) && n >= 5_000 && n <= 300_000) return Math.floor(n);
  return 70_000;
}
// Back-compat names for the chat budget call sites.
export const trellisMeshMinMs = gen3dMinTurnMs;
export function conceptMeshHeadroomMs(env = process.env) {
  const n = Number(env?.GEN3D_PREPARE_HEADROOM_MS);
  if (Number.isFinite(n) && n >= 0 && n <= 60_000) return Math.floor(n);
  return 20_000;
}
const MAX_TRIS = 5_000;

/** Every triangle in the GLB, world transforms applied, as flat arrays. */
export async function glbToTriangles(glbBuffer) {
  const io = new NodeIO();
  const doc = await io.readBinary(new Uint8Array(glbBuffer));
  const positions = [];
  const indices = [];
  const scene = doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0];
  const visit = (node) => {
    const mesh = node.getMesh();
    if (mesh) {
      const M = node.getWorldMatrix();
      for (const prim of mesh.listPrimitives()) {
        if (prim.getMode() !== 4) continue; // TRIANGLES only
        const pos = prim.getAttribute("POSITION");
        if (!pos) continue;
        const base = positions.length / 3;
        const v = [0, 0, 0];
        for (let i = 0; i < pos.getCount(); i++) {
          pos.getElement(i, v);
          positions.push(
            M[0] * v[0] + M[4] * v[1] + M[8] * v[2] + M[12],
            M[1] * v[0] + M[5] * v[1] + M[9] * v[2] + M[13],
            M[2] * v[0] + M[6] * v[1] + M[10] * v[2] + M[14],
          );
        }
        const idx = prim.getIndices();
        if (idx) for (let i = 0; i < idx.getCount(); i++) indices.push(base + idx.getScalar(i));
        else for (let i = 0; i < pos.getCount(); i++) indices.push(base + i);
      }
    }
    for (const child of node.listChildren()) visit(child);
  };
  if (scene) for (const n of scene.listChildren()) visit(n);
  return { positions, indices };
}

/** Decimate to ≤ maxTris and drop unused vertices; unit-agnostic. */
export async function decimateMesh({ positions, indices }, maxTris = MAX_TRIS) {
  let idx = Uint32Array.from(indices);
  const pos = Float32Array.from(positions);
  if (idx.length / 3 > maxTris) {
    await MeshoptSimplifier.ready;
    const target = Math.floor(maxTris) * 3;
    const [out] = MeshoptSimplifier.simplify(idx, pos, 3, target, 0.05, ["LockBorder"]);
    idx = out.length >= 3 ? out : idx;
    if (idx.length / 3 > maxTris) {
      const [sloppy] = MeshoptSimplifier.simplifySloppy(idx, pos, 3, null, target, 0.2);
      if (sloppy.length >= 3) idx = sloppy;
    }
  }
  const remap = new Map();
  const outPos = [];
  const outIdx = [];
  for (const i of idx) {
    let j = remap.get(i);
    if (j === undefined) {
      j = outPos.length / 3;
      remap.set(i, j);
      outPos.push(Math.round(pos[i * 3] * 1e4) / 1e4, Math.round(pos[i * 3 + 1] * 1e4) / 1e4, Math.round(pos[i * 3 + 2] * 1e4) / 1e4);
    }
    outIdx.push(j);
  }
  return { positions: outPos, indices: outIdx, vertexCount: outPos.length / 3, triangleCount: outIdx.length / 3 };
}

/**
 * @returns {Promise<{ok:true, mesh, glbB64, conceptB64, seconds, provider,
 *   licenseClass, category} | {ok:false, error, reason, stage}>}
 */
export async function generate3dFromPrompt(prompt, {
  fetchImpl, seed = 0, maxTris = MAX_TRIS, deadlineMs = 0, transport = "",
  scaleText = null, imageB64 = null, imageUrl = null, userId = null, db = null,
  env = process.env, brainChat, callVision, hfGenerate, conceptImage, sleep,
} = {}) {
  const clean = String(prompt || "").trim().slice(0, 800);
  if (!clean && !imageB64 && !imageUrl) {
    return { ok: false, stage: "input", reason: "empty_prompt", error: "generate_3d requires a prompt or an image" };
  }
  const remain = () => (Number(deadlineMs) > 0 ? Number(deadlineMs) - Date.now() : Infinity);
  if (remain() < 800) {
    return { ok: false, stage: "budget", reason: "timeout", error: THREE_D_TIMEOUT_REPLY };
  }
  // A JSON chat turn is one short body; remote generation does not fit in
  // what is left of it. Say so instead of starting a generation the turn
  // cannot wait for. Stream turns get the same check against their own
  // deadline once it is clearly too short.
  if (Number(deadlineMs) > 0 && remain() < gen3dMinTurnMs(env) + conceptMeshHeadroomMs(env)) {
    return {
      ok: false, stage: "budget", reason: "mesh_budget", skippedMesh: true,
      error: transport === "json" ? JSON_MESH_BUDGET_REPLY : MESH_BUDGET_REPLY,
    };
  }
  const t0 = Date.now();
  const r = await generate3dAsset({
    prompt: clean || null, imageB64, imageUrl, seed, userId, db,
    deadlineMs: Number(deadlineMs) > 0 ? Number(deadlineMs) : 0,
    env,
    ...(fetchImpl ? { fetchImpl } : {}),
    ...(brainChat ? { brainChat } : {}),
    ...(callVision ? { callVision } : {}),
    ...(hfGenerate ? { hfGenerate } : {}),
    ...(conceptImage ? { conceptImage } : {}),
    ...(sleep ? { sleep } : {}),
  });
  if (!r.ok) {
    return {
      ok: false, stage: r.stage || "provider", reason: r.reason,
      error: r.error, attempts: r.attempts,
    };
  }
  // From here the model must become usable; any convert failure gives
  // the daily reservation back and surfaces a named failure — the raw
  // provider GLB is never silently shipped past a failed normalize.
  const convertFail = (reason, error) => {
    try { r.releaseDaily?.(); } catch { /* reservation already settled */ }
    return { ok: false, stage: "convert", reason, error, attempts: r.attempts };
  };
  if (!isGlb(r.glbBuffer)) {
    return convertFail("not_mesh", "3D generation did not return a mesh.");
  }
  let norm;
  try { norm = await normalizeGlbBuffer(r.glbBuffer); }
  catch (err) { norm = { ok: false, reason: String(err?.message || err) }; }
  if (!norm.ok) {
    return convertFail("normalize_failed",
      `the generated 3D file could not be prepared (${String(norm.reason || "normalize_failed").slice(0, 160)})`);
  }
  const glbBuf = norm.buffer;
  let tri;
  try {
    tri = await decimateMesh(await glbToTriangles(glbBuf), maxTris);
  } catch (err) {
    return convertFail("glb_parse_failed", `the generated 3D file could not be read (${String(err?.message || err).slice(0, 160)})`);
  }
  if (tri.triangleCount < 4) return convertFail("empty_mesh", "the generated 3D mesh was empty");
  const glbSha256 = sha256Hex(glbBuf);
  if (db && r.provenanceId) {
    try { bindGenerationProvenance(db, r.provenanceId, { assetSha256: glbSha256, userId: userId || "anonymous" }); } catch { /* raw hash still verifies */ }
  }
  const sized = applyRequestedScale(tri, scaleText == null ? clean : scaleText);
  return {
    ok: true,
    mesh: sized.mesh,
    units: sized.units,
    geometryUnits: sized.geometryUnits,
    bbox_mm: sized.bbox_mm,
    scale: sized.scale,
    scaleNote: sized.scaleNote,
    glbB64: glbBuf.toString("base64"),
    conceptB64: r.conceptB64 || null,
    provider: r.provider,
    licenseClass: r.licenseClass,
    provenanceId: r.provenanceId || null,
    glbSha256,
    category: r.category,
    prompt: r.prompt || clean,
    attempts: r.attempts,
    seconds: Math.round((Date.now() - t0) / 1000),
  };
}
