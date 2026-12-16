// Migration 534 declares dtu_bridge_outbox, the table the DTU bridge outbox
// creates at first use. Before it, the schema-drift gate reported the outbox
// INSERT naming a `key` column the table "lacks".
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { createSqliteStore } from "../../lib/dtu-bridge/outbox.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, "..", "..", "..");
const MIGRATION = path.join(here, "..", "..", "migrations", "534_dtu_bridge_outbox.js");
const cols = (db) => db.prepare("PRAGMA table_info(dtu_bridge_outbox)").all().map((c) => [c.name, c.type, c.notnull, c.dflt_value, c.pk]);

test("the drift gate no longer reports dtu_bridge_outbox", () => {
  const out = JSON.parse(execFileSync(process.execPath, [path.join(ROOT, "scripts", "verify-schema-drift.mjs"), "--json"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20 }));
  assert.deepEqual(out.findings.filter((f) => f.table === "dtu_bridge_outbox"), []);
});

test("migration 534 creates, column for column, the table the outbox creates; idempotent", async () => {
  assert.ok(fs.existsSync(MIGRATION), "migration 534 is present");
  const { up } = await import(MIGRATION);
  const viaLib = new Database(":memory:");
  createSqliteStore(viaLib);
  const viaMigration = new Database(":memory:");
  up(viaMigration);
  up(viaMigration);
  assert.deepEqual(cols(viaMigration), cols(viaLib));
  assert.doesNotThrow(() => createSqliteStore(viaMigration));
});
