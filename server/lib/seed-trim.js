/**
 * Seed-pack trim — boot-time hiding of seed DTUs that are no longer in
 * the shipped seed packs.
 *
 * The packs under data/seed/ encode the curated keep set. A DTU that
 * arrived from an earlier, larger seed set may still live in the
 * persisted state; on boot it is hidden in place (meta.hidden, private
 * scope/visibility) rather than deleted, so citations and lineage rows
 * that reference it keep resolving internally while search, lens,
 * feed and MCP surfaces stop listing it (they share the
 * privateDtuHiddenFrom gate).
 *
 * Reversible: the prior scope/visibility are stashed on the row, and
 * if a later pack set contains the id again the row is restored.
 * User-created DTUs are never touched: only rows carrying seed
 * provenance (meta.seedSource, or a seed-shaped id with a seed
 * source) are eligible.
 */

import fs from "fs";
import path from "path";
import crypto from "crypto";

const SEED_SOURCES = new Set([
  "seed",
  "user",
  "concord_brain_index",
  "user_uploaded_text",
  "user_preregistered_prediction",
]);

const SEED_ID_RE = /^dtu_(?:\d{3}_|root_|prediction_)/;

export function isSeedOriginDtu(d) {
  if (!d || typeof d !== "object" || typeof d.id !== "string") return false;
  if (!SEED_ID_RE.test(d.id)) return false;
  if (d.seedOrigin === true) return true;
  if (d.meta && typeof d.meta === "object" && d.meta.seedSource) return true;
  if (!SEED_SOURCES.has(d.source)) return false;
  // A plain user source needs the seed tier as corroboration; the
  // other seed sources only ever arrive via seed ingestion.
  return d.source !== "user" || d.tier === "core";
}

/**
 * Ids shipped in the seed packs under seedDir. Fail-closed: any
 * missing, corrupt, hash-mismatched or count-mismatched pack returns
 * an empty set, so a partial keep set can never hide kept rows.
 */
export function readSeedPackIds(seedDir) {
  const ids = new Set();
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(seedDir, "manifest.json"), "utf-8"));
    if (manifest.format !== "seed-packs" || !Array.isArray(manifest.packs) || !manifest.packs.length) {
      return new Set();
    }
    for (const pack of manifest.packs) {
      // Integrity fields are required: a manifest stripped of them
      // cannot prove the keep set is complete, so fail closed.
      if (typeof pack.sha256 !== "string" || typeof pack.count !== "number") return new Set();
      const content = fs.readFileSync(path.join(seedDir, pack.file), "utf-8");
      if (crypto.createHash("sha256").update(content).digest("hex") !== pack.sha256) {
        return new Set();
      }
      const entries = JSON.parse(content);
      if (!Array.isArray(entries)) return new Set();
      if (entries.length !== pack.count) return new Set();
      for (const entry of entries) {
        if (!entry || typeof entry.id !== "string") return new Set();
        ids.add(entry.id);
      }
    }
    if (typeof manifest.totalDtus !== "number" || ids.size !== manifest.totalDtus) return new Set();
  } catch {
    return new Set();
  }
  return ids;
}

/**
 * Hide seed-origin DTUs absent from keepIds; restore previously hidden
 * rows whose id is back in keepIds. Mutates rows in place.
 * Returns { hidden, restored, changedIds }; callers with a
 * write-through store must re-set changedIds so the hide persists.
 * An empty keep set is a no-op: a missing/broken pack directory must
 * never hide the whole corpus.
 */
export function applySeedTrim(dtus, keepIds) {
  const result = { hidden: 0, restored: 0, changedIds: [] };
  if (!dtus || !keepIds || keepIds.size === 0) return result;
  const rows = typeof dtus.values === "function" ? dtus.values() : dtus;
  for (const d of rows || []) {
    if (!d || typeof d.id !== "string") continue;
    const meta = d.meta && typeof d.meta === "object" ? d.meta : null;
    if (keepIds.has(d.id)) {
      if (meta?.seedTrimHidden) {
        const prior = meta.seedTrimPrior || {};
        if (prior.scope !== undefined) d.scope = prior.scope; else delete d.scope;
        if (prior.visibility !== undefined) d.visibility = prior.visibility; else delete d.visibility;
        if (prior.hidden !== undefined) meta.hidden = prior.hidden; else delete meta.hidden;
        delete meta.seedTrimHidden;
        delete meta.seedTrimPrior;
        result.restored++;
        result.changedIds.push(d.id);
      }
      continue;
    }
    if (!isSeedOriginDtu(d) || meta?.seedTrimHidden) continue;
    if (!meta) d.meta = {};
    d.meta.seedTrimPrior = { scope: d.scope, visibility: d.visibility, hidden: d.meta.hidden };
    d.meta.hidden = true;
    d.meta.seedTrimHidden = true;
    d.scope = "private";
    d.visibility = "private";
    result.hidden++;
    result.changedIds.push(d.id);
  }
  return result;
}
