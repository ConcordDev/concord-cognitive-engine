// server/lib/asset-gen/organic/generate-organic.js
//
// Concord's organic asset pipeline: one native-bible id in → a registered,
// in-budget, LOD'd GLB in the Unity project out.
//
//   bible entry ──prompts.js──▶ prompt + budget
//   remote-3d.js ──▶ raw GLB (primary provider, then fallbacks; a supplied
//                     concept image goes straight to image-to-3D)
//   glb-normalize.js ──▶ no required extensions, JPEG/PNG textures
//   game-lod.js ──▶ LOD0 at budget + LOD1/LOD2, one shared material
//   evo-asset registry ──▶ provider source + licence class tag, quality 5
//
// Honest by construction: every stage can fail with a named reason
// (quota_exhausted, provider_down, bad_token, no_python_env, …) and a failed
// stage never produces a placeholder asset. Nothing is written into the
// Unity project until the final LOD file exists. Raw provider outputs are
// kept under data/evo-assets/organic/<id>/ for provenance.
//
// What this does NOT do (still open, see docs/CONCORD_ORGANIC_ASSET_PIPELINE.md):
// no automatic fidelity check against the bible's silhouette notes (G3), no
// rigging (G6), no forward-axis/real-world-scale fix (Unity import side).

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import sharp from "sharp";
import { planFor } from "./prompts.js";
import { generateConcept, generate3dAsset } from "./providers.js";
import {
  validateImageB64, gen3dConfig, bindGenerationProvenance, sha256Hex,
} from "./remote-3d.js";
import { normalizeGlb } from "./glb-normalize.js";
import { buildGameLods } from "../../evo-asset/game-lod.js";
import { registerAsset } from "../../evo-asset/registry.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.resolve(__dirname, "../../..");
// CONCORD_ORGANIC_UNITY_DIR lets tests (and non-Mac hosts) redirect output away
// from the real Unity project.
export const UNITY_GENERATED = process.env.CONCORD_ORGANIC_UNITY_DIR
  || path.resolve(SERVER, "../apps/concordia-living-world/unity-client/Assets/Concordia/Models/Generated");
const RAW_ROOT = path.join(process.env.DATA_DIR || path.join(SERVER, "data"), "evo-assets", "organic");
export const MANIFEST = path.join(UNITY_GENERATED, "ORGANIC_MANIFEST.json");
const NO_AUTO_REFINE_QUALITY = 5;

// All file I/O here is async: generation runs in-process (evo-asset macros /
// jobs.js), and multi-MB GLB/PNG reads and copies must not block the event loop.
const fsp = fs.promises;

async function exists(p) {
  try { await fsp.access(p); return true; } catch { return false; }
}

async function readManifest() {
  try { return JSON.parse(await fsp.readFile(MANIFEST, "utf8")); }
  catch { return { schema: "concordia-organic-manifest/1", pipeline: "remote 3D providers → Concord normalize + game-lod", assets: {} }; }
}

async function writeManifest(m) {
  await fsp.mkdir(path.dirname(MANIFEST), { recursive: true });
  await fsp.writeFile(MANIFEST, JSON.stringify(m, null, 2) + "\n");
}

export async function alreadyGenerated(id) {
  const entry = (await readManifest()).assets[id];
  return !!(entry?.lodsFile && await exists(path.join(UNITY_GENERATED, "..", "..", "..", "..", entry.lodsFile)));
}

/**
 * @param {object} opts
 * @param {string} opts.id            native-bible id (e.g. "mon_sunder_basilisk")
 * @param {object} [opts.db]          better-sqlite3 handle; registration skipped when absent
 * @param {number} [opts.seed]
 * @param {"concept"} [opts.stopAfter] generate the concept only (≈5 GPU-s) so it can be
 *                                    checked against the bible before a mesh (≈120 GPU-s)
 * @param {string} [opts.conceptImage] an already-approved concept image; skips the concept stage
 * @param {string} [opts.rawGlb]       an already-generated provider GLB; skips the mesh stage
 * @param {string} [opts.meshProvider] provenance label when `rawGlb` is supplied
 * @param {(stage:string, info?:object)=>void} [opts.onStage]
 * @param {string} [opts.userId]      owner for the per-user daily cap
 * @param {object} [opts.plan]        a pre-built plan (from planForPrompt) that bypasses
 *                                    the native-bible lookup — the ad-hoc/ConKay path.
 *                                    `id` is still required (the caller assigns a
 *                                    synthetic one) since it names the output files.
 */
const CATEGORY_HINTS = {
  bosses: "boss", monsters: "monster", hybrids: "hybrid", fauna: "fauna",
  flora: "flora", architecture: "architecture", environment: "environment",
};

export async function generateOrganicAsset({
  id, db = null, seed = 0, stopAfter = null, conceptImage = null, rawGlb: suppliedGlb = null,
  meshProvider = null, onStage = () => {}, plan: suppliedPlan = null, userId = null, imageB64 = null,
  remoteDeps = {}, system = false,
} = {}) {
  const t0 = Date.now();
  const plan = suppliedPlan ?? planFor(id);
  if (!plan.ok) return plan;
  const rawDir = path.join(RAW_ROOT, id);
  await fsp.mkdir(rawDir, { recursive: true });
  const stages = {};
  const conceptPng = path.join(rawDir, `concept_${seed}.png`);

  if (imageB64 && !conceptImage) {
    const v = validateImageB64(imageB64, gen3dConfig(remoteDeps.env).maxImageBytes);
    if (!v.ok) return { ok: false, id, stage: "concept", reason: v.reason };
    try { await sharp(Buffer.from(v.imageB64, "base64")).png().toFile(conceptPng); }
    catch { return { ok: false, id, stage: "concept", reason: "bad_image" }; }
    conceptImage = conceptPng;
    stages.concept = { ok: true, provider: "supplied" };
  } else if (conceptImage) {
    if (!await exists(conceptImage)) return { ok: false, id, stage: "concept", reason: "concept_image_missing" };
    // A reviewed concept from an earlier --concept-only run already IS concept_<seed>.png.
    if (path.resolve(conceptImage) !== path.resolve(conceptPng)) await sharp(conceptImage).png().toFile(conceptPng);
    stages.concept = { ok: true, provider: "supplied", source: path.basename(conceptImage) };
  } else if (stopAfter === "concept") {
    onStage("concept", { prompt: plan.prompt });
    const conceptRaw = path.join(rawDir, `concept_${seed}.img`);
    const concept = await generateConcept({ prompt: plan.prompt, out: conceptRaw, seed });
    stages.concept = { ok: concept.ok, reason: concept.reason, provider: concept.provider, seconds: concept.seconds, format: concept.format };
    if (!concept.ok) return { ok: false, id, stage: "concept", reason: concept.reason, error: concept.error, stages };
    await sharp(conceptRaw).png().toFile(conceptPng);
  } else {
    // Text-to-3D needs no concept image up front; the remote flow makes
    // one only if an image-only fallback provider is reached.
    stages.concept = { ok: true, provider: null, deferred: true };
  }
  if (stopAfter === "concept") return { ok: true, id, stage: "concept", conceptPng, prompt: plan.prompt, stages };

  const rawGlb = path.join(rawDir, `raw_${seed}.glb`);
  let releaseDaily = null;
  let provenanceId = null;
  if (suppliedGlb) {
    if (!await exists(suppliedGlb)) return { ok: false, id, stage: "mesh", reason: "raw_glb_missing" };
    await fsp.copyFile(suppliedGlb, rawGlb);
    stages.mesh = { ok: true, provider: meshProvider || "supplied", source: path.basename(suppliedGlb) };
  } else {
    onStage("mesh");
    const mesh = await generate3dAsset({
      // Provider seams first; prompt/user/db/actorKind below always win,
      // so remoteDeps cannot spend another user's cap or swap the db.
      ...remoteDeps,
      prompt: conceptImage ? null : plan.prompt,
      imageB64: conceptImage ? (await fsp.readFile(conceptPng)).toString("base64") : null,
      categoryHint: CATEGORY_HINTS[plan.category] || "object",
      lod0MaxTris: plan.lod0MaxTris,
      // Only an explicit system caller (operator script) spends the
      // primary provider without an authenticated user; a queued job
      // with no user stays anonymous and falls through.
      seed, userId: userId || (system ? "system" : "anonymous"),
      actorKind: system ? "system" : (userId ? "user" : "anonymous"),
      db,
    });
    releaseDaily = mesh.releaseDaily || null;
    provenanceId = mesh.provenanceId || null;
    stages.mesh = {
      ok: mesh.ok, reason: mesh.reason, provider: mesh.provider,
      licenseClass: mesh.licenseClass, seconds: mesh.seconds,
      attempts: mesh.attempts?.map((a) => `${a.provider}:${a.reason}`),
    };
    if (!mesh.ok) return { ok: false, id, stage: "mesh", reason: mesh.reason, error: mesh.error, stages, conceptPng };
    await fsp.writeFile(rawGlb, mesh.glbBuffer);
    if (mesh.conceptB64 && !conceptImage) {
      await sharp(Buffer.from(mesh.conceptB64, "base64")).png().toFile(conceptPng).catch(() => {});
      stages.concept = { ok: true, provider: mesh.provider };
    }
    stages.generationPrompt = mesh.prompt || null;
  }

  onStage("normalize");
  const normalized = path.join(rawDir, `normalized_${seed}.glb`);
  let norm;
  try { norm = await normalizeGlb(rawGlb, normalized); }
  catch (err) { norm = { ok: false, reason: "normalize_failed", error: String(err?.message || err) }; }
  stages.normalize = norm.ok ? { ok: true, converted: norm.converted } : norm;
  if (!norm.ok) {
    try { releaseDaily?.(); } catch { /* settled */ }
    return { ok: false, id, stage: "normalize", reason: norm.reason, stages };
  }

  onStage("lods");
  const outDir = path.join(UNITY_GENERATED, plan.category);
  await fsp.mkdir(outDir, { recursive: true });
  const staged = path.join(rawDir, `${id}.glb`);
  let lods;
  try {
    await fsp.copyFile(normalized, staged);
    lods = await buildGameLods(staged, { lod0MaxTris: plan.lod0MaxTris, nodeName: id, outDir: rawDir });
  } catch (err) { lods = { ok: false, reason: "lods_failed", error: String(err?.message || err) }; }
  if (!lods.ok) {
    try { releaseDaily?.(); } catch { /* settled */ }
    return { ok: false, id, stage: "lods", reason: lods.reason, stages };
  }
  stages.lods = {
    ok: true, sourceTris: lods.source.tris, lod0Tris: lods.lod0.tris,
    bands: lods.bands.map((b) => ({ band: b.band, tris: b.tris, maxError: +b.maxError.toFixed(4) })),
  };

  // Only now touch the Unity project: final LOD file + concept reference.
  const lodsDest = path.join(outDir, `${id}_lods.glb`);
  const conceptDest = path.join(outDir, `${id}_concept.png`);
  let hasConcept;
  try {
    await fsp.copyFile(lods.path, lodsDest);
    hasConcept = await exists(conceptPng);
    if (hasConcept) await fsp.copyFile(conceptPng, conceptDest);
  } catch (err) {
    try { releaseDaily?.(); } catch { /* settled */ }
    return { ok: false, id, stage: "output", reason: "output_failed", error: String(err?.message || err), stages };
  }
  const rel = (p) => "Assets/" + path.relative(path.resolve(UNITY_GENERATED, "../../.."), p);

  const meshProviderName = stages.mesh.provider || meshProvider || "supplied";
  // No evidenced licence class (supplied GLB, fallback provider without
  // a record) is conservatively blocked_pending, and is always tagged
  // as such — a registry row must never read tradeable because its
  // licence tag is absent.
  const licenseClass = stages.mesh.licenseClass || "blocked_pending";
  let evoAssetId = null;
  if (db) {
    // Registry source is the provider name for remote generations,
    // never bare "trellis": fal/Hugging Face register as
    // fal/huggingface (admitted by migration 583), whose licence class
    // is blocked_pending in the gate as well. A supplied GLB of unknown
    // provenance keeps the admitted "trellis" source, which the gate
    // also classifies blocked_pending, tag or no tag.
    const providerSource = String(meshProviderName).toLowerCase();
    const source = ["meshy", "fal", "huggingface"].includes(providerSource)
      ? providerSource : "trellis";
    let reg;
    try {
      reg = registerAsset(db, {
        kind: "mesh",
        source,
        sourceId: `${source}:${id}:${seed}`,
        localPath: lodsDest,
        category: plan.category === "bosses" ? "boss" : plan.category.replace(/s$/, ""),
        tags: [
        meshProviderName, "ai-generated", "concord-organic-pipeline",
        `license:${licenseClass}`,
        ...(provenanceId ? [`gen3d-provenance:${provenanceId}`] : []),
        `sha256:${sha256Hex(await fsp.readFile(lodsDest))}`,
        ...(plan.batch === "adhoc" ? ["conkay-adhoc", ...plan.tags] : [`native-bible:${id}`]),
        `bible-batch:${plan.batch}`,
        ...plan.worldIds.map((w) => `world:${w}`), "no-auto-refine", "scale:normalized", "fidelity:unchecked",
        ],
        qualityLevel: NO_AUTO_REFINE_QUALITY,
      });
    } catch (err) {
      // A register throw is a failed generation: the daily reservation
      // goes back instead of burning the user's slot on no asset.
      try { releaseDaily?.(); } catch { /* settled */ }
      return { ok: false, id, stage: "register", reason: "register_failed", error: String(err?.message || err), stages };
    }
    evoAssetId = reg.id;
    if (provenanceId) {
      try {
        bindGenerationProvenance(db, provenanceId, {
          assetSha256: sha256Hex(await fsp.readFile(lodsDest)), assetRef: evoAssetId,
          userId: userId || (system ? "system" : null),
        });
      } catch { /* raw hash still verifies */ }
    }
  }

  let manifest;
  try {
    manifest = await readManifest();
  } catch (err) {
    try { releaseDaily?.(); } catch { /* settled */ }
    return { ok: false, id, stage: "manifest", reason: "manifest_failed", error: String(err?.message || err), stages };
  }
  manifest.assets[id] = {
    id, displayName: plan.displayName, batch: plan.batch, category: plan.category, worldIds: plan.worldIds,
    seed, prompt: plan.prompt, lod0MaxTris: plan.lod0MaxTris,
    lodsFile: rel(lodsDest), conceptFile: hasConcept ? rel(conceptDest) : null, evoAssetId,
    providers: { concept: stages.concept.provider, mesh: stages.mesh.provider },
    licenseClass, provenanceId,
    stages, fidelity: "unchecked", generatedAt: new Date().toISOString(),
    license: licenseClass === "owned"
      ? "generated for Concord; licence class owned (server provenance record)"
      : "licence class blocked_pending until reviewed; see provider provenance in stages",
  };
  try {
    await writeManifest(manifest);
  } catch (err) {
    try { releaseDaily?.(); } catch { /* settled */ }
    return { ok: false, id, stage: "manifest", reason: "manifest_failed", error: String(err?.message || err), stages };
  }

  return { ok: true, id, evoAssetId, lodsFile: lodsDest, conceptFile: hasConcept ? conceptDest : null, licenseClass, provenanceId, provider: meshProviderName, stages, seconds: Math.round((Date.now() - t0) / 1000) };
}
