// Shared test DB for the Concord Code suites. Applies migration 523 when it is on
// this branch; otherwise the identical DDL below (kept in step with 523 by the
// last test in this file's consumers). Identical in every Concord Code PR.
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION = path.join(here, "..", "..", "migrations", "523_concord_code_ledger.js");

export const CC_FALLBACK_DDL = `
CREATE TABLE IF NOT EXISTS cc_requests (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, repo_kind TEXT NOT NULL, repo_ref TEXT NOT NULL, request TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'planned', created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER NOT NULL DEFAULT (unixepoch()));
CREATE TABLE IF NOT EXISTS cc_tickets (id TEXT PRIMARY KEY, request_id TEXT, user_id TEXT NOT NULL, title TEXT NOT NULL, severity TEXT, tier TEXT, status TEXT NOT NULL DEFAULT 'OPEN', root_cause_group TEXT, batch_id TEXT, pattern_id TEXT, attempts INTEGER NOT NULL DEFAULT 0, data_json TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER NOT NULL DEFAULT (unixepoch()));
CREATE TABLE IF NOT EXISTS cc_ticket_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, ticket_id TEXT NOT NULL, user_id TEXT NOT NULL, kind TEXT NOT NULL, data_json TEXT NOT NULL DEFAULT '{}', at INTEGER NOT NULL DEFAULT (unixepoch()));
CREATE TABLE IF NOT EXISTS cc_claims (ticket_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, worker_id TEXT NOT NULL, run_id TEXT, claimed_at INTEGER NOT NULL, heartbeat_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS cc_batches (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, request_id TEXT, root_cause_group TEXT, status TEXT NOT NULL DEFAULT 'held', pattern_id TEXT, proposal_json TEXT, proposal_status TEXT, created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER NOT NULL DEFAULT (unixepoch()));
CREATE TABLE IF NOT EXISTS cc_patterns (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, signature TEXT NOT NULL, title TEXT, body_json TEXT NOT NULL DEFAULT '{}', weight REAL NOT NULL DEFAULT 1.0, held INTEGER NOT NULL DEFAULT 0, reopened INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER NOT NULL DEFAULT (unixepoch()));
CREATE TABLE IF NOT EXISTS cc_device_usage (seq INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, ticket_id TEXT, kind TEXT NOT NULL, language TEXT, wall_ms INTEGER NOT NULL DEFAULT 0, tests INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT (unixepoch()));
`;

export async function ccDb() {
  const db = new Database(":memory:");
  if (fs.existsSync(MIGRATION)) (await import(MIGRATION)).up(db);
  else db.exec(CC_FALLBACK_DDL);
  return db;
}

/** Column lists per cc_* table, to pin the fallback against migration 523 when both exist. */
export function ccColumns(db) {
  const out = {};
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'cc_%' ORDER BY name").all()) {
    out[name] = db.prepare(`PRAGMA table_info(${name})`).all().map((c) => `${c.name}:${c.type}`);
  }
  return out;
}

export const migration523Present = () => fs.existsSync(MIGRATION);
