// CC-MEM-04 boot: load the signed-off seed into a pattern memory when the server
// starts. Off unless CONCORD_CODE_MEMORY_SEED is on (default off).
//
// The rule stands: a seed record is never turned into a DTU. This file only uses
// seed-store.js (cc_patterns rows) and memory.js (an in-process pattern memory);
// the test bans every DTU / lens-mirror name from its code.
//
// Only a seed listed in SIGNED_OFF_SEEDS loads. The operator names it with
//   CONCORD_CODE_MEMORY_SEED_SHA256         the sha256 that was signed off
//   CONCORD_CODE_MEMORY_SEED_SIGNED_OFF_BY  who signed it off
// and both must match one entry. Anything else is an unknown file and is refused.
// Optionally, CONCORD_CODE_MEMORY_SEED_FILE points at the scrubbed file (kept
// outside git); if the store does not hold the seed yet, it is written from that
// file through seed-store.js writeSeed, which re-checks the file's sha256 and
// scrub header. If the store already holds any seed row signed off under another
// hash, nothing loads.
//
// Adding a seed to SIGNED_OFF_SEEDS is a code change, so it goes through review.
import fs from "node:fs";
import { codeFlag } from "./flags.js";
import { createPatternMemory, SEED_OWNER } from "./memory.js";
import { writeSeed, loadSeedFromStore, SEED_ID_PREFIX } from "./seed-store.js";

export const SIGNED_OFF_SEEDS = Object.freeze([
  Object.freeze({
    sha256: "af066cda46fabb46328a963fe16160ae7fb9e6a9922e203b5557da0ca708c1d8",
    signedOffBy: "Dutch",
    records: 2321,
    scrubVersion: "seed-scrub/1",
    note: "50-record sample in docs/concord-code/SEED-REVIEW.md, signed off 2026-12-03",
  }),
]);

const norm = (s) => String(s ?? "").trim();

/** The registry entry matching the configured hash and signer, or null. */
export function knownSeed(sha256, signedOffBy, registry = SIGNED_OFF_SEEDS) {
  const h = norm(sha256).toLowerCase();
  const by = norm(signedOffBy);
  return registry.find((s) => s.sha256 === h && s.signedOffBy === by) || null;
}

/**
 * @param {{ db: import("better-sqlite3").Database, env?: Record<string,string|undefined>,
 *           readFile?: (p: string) => string, memory?: ReturnType<typeof createPatternMemory>,
 *           registry?: readonly object[] }} a
 * @returns {{ ok: boolean, reason?: string, loaded?: number, written?: number, memory?: object }}
 */
export function bootSeedMemory({ db, env = process.env, readFile = (p) => fs.readFileSync(p, "utf8"), memory = createPatternMemory(), registry = SIGNED_OFF_SEEDS } = {}) {
  if (!codeFlag("MEMORY_SEED", env)) return { ok: false, reason: "memory_seed_off" };
  const sha = norm(env.CONCORD_CODE_MEMORY_SEED_SHA256).toLowerCase();
  const by = norm(env.CONCORD_CODE_MEMORY_SEED_SIGNED_OFF_BY);
  if (!sha || !by) return { ok: false, reason: "seed_signoff_not_configured" };
  const seed = knownSeed(sha, by, registry);
  if (!seed) return { ok: false, reason: "unknown_seed" };
  if (!db) return { ok: false, reason: "no_db" };
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='cc_patterns'").get()) return { ok: false, reason: "cc_patterns_missing" };

  const stored = () => db.prepare("SELECT json_extract(body_json, '$.signoffSha256') AS sha, COUNT(*) AS n FROM cc_patterns WHERE owner_id = ? AND id LIKE ? GROUP BY sha")
    .all(SEED_OWNER, `${SEED_ID_PREFIX}%`);
  if (stored().some((r) => r.sha !== seed.sha256)) return { ok: false, reason: "unknown_seed_in_store" };

  let written = 0;
  const file = norm(env.CONCORD_CODE_MEMORY_SEED_FILE);
  const have = stored().find((r) => r.sha === seed.sha256)?.n ?? 0;
  if (have < seed.records) {
    if (!file) return { ok: false, reason: have ? "seed_incomplete_in_store" : "seed_not_in_store" };
    let text;
    try { text = readFile(file); } catch { return { ok: false, reason: "seed_file_unreadable" }; }
    const w = writeSeed(db, { text, signoffSha256: seed.sha256, signedOffBy: seed.signedOffBy, env });
    if (!w.ok) return { ok: false, reason: w.reason };
    if (w.records !== seed.records) return { ok: false, reason: "seed_count_mismatch" };
    written = w.written;
  }
  const l = loadSeedFromStore(db, memory, { env });
  if (!l.ok) return { ok: false, reason: l.reason };
  if (l.loaded !== seed.records) return { ok: false, reason: "seed_count_mismatch", loaded: l.loaded };
  return { ok: true, loaded: l.loaded, written, sha256: seed.sha256, memory };
}
