// CC-MEM-04: the seed store. Puts the scrubbed, signed-off seed into cc_patterns
// as read-only rows owned by "__CONCORD__", and reads them back into the pattern
// memory (memory.js). Gated by CONCORD_CODE_MEMORY_SEED (default off).
//
// The rule Dutch accepted with the sign-off: a seed record is NEVER turned into a
// DTU. It is stored only as a cc_patterns row and only ever read back as evidence
// for a fix. So it can never reach the public lens-mirror path
// (syncDTUToLensArtifacts in server.js), which only copies DTUs. This file writes
// to no table but cc_patterns and touches no in-memory state (pinned by
// tests/concord-code/seed-store.test.js; it bans those names from the code).
//
// What "signed off" means here: Dutch signed off a 50-record sample drawn from one
// exact scrubbed file (docs/concord-code/SEED-REVIEW.md). The scrubbed file's own
// header still says signedOff:false, because the scrub never signs. The sign-off is
// bound to that file by its sha256: the operator passes the hash that was signed
// and the name of who signed it, and a file with any other hash is refused. The
// header must also show the scrub gate passed (scrubbed:true, pass-2 survivors 0,
// scrub version seed-scrub/1) and its count must match the records.
//
// The seed file itself never goes in git. This module only reads text handed to it.
import crypto from "node:crypto";
import { codeFlag } from "./flags.js";
import { SEED_OWNER } from "./memory.js";

export const SEED_KIND = "concord-code-seed";
// Must equal SCRUB_VERSION in scripts/concord-code/seed-scrub.mjs (pinned by the test).
export const SEED_SCRUB_VERSION = "seed-scrub/1";
export const SEED_ID_PREFIX = "seed:";
const MAX_RECORDS = 50_000;

export const sha256Hex = (text) => crypto.createHash("sha256").update(String(text), "utf8").digest("hex");
const clip = (s, n) => { const t = String(s ?? ""); return t.length > n ? t.slice(0, n) : t; };

/** Parse and check a scrubbed seed file against the hash that was signed off. Writes nothing. */
export function checkSeedFile(text, { signoffSha256 } = {}) {
  if (typeof text !== "string" || !text) return { ok: false, reason: "empty_file" };
  const want = String(signoffSha256 || "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(want)) return { ok: false, reason: "signoff_sha256_required" };
  const sha = sha256Hex(text);
  if (sha !== want) return { ok: false, reason: "not_the_signed_off_file", sha };
  const lines = text.split("\n").filter((l) => l.trim());
  let header;
  try { header = JSON.parse(lines[0]); } catch { return { ok: false, reason: "bad_header" }; }
  if (header?.kind !== SEED_KIND) return { ok: false, reason: "bad_header" };
  if (header.scrubbed !== true) return { ok: false, reason: "not_scrubbed" };
  if (header.pass2Survivors !== 0) return { ok: false, reason: "scrub_survivors" };
  if (header.scrubVersion !== SEED_SCRUB_VERSION) return { ok: false, reason: "scrub_version_mismatch" };
  const records = [];
  const seen = new Set();
  for (let i = 1; i < lines.length; i++) {
    let r;
    try { r = JSON.parse(lines[i]); } catch { return { ok: false, reason: "bad_record", line: i + 1 }; }
    if (!r || typeof r.ticket_id !== "string" || !r.ticket_id || typeof r.fix_note !== "string" || !r.fix_note) return { ok: false, reason: "bad_record", line: i + 1 };
    if (seen.has(r.ticket_id)) return { ok: false, reason: "duplicate_ticket", line: i + 1 };
    seen.add(r.ticket_id);
    records.push(r);
  }
  if (records.length !== header.count) return { ok: false, reason: "count_mismatch", header: header.count, records: records.length };
  if (records.length === 0 || records.length > MAX_RECORDS) return { ok: false, reason: "bad_count" };
  return { ok: true, sha, header, records };
}

/**
 * Write the signed-off seed into cc_patterns. Idempotent for the same file; a
 * different seed already in the store is refused (replacing a seed is a decision,
 * not something this does on its own).
 *
 * @param {import("better-sqlite3").Database} db
 * @param {{ text: string, signoffSha256: string, signedOffBy: string,
 *           env?: Record<string,string|undefined>,
 *           recheck?: (records: object[]) => object[] }} a
 *   recheck: optional independent re-scan (the CLI passes the scrub's pass-2
 *   entropyFindings); any finding refuses the whole write.
 */
export function writeSeed(db, { text, signoffSha256, signedOffBy, env = process.env, recheck } = {}) {
  if (!codeFlag("MEMORY_SEED", env)) return { ok: false, reason: "memory_seed_off" };
  const by = String(signedOffBy || "").trim();
  if (!by) return { ok: false, reason: "signed_off_by_required" };
  const c = checkSeedFile(text, { signoffSha256 });
  if (!c.ok) return c;
  if (typeof recheck === "function") {
    const found = recheck(c.records) || [];
    if (found.length) return { ok: false, reason: "recheck_found_secrets", findings: found.length };
  }
  const other = db.prepare("SELECT id, body_json FROM cc_patterns WHERE owner_id = ? AND id LIKE ? AND json_extract(body_json, '$.signoffSha256') IS NOT ? LIMIT 1")
    .get(SEED_OWNER, `${SEED_ID_PREFIX}%`, c.sha);
  if (other) return { ok: false, reason: "different_seed_present", id: other.id };
  const ins = db.prepare(`INSERT INTO cc_patterns (id, owner_id, signature, title, body_json, weight, held, reopened)
    VALUES (?, ?, ?, ?, ?, 1.0, 0, 0) ON CONFLICT(id) DO NOTHING`);
  let written = 0;
  db.transaction(() => {
    for (const r of c.records) {
      const body = {
        origin: "seed",
        text: clip(r.fix_note, 4000),
        sourceTicket: r.ticket_id,
        lens: typeof r.lens === "string" ? r.lens : null,
        rootCauseGroup: typeof r.root_cause_group === "string" ? r.root_cause_group : null,
        scrubVersion: c.header.scrubVersion,
        signoffSha256: c.sha,
        signedOffBy: by,
      };
      written += ins.run(`${SEED_ID_PREFIX}${r.ticket_id}`, SEED_OWNER, typeof r.signature === "string" ? r.signature : "", clip(r.title || r.ticket_id, 200), JSON.stringify(body)).changes;
    }
  })();
  return { ok: true, sha: c.sha, records: c.records.length, written, alreadyPresent: c.records.length - written };
}

/** Seed rows as memory.loadSeed records. Only "__CONCORD__" rows with a sign-off hash. */
export function readSeedRecords(db, { env = process.env } = {}) {
  if (!codeFlag("MEMORY_SEED", env)) return { ok: false, reason: "memory_seed_off", records: [] };
  const rows = db.prepare("SELECT id, signature, title, body_json FROM cc_patterns WHERE owner_id = ? AND id LIKE ? ORDER BY id").all(SEED_OWNER, `${SEED_ID_PREFIX}%`);
  const records = [];
  let unsigned = 0;
  for (const row of rows) {
    let b;
    try { b = JSON.parse(row.body_json); } catch { unsigned++; continue; }
    if (!/^[0-9a-f]{64}$/.test(String(b?.signoffSha256 || "")) || !b.text) { unsigned++; continue; }
    records.push({ ticket_id: b.sourceTicket || row.id.slice(SEED_ID_PREFIX.length), title: row.title, fix_note: b.text, signature: row.signature || null });
  }
  return { ok: true, records, skippedUnsigned: unsigned };
}

/** Load the stored seed into a pattern memory (createPatternMemory()). Read-only there. */
export function loadSeedFromStore(db, memory, { env = process.env } = {}) {
  const r = readSeedRecords(db, { env });
  if (!r.ok) return r;
  if (!r.records.length) return { ok: true, loaded: 0, skippedUnsigned: r.skippedUnsigned };
  const l = memory.loadSeed(r.records, { signedOff: true });
  return { ...l, skippedUnsigned: r.skippedUnsigned };
}
