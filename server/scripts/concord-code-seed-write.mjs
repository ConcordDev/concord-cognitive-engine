#!/usr/bin/env node
// CC-MEM-04 operator CLI: write the scrubbed, signed-off seed into cc_patterns.
// Offline and run by hand; the server never calls it. Writes no DTU (see
// lib/concord-code/seed-store.js). Needs CONCORD_CODE_MEMORY_SEED=1 in the
// environment, the sha256 that was signed off, and who signed it. Re-runs the
// scrub's pass-2 entropy scan on every record first; any finding refuses the write.
//
// Usage:
//   CONCORD_CODE_MEMORY_SEED=1 node scripts/concord-code-seed-write.mjs \
//     --file /path/outside/repo/scrubbed.jsonl --db data/concord.db \
//     --signoff-sha256 <64 hex> --signed-off-by <name>
// Exit codes: 0 written (or already present) · 2 usage · 3 refused.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { writeSeed } from "../lib/concord-code/seed-store.js";
import { entropyFindings } from "../../scripts/concord-code/seed-scrub.mjs";

function arg(name) { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; }

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const file = arg("--file"), dbPath = arg("--db"), sha = arg("--signoff-sha256"), by = arg("--signed-off-by");
  if (!file || !dbPath || !sha || !by) { console.error("usage: concord-code-seed-write.mjs --file <scrubbed.jsonl> --db <sqlite> --signoff-sha256 <hex> --signed-off-by <name>"); process.exit(2); }
  if (!fs.existsSync(dbPath)) { console.error(`refused: no database at ${dbPath}`); process.exit(2); }
  const db = new Database(dbPath);
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='cc_patterns'").get()) { console.error("refused: cc_patterns is missing; run migrations first"); process.exit(3); }
    const r = writeSeed(db, { text: fs.readFileSync(file, "utf8"), signoffSha256: sha, signedOffBy: by, recheck: entropyFindings });
    if (!r.ok) { console.error(`refused: ${r.reason}${r.sha ? ` (file sha256 ${r.sha})` : ""}`); process.exitCode = 3; }
    else console.log(`seed written: ${r.records} records, ${r.written} new, ${r.alreadyPresent} already present (sha256 ${r.sha}). No DTU was created.`);
  } finally { db.close(); }
}
