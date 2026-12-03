#!/usr/bin/env node
// BYOK master-key rotation helper. Prints counts only, never a key or secret.
//
//   node scripts/byok-rotate.mjs check            how many saved keys open, by key id
//   node scripts/byok-rotate.mjs rewrap           dry run: what a re-wrap would do
//   node scripts/byok-rotate.mjs rewrap --apply   re-wrap onto CONCORD_BYOK_ACTIVE_KEY_ID
//
// Uses DB_PATH (default server/data/concord.db) and the same env the server
// uses (JWT_SECRET, CONCORD_BYOK_KEYS, CONCORD_BYOK_ACTIVE_KEY_ID,
// CONCORD_BYOK_LEGACY_JWT_SECRET). Runbook: docs/BYOK_KEY_ROTATION.md.
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { checkByoKeys, rewrapByoKeys } from "../lib/byo-key-rotation.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const [cmd, ...flags] = process.argv.slice(2);
const dbPath = process.env.DB_PATH || path.join(here, "..", "data", "concord.db");

if (cmd !== "check" && cmd !== "rewrap") {
  console.error("usage: byok-rotate.mjs check | rewrap [--apply]");
  process.exit(2);
}
const db = new Database(dbPath, { fileMustExist: true });
db.pragma("busy_timeout = 10000");
try {
  const result = cmd === "check" ? await checkByoKeys(db) : await rewrapByoKeys(db, { dryRun: !flags.includes("--apply") });
  console.log(JSON.stringify(result, null, 2));
  if (cmd === "check" && result.undecryptable > 0) process.exitCode = 1;
} catch (err) {
  console.error(err?.code === "BYO_SECRET_REFUSED" ? err.message : "byok-rotate failed");
  process.exitCode = 1;
} finally {
  db.close();
}
