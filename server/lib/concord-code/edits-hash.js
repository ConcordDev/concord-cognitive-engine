// Canonical hash of a batch's edits, shared by apply (project-apply.js), the
// change receipt (receipts.js) and the released-batch record (migration 524).
// Edits are sorted by path; only path + content count, so the same file set
// always hashes the same whatever order it was sent in.
import { createHash } from "node:crypto";

const sha256 = (s) => createHash("sha256").update(String(s)).digest("hex");

/** @param {{path:string, content:string}[]} edits */
export function patchHashOf(edits) {
  const canon = (Array.isArray(edits) ? edits : [])
    .map((e) => ({ path: String(e?.path ?? ""), content: typeof e?.content === "string" ? e.content : "" }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return sha256(JSON.stringify(canon));
}

/** True once migration 524 has added the released-hash columns to cc_batches. */
export function hasReleasedHashColumns(db) {
  const cols = new Set(db.prepare("PRAGMA table_info(cc_batches)").all().map((c) => c.name));
  return cols.has("released_edits_hash") && cols.has("released_diff_hash") && cols.has("released_at");
}
