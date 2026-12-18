// server/lib/dtu-write-guard.js
//
// Duplicate / generic content guard for system-generated DTU saves.
// User and import writes are never blocked here.

import crypto from "node:crypto";

const SYSTEM_SOURCES = new Set(["autonomous", "system", "system.autogen", "autogen", "autogen.pipeline", "heartbeat", "governor"]);

export function normalizeText(t) {
  return String(t ?? "").toLowerCase().replace(/\s+/g, " ").trim();
}

export function contentFingerprint(dtu) {
  const parts = [
    dtu?.title,
    dtu?.human?.summary ?? dtu?.human,
    ...(Array.isArray(dtu?.core?.definitions) ? dtu.core.definitions : []),
    ...(Array.isArray(dtu?.core?.claims) ? dtu.core.claims : []),
    ...(Array.isArray(dtu?.core?.invariants) ? dtu.core.invariants : []),
  ].map((x) => (typeof x === "string" ? x : JSON.stringify(x ?? ""))).join("\n");
  return crypto.createHash("sha256").update(normalizeText(parts)).digest("hex");
}

export function isSystemGenerated(dtu) {
  const src = String(dtu?.source ?? "");
  if (src === "user" || src === "import") return false;
  return SYSTEM_SOURCES.has(src) || src.startsWith("system") || src.startsWith("autogen");
}

/**
 * Decide whether a NEW system-generated DTU repeats content already saved.
 * Checks the in-memory map AND the persistent dtu_store (and its cold archive
 * dtu_store_archive), matching both normalized title and content_hash, because
 * archived rows are pruned from memory and were invisible to the old in-memory
 * title scan.
 *
 * @returns {{ block: boolean, reason?: string, duplicateOf?: string }}
 */
export function checkSystemDuplicate(dtu, { memory, db } = {}) {
  if (!dtu || !isSystemGenerated(dtu)) return { block: false };
  const title = normalizeText(dtu.title);
  const fp = contentFingerprint(dtu);
  const hashes = Array.from(new Set([fp, dtu.content_hash, dtu.hash].filter((h) => typeof h === "string" && h.length > 0)));
  if (memory && typeof memory.values === "function") {
    for (const ex of memory.values()) {
      if (!ex || ex.id === dtu.id) continue;
      if (title && normalizeText(ex.title) === title) return { block: true, reason: "duplicate_title", duplicateOf: ex.id };
      if (contentFingerprint(ex) === fp) return { block: true, reason: "duplicate_content", duplicateOf: ex.id };
    }
  }
  if (db) {
    // Two indexed lookups per table: one for the title, one for all the
    // content hashes at once (IN list), instead of one query per hash.
    const hashSql = hashes.length ? hashes.map(() => "?").join(", ") : null;
    for (const table of ["dtu_store", "dtu_store_archive"]) {
      const archived = table === "dtu_store_archive";
      if (title) {
        let byTitle = null;
        try { byTitle = db.prepare("SELECT id FROM " + table + " WHERE lower(trim(title)) = ? AND id != ? LIMIT 1"); } catch { /* table absent */ }
        const row = byTitle ? byTitle.get(title, String(dtu.id)) : null;
        if (row) return { block: true, reason: archived ? "duplicate_title_archived" : "duplicate_title_persisted", duplicateOf: row.id };
      }
      if (hashSql) {
        let byHash = null;
        try { byHash = db.prepare("SELECT id FROM " + table + " WHERE content_hash IN (" + hashSql + ") AND id != ? LIMIT 1"); } catch { /* table or content_hash column absent */ }
        const row = byHash ? byHash.get(...hashes, String(dtu.id)) : null;
        if (row) return { block: true, reason: archived ? "duplicate_content_archived" : "duplicate_content_persisted", duplicateOf: row.id };
      }
    }
  }
  return { block: false };
}

/**
 * Quality gate enforcement for new system-generated DTUs: blocks near-duplicates
 * AND generic/low-quality/refuted outputs instead of only labeling them.
 * Never blocks user or import writes.
 */
export function shouldBlockByQuality(dtu, qrec) {
  if (!dtu || !qrec?.quality || !isSystemGenerated(dtu)) return { block: false };
  if (qrec.quality.duplicateOf) {
    return { block: true, reason: "quality_duplicate", duplicateOf: qrec.quality.duplicateOf };
  }
  if (qrec.quality.gate === "low_quality" || qrec.quality.gate === "refuted") {
    return { block: true, reason: "quality_" + qrec.quality.gate, score: qrec.quality.score };
  }
  return { block: false };
}

/** Evidence backing a generated candidate: parent DTUs, citations, sources, lens/engine output, or claim support. */
export function hasEvidence(dtu) {
  const parents = Array.isArray(dtu?.lineage?.parents) ? dtu.lineage.parents.filter(Boolean)
    : (Array.isArray(dtu?.lineage) ? dtu.lineage.filter(Boolean) : []);
  if (parents.length) return true;
  if (Array.isArray(dtu?.meta?.evidence) && dtu.meta.evidence.length) return true;
  if (Array.isArray(dtu?.meta?.sources) && dtu.meta.sources.length) return true;
  if (Array.isArray(dtu?.meta?.cites) && dtu.meta.cites.length) return true;
  if (Array.isArray(dtu?.sources) && dtu.sources.length) return true;
  if (dtu?.meta?.lensResult || dtu?.meta?.engineResult) return true;
  if (Array.isArray(dtu?.meta?.claims) && dtu.meta.claims.some((c) => Array.isArray(c?.support) && c.support.length)) return true;
  return false;
}

/**
 * Admission check for autogen candidates: must answer a real gap signal,
 * pass novelty, and carry evidence (lens/engine result, sources, or parents).
 */
export function evaluateAutogenCandidate(result, candidate) {
  const sel = result?.trace?.stages?.targetSelection;
  const realGap = !!sel && Number(sel.score) > 0;
  if (!realGap) return { ok: false, error: "no_gap_signal" };
  const novel = result?.trace?.stages?.novelty?.novel !== false;
  if (!novel) return { ok: false, error: "not_novel" };
  if (!hasEvidence(candidate)) return { ok: false, error: "no_evidence" };
  return { ok: true };
}
