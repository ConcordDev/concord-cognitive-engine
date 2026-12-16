// CC-PL-14: apply a ready batch to a Concord project (no GitHub).
//
// A batch reaches `ready` when its suite passed on the member's device
// (CC-PL-09 settleBatch). This writes that batch's edits into one of the
// member's Concord projects (the code lens workspace store) and marks the
// batch `applied`. It is all-or-nothing: every edit is checked first, and if any
// edit fails, nothing is written and the result is ok:false with every edit in
// a bucket (applied / skipped / failed). Applying is not verification: it never
// sets a ticket VERIFIED and never claims anything was EXECUTED.
//
// The edits must hash to the batch's released_edits_hash, the hash the server
// recorded when the batch's suite passed (settleBatch, migration 524). The
// caller's own `patchHash` is no longer trusted on its own. A batch with no
// recorded hash (released before 524, or 524 not applied) is refused.
// A change receipt can be passed too: it must verify and name the same diff
// hash (released_diff_hash) and edits hash as the release.
//
// The project is passed in as `{ files: Map<path,{content,modifiedAt}>, modified: Set<path> }`
// so this file does not reach into the code lens state; domains/code.js adapts it.
import { createHash } from "node:crypto";
import { codeFlagFor } from "./flags.js";
import { patchHashOf, hasReleasedHashColumns } from "./edits-hash.js";
import { verifyChangeReceipt } from "./receipts.js";

export const BATCH_APPLIED = "applied";
export const MAX_FILE_BYTES = 1_000_000; // same cap as code.files-write
const MAX_PATH = 512;

const sha256 = (s) => createHash("sha256").update(String(s)).digest("hex");

// Canonical edits hash; lives in edits-hash.js so receipts.js can share it.
export { patchHashOf };

export const contentHashOf = (content) => sha256(content);

/**
 * Does this change receipt describe the released batch? It must verify, carry the
 * diff hash recorded at release and the same edits hash.
 * @returns {{ ok: boolean, reason: string | null }}
 */
export function receiptLinksRelease(receipt, batch) {
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) return { ok: false, reason: "no_receipt" };
  let v;
  try { v = verifyChangeReceipt(receipt); } catch { v = { valid: false, reason: "malformed_receipt" }; }
  if (!v.valid) return { ok: false, reason: v.reason || "bad_receipt" };
  if (!batch?.released_diff_hash) return { ok: false, reason: "no_released_diff_hash" };
  if (receipt.patchHash !== batch.released_diff_hash) return { ok: false, reason: "diff_hash_mismatch" };
  if (receipt.editsHash !== batch.released_edits_hash) return { ok: false, reason: "edits_hash_mismatch" };
  return { ok: true, reason: null };
}

function pathProblem(p) {
  if (typeof p !== "string" || !p.trim()) return "no_path";
  if (p.length > MAX_PATH) return "path_too_long";
  if (p.includes("\0") || p.includes("\\")) return "bad_path";
  if (p.startsWith("/") || p.split("/").some((seg) => seg === ".." || seg === "." || seg === "")) return "bad_path";
  return null;
}

/**
 * @param {import("better-sqlite3").Database} db
 * @param {{ userId: string, batchId: string, patchHash: string,
 *           edits: {path:string, content:string, baseHash?:string}[],
 *           project: { files: Map<string,{content:string}>, modified: Set<string> } | null,
 *           now?: number, env?: Record<string,string|undefined> }} args
 * `patchHash` (optional) must equal the recorded released hash if given.
 * `receipt` (optional) is a change receipt that must link to this release.
 * `baseHash` (optional, per edit) is the sha256 of the file content the patch was
 * made against; a different current file is reported `stale_base`.
 */
export function applyBatchToProject(db, { userId, batchId, patchHash, edits, project, receipt = null, now = Math.floor(Date.now() / 1000), env = process.env } = {}) {
  // Per user, like every Concord Code route: on for everyone, or for the owner in preview.
  if (!codeFlagFor("PIPELINE", userId, env)) return { ok: false, reason: "pipeline_off" };
  if (!project || !(project.files instanceof Map) || !(project.modified instanceof Set)) return { ok: false, reason: "project_not_found" };
  const recorded = hasReleasedHashColumns(db);
  const b = db.prepare(`SELECT id, status${recorded ? ", released_edits_hash, released_diff_hash" : ""} FROM cc_batches WHERE id = ? AND user_id = ?`).get(String(batchId ?? ""), String(userId ?? ""));
  if (!b) return { ok: false, reason: "batch_not_found" };
  if (b.status !== "ready") return { ok: false, reason: "batch_not_ready", status: b.status };
  const list = Array.isArray(edits) ? edits : [];
  if (!list.length) return { ok: false, reason: "no_edits" };
  if (!recorded) return { ok: false, reason: "released_hash_unavailable" };
  if (!b.released_edits_hash) return { ok: false, reason: "no_released_hash" };
  const editsHash = patchHashOf(list);
  if (editsHash !== b.released_edits_hash) return { ok: false, reason: "patch_mismatch" };
  if (patchHash != null && patchHash !== "" && patchHash !== b.released_edits_hash) return { ok: false, reason: "patch_mismatch" };
  let receiptLinked = false;
  if (receipt != null) {
    const link = receiptLinksRelease(receipt, b);
    if (!link.ok) return { ok: false, reason: "receipt_mismatch", why: link.reason };
    receiptLinked = true;
  }

  const applied = [], skipped = [], failed = [], toWrite = [];
  const seen = new Set();
  for (const e of list) {
    const path = e?.path;
    const bad = pathProblem(path);
    if (bad) { failed.push({ path: typeof path === "string" ? path : null, reason: bad }); continue; }
    if (seen.has(path)) { failed.push({ path, reason: "duplicate_path" }); continue; }
    seen.add(path);
    if (typeof e.content !== "string") { failed.push({ path, reason: "no_content" }); continue; }
    if (e.content.length > MAX_FILE_BYTES) { failed.push({ path, reason: "file_too_large" }); continue; }
    const cur = project.files.get(path);
    if (typeof e.baseHash === "string" && e.baseHash) {
      const curHash = cur ? contentHashOf(cur.content ?? "") : null;
      if (curHash !== e.baseHash) { failed.push({ path, reason: cur ? "stale_base" : "base_missing" }); continue; }
    }
    if (cur && cur.content === e.content) { skipped.push({ path, reason: "unchanged" }); continue; }
    toWrite.push({ path, content: e.content, created: !cur });
  }

  if (failed.length) {
    for (const w of toWrite) skipped.push({ path: w.path, reason: "not_applied_batch_failed" });
    return { ok: false, reason: "partial", applied, skipped, failed };
  }
  if (!toWrite.length) return { ok: false, reason: "nothing_to_apply", applied, skipped, failed };

  // Claim the batch first so two applies cannot both write.
  const claimed = db.prepare("UPDATE cc_batches SET status = ?, updated_at = ? WHERE id = ? AND user_id = ? AND status = 'ready'")
    .run(BATCH_APPLIED, now, b.id, String(userId)).changes;
  if (!claimed) return { ok: false, reason: "batch_not_ready" };

  const prior = new Map();
  const wasModified = new Set();
  const at = new Date(now * 1000).toISOString();
  try {
    for (const w of toWrite) {
      prior.set(w.path, project.files.get(w.path));
      if (project.modified.has(w.path)) wasModified.add(w.path);
      project.files.set(w.path, { content: w.content, modifiedAt: at });
      project.modified.add(w.path);
      applied.push({ path: w.path, bytes: w.content.length, created: w.created });
    }
  } catch (err) {
    for (const [path, old] of prior) {
      if (old === undefined) project.files.delete(path); else project.files.set(path, old);
      if (!wasModified.has(path)) project.modified.delete(path);
    }
    db.prepare("UPDATE cc_batches SET status = 'ready', updated_at = ? WHERE id = ? AND status = ?").run(now, b.id, BATCH_APPLIED);
    const bad = toWrite[applied.length]?.path ?? null;
    return {
      ok: false, reason: "write_failed",
      applied: [],
      skipped: [...skipped, ...toWrite.filter((w) => w.path !== bad).map((w) => ({ path: w.path, reason: "rolled_back" }))],
      failed: [{ path: bad, reason: "write_failed", error: String(err?.message || err) }],
    };
  }
  return { ok: true, status: BATCH_APPLIED, verified: false, releasedEditsHash: b.released_edits_hash, receiptLinked, applied, skipped, failed };
}
