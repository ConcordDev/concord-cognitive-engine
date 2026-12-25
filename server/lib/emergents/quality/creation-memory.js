// What background creations have been accepted lately, kept in the database so a
// restart doesn't forget it. Without the table (or a database) it falls back to
// this process's memory.
import crypto from "node:crypto";

const HOUR = 3_600_000;
const KEEP_MS = 30 * 24 * HOUR;
const COMPARE_MS = 7 * 24 * HOUR;
const COMPARE_ROWS = 300;
const OPENER_WORDS = 5;
const TEMPLATE_USES = 3;

let local = [];

const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
export const normalize = (text) => String(text || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function shingleSet(text) {
  const words = normalize(text).split(" ").filter(Boolean);
  const out = new Set();
  if (words.length < 3) {
    if (words.length) out.add(words.join(" "));
    return out;
  }
  for (let i = 0; i + 3 <= words.length; i++) out.add(words.slice(i, i + 3).join(" "));
  return out;
}

export function jaccardSimilarity(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const s of a) if (b.has(s)) inter++;
  return inter / (a.size + b.size - inter);
}

export function fingerprint(text) {
  const words = normalize(text).split(" ").filter(Boolean);
  return {
    hash: sha(words.join(" ")),
    // Short texts have no opening apart from the whole of it.
    opener: words.length >= OPENER_WORDS * 2 ? sha(words.slice(0, OPENER_WORDS).join(" ")).slice(0, 16) : null,
    sig: new Set([...shingleSet(text)].map((s) => sha(s).slice(0, 12))),
  };
}

const localRow = (f, now) => ({ hash: f.hash, opener: f.opener, shingle_sig: [...f.sig].join(","), created_at: now });

/** How like earlier creations this is: `{ exact, similarity, openerUses }`. */
export function compareWithEarlier(db, f, now = Date.now()) {
  let rows, exact;
  try {
    exact = !!db.prepare("SELECT 1 FROM creation_fingerprints WHERE hash = ? AND created_at > ?").get(f.hash, now - KEEP_MS);
    rows = db.prepare("SELECT opener, shingle_sig, created_at FROM creation_fingerprints WHERE created_at > ? ORDER BY created_at DESC LIMIT ?").all(now - COMPARE_MS, COMPARE_ROWS);
  } catch {
    exact = local.some((r) => r.hash === f.hash);
    rows = local;
  }
  let similarity = 0, openerUses = 0;
  for (const r of rows) {
    similarity = Math.max(similarity, jaccardSimilarity(f.sig, new Set(r.shingle_sig.split(","))));
    if (f.opener && r.opener === f.opener && r.created_at > now - 24 * HOUR) openerUses++;
  }
  return { exact, similarity: exact ? 1 : similarity, openerUses, template: openerUses >= TEMPLATE_USES };
}

/** Remember an accepted creation, and let go of the ones past their month. */
export function rememberCreation(db, f, now = Date.now()) {
  const r = localRow(f, now);
  try {
    db.prepare("INSERT OR REPLACE INTO creation_fingerprints (hash, opener, shingle_sig, created_at) VALUES (?, ?, ?, ?)").run(r.hash, r.opener, r.shingle_sig, now);
    db.prepare("DELETE FROM creation_fingerprints WHERE hash IN (SELECT hash FROM creation_fingerprints WHERE created_at < ? ORDER BY created_at LIMIT 50)").run(now - KEEP_MS);
  } catch {
    local = [r, ...local].slice(0, COMPARE_ROWS);
  }
}

export function _forgetLocalForTest() { local = []; }
