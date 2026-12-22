// server/lib/conkay/inhabit/manifest.js
//
// Spawn manifest: the one document that carries a ConKay design into
// Concordia (NEXT-GEN-AUDIT item 5). It binds, for one design revision:
// artifact id, revision, true-scale envelope, mass, the engineering
// verdict VERBATIM, a GLB reference, the human-scale walk-inside check,
// and the world_buildings-shaped row + blueprint-DTU body the existing
// spawn path (domains/gamedesign.js building-publish: blueprint DTU mint
// + world_buildings INSERT + world:building-spawned emit) consumes.
//
// Refusals, all labelled, nothing invented:
//  - unverified design (no verdict / NOT_COMPUTED / ERROR / stale):
//    refused, error "design_unverified". It does not spawn wearing a
//    verdict it does not have.
//  - missing/non-positive envelope: refused. Dimensions are never filled in.
//  - a FAIL verdict is verified-and-failed, not unverified: it may spawn,
//    labelled FAIL, as a "damaged" world building — the failure travels
//    with the artifact instead of being hidden or blocking inspection.
//
// The manifest hash is sha256 over the canonical manifest body (hash and
// issuedAt excluded), so the same design revision always hashes the same
// and any tampering with verdict/envelope/mass breaks verification.

import { canonicalStringify, sha256Hex } from "../nextgen/store.js";
import { normalizeEnvelopeM, walkInsideCheck, gameMaterialFor } from "./scale.js";

export const MANIFEST_KIND = "conkay.inhabit.spawn-manifest";
export const MANIFEST_VERSION = 1;

const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
const cleanId = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Verdict status string from a verdict object/string, upper-cased. */
export function verdictStatus(verdict) {
  if (typeof verdict === "string") return verdict.trim().toUpperCase() || null;
  const s = verdict?.status ?? verdict?.verdict;
  return typeof s === "string" && s.trim() ? s.trim().toUpperCase() : null;
}

const VERIFIED = new Set(["PASS", "WARN", "FAIL"]);

/**
 * Classify a verdict for inhabit: "verified-pass" | "verified-fail" |
 * "unverified". A verdict flagged stale (superseded by an edit that has
 * not re-solved) is unverified however good it once was.
 */
export function classifyVerdict(verdict) {
  if (!verdict || verdict.stale || verdict.withdrawn) return "unverified";
  const status = verdictStatus(verdict);
  if (!status || !VERIFIED.has(status)) return "unverified";
  return status === "FAIL" ? "verified-fail" : "verified-pass";
}

export function verdictLabel(verdict) {
  const cls = classifyVerdict(verdict);
  const status = verdictStatus(verdict);
  if (cls === "unverified") {
    return `UNVERIFIED${status ? ` (${status})` : " (no verdict)"} — no current engineering verdict; not spawned as a verified design`;
  }
  if (cls === "verified-fail") return "ENGINEERING VERDICT: FAIL — verified and failed; spawns labelled, as a damaged structure";
  return `ENGINEERING VERDICT: ${status}`;
}

/** sha256 over the canonical manifest body (manifestHash/issuedAt excluded). */
export function manifestHashOf(manifest) {
  const { manifestHash, issuedAt, ...body } = manifest || {};
  // The blueprint meta mirrors the hash for world consumers; exclude
  // that mirror or the hash could never verify against itself.
  const copy = JSON.parse(JSON.stringify(body));
  if (copy.worldBuilding?.blueprint?.meta) delete copy.worldBuilding.blueprint.meta.manifestHash;
  return sha256Hex(canonicalStringify(copy));
}

export function verifyManifestHash(manifest) {
  if (!manifest || typeof manifest.manifestHash !== "string") return false;
  return manifestHashOf(manifest) === manifest.manifestHash;
}

/**
 * Build the spawn manifest for one design revision.
 *
 * buildSpawnManifest({
 *   designId, revision, name?,
 *   envelopeM: { widthM, depthM, heightM },   // true size, metres
 *   envelopeSource?,                           // how the envelope was got
 *   massKg?, massSource?,
 *   verdict,                                   // engineering verdict, verbatim
 *   glb?: { ref, sha256?, bytes?, units?, skipped? } | null,
 *   material?, gameMaterial?, floors?, openings?,
 *   displayScale?, worldId?, position?: {x,y,z}, rotationY?,
 *   issuedAt?,
 * })
 * -> { ok: true, manifest } | { ok: false, error, label, message }
 */
export function buildSpawnManifest(design = {}) {
  const designId = cleanId(design.designId ?? design.id);
  if (!designId) return { ok: false, error: "design_id_required", label: "REFUSED: no design id", message: "designId is required — the artifact id is the design id, stable across edits" };
  const revision = design.revision ?? design.rev;
  if (!Number.isInteger(revision) || revision < 0) {
    return { ok: false, error: "invalid_revision", label: "REFUSED: no revision", message: "revision must be an integer >= 0 (0 = base IR, edits are 1..N)" };
  }
  const verdict = design.verdict ?? design.engineeringVerdict ?? null;
  const cls = classifyVerdict(verdict);
  if (cls === "unverified") {
    return {
      ok: false, error: "design_unverified",
      label: verdictLabel(verdict),
      message: "refused: this design revision has no current engineering verdict (missing, NOT_COMPUTED, ERROR, or withdrawn pending re-solve). Solve it first; an unverified design does not spawn wearing a verdict.",
      designId, revision,
    };
  }
  const envelopeM = normalizeEnvelopeM(design.envelopeM ?? design.envelope);
  if (!envelopeM) {
    return { ok: false, error: "invalid_envelope", label: "REFUSED: no true-scale envelope", message: "envelopeM {widthM, depthM, heightM} in metres, all > 0, is required — dimensions are never invented", designId, revision };
  }
  const scale = walkInsideCheck({
    envelopeM, openings: design.openings ?? null, displayScale: design.displayScale ?? 1,
  });
  if (!scale.ok) return { ...scale, label: `REFUSED: ${scale.message}`, designId, revision };

  // A negative or boolean "mass" is not a mass: labelled not-computed,
  // never carried as -5 kg or Number(true) = 1 kg.
  const massKg = typeof design.massKg === "number" && Number.isFinite(design.massKg) && design.massKg >= 0
    ? design.massKg : null;
  const gm = gameMaterialFor({ gameMaterial: design.gameMaterial, material: design.material });
  const floors = Number.isInteger(design.floors) && design.floors > 0 ? design.floors : null;
  const name = typeof design.name === "string" && design.name.trim() ? design.name.trim().slice(0, 160) : designId;
  const display = scale.displayEnvelopeM;
  const position = design.position && [design.position.x, design.position.y, design.position.z].every((n) => Number.isFinite(Number(n)))
    ? { x: Number(design.position.x), y: Number(design.position.y), z: Number(design.position.z) } : null;

  const glb = design.glb && typeof design.glb === "object" && cleanId(design.glb.ref)
    ? {
      ref: design.glb.ref,
      sha256: cleanId(design.glb.sha256),
      url: cleanId(design.glb.url),
      bytes: Number.isInteger(design.glb.bytes) ? design.glb.bytes : null,
      units: design.glb.units || "mm",
      metersPerUnit: design.glb.units === "m" ? 1 : 0.001,
      source: design.glb.source || "designIrToGlb (lib/conkay/cad-glb.js), 1 GLB unit = 1 mm",
      ...(Array.isArray(design.glb.skipped) && design.glb.skipped.length ? { skippedParts: clone(design.glb.skipped) } : {}),
    }
    : null;

  const labels = [
    verdictLabel(verdict),
    scale.label,
    ...(scale.trueScale ? ["TRUE SCALE: 1 world unit = 1 m"] : [scale.displayLabel]),
    glb ? `GLB: ${glb.ref}` : "NO GLB for this revision — renderer falls back to the envelope; no stale mesh is carried",
    massKg == null ? "MASS NOT COMPUTED for this revision" : `mass ${massKg} kg (${design.massSource || "stated"})`,
  ];

  const manifest = {
    kind: MANIFEST_KIND,
    version: MANIFEST_VERSION,
    artifactId: designId, // stable across conversational edits
    designId,
    revision,
    name,
    envelopeM: scale.envelopeM,
    envelopeSource: design.envelopeSource || "stated",
    massKg,
    massSource: massKg == null ? null : (design.massSource || "stated"),
    // Verbatim: deep-cloned, never summarised, never merged with game-load.
    engineeringVerdict: clone(verdict),
    engineeringVerdictStatus: verdictStatus(verdict),
    verdictClass: cls,
    verdictLabel: verdictLabel(verdict),
    glb,
    scale,
    gameMaterial: gm.gameMaterial,
    gameMaterialSource: gm.source,
    floors,
    floorsSource: floors == null ? "not stated (stress runs label their floors assumption)" : "stated",
    labels,
    // Row shape for the existing spawn path (world_buildings, migration
    // 063 + gamedesign building-publish columns). building_type is free
    // text there; archetype stays null because a ConKay design is not one
    // of the five procedural archetypes and must not render as one.
    worldBuilding: {
      world_id: cleanId(design.worldId),
      building_type: "conkay-design",
      archetype: null,
      feature: null,
      name,
      x: position?.x ?? null, y: position?.y ?? null, z: position?.z ?? null,
      rotation_y: Number.isFinite(Number(design.rotationY)) ? Number(design.rotationY) : 0,
      width: display.widthM, height: display.heightM, depth: display.depthM,
      material: gm.gameMaterial,
      floors,
      state: cls === "verified-fail" ? "damaged" : "standing",
      health_pct: 1,
      blueprint: {
        meta: {
          type: "blueprint", kind: "conkay-design",
          designId, revision, artifactId: designId,
          dimensions: { x: display.widthM, z: display.depthM, height: display.heightM },
          trueScale: scale.trueScale, displayScale: scale.displayScale,
          engineeringVerdictStatus: verdictStatus(verdict),
          glbRef: glb?.ref ?? null,
          glbUrl: glb?.url ?? null,
          glbMetersPerUnit: glb?.metersPerUnit ?? null,
          manifestHash: null, // filled below once the manifest hashes
        },
      },
    },
    issuedAt: design.issuedAt ?? null,
  };
  manifest.manifestHash = manifestHashOf(manifest);
  // Blueprint meta mirrors the hash for world consumers; it is outside
  // the hashed body copy they read, so stamp it after hashing.
  manifest.worldBuilding.blueprint.meta.manifestHash = manifest.manifestHash;
  return { ok: true, manifest };
}
