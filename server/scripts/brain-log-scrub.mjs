#!/usr/bin/env node
// Strip stored prompt and answer text from brain_interactions, keeping
// metadata (brain, user, domain, latency, tokens, outcome).
//
//   node scripts/brain-log-scrub.mjs            dry run: count rows holding text
//   node scripts/brain-log-scrub.mjs --apply    rewrite those rows to metadata only
//
// Prints counts only. Rows with text stop feeding the training corpus.
import path from "node:path";
import Database from "better-sqlite3";
import { scrubStoredBrainContent } from "../lib/brain-training/interaction-log.js";

const apply = process.argv.includes("--apply");
const dbPath = process.env.DB_PATH || path.join(process.cwd(), "data", "concord.db");
const db = new Database(dbPath);
try {
  const r = scrubStoredBrainContent(db, { apply });
  console.log(JSON.stringify({ mode: apply ? "apply" : "dry-run", ...r }));
  process.exitCode = r.ok ? 0 : 1;
} finally {
  db.close();
}
