// world_forecasts.composed_by was only ever added by a runtime ALTER, so the column
// existed in no CREATE TABLE and the schema-drift gate (scripts/verify-schema-drift.mjs)
// reported the INSERT at lib/world-forecast.js as naming a column the table lacks.
// The CREATE now declares it; an old table still gets it from the ALTER.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { persistForecast, recentForecast } from "../../lib/world-forecast.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

test("the drift gate no longer reports world_forecasts.composed_by", () => {
  const out = JSON.parse(execFileSync(process.execPath, [path.join(ROOT, "scripts", "verify-schema-drift.mjs"), "--json"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20 }));
  assert.deepEqual(out.findings.filter((f) => f.table === "world_forecasts"), []);
});

test("a fresh table has composed_by from its CREATE, and a stamped row reads back", () => {
  const db = new Database(":memory:");
  assert.equal(persistForecast(db, "w1", { weather: "rain" }, "u1").ok, true);
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'world_forecasts'").get().sql;
  assert.match(sql, /composed_by TEXT\s*\)/);
  assert.equal(db.prepare("SELECT composed_by FROM world_forecasts").get().composed_by, "u1");
  assert.ok(recentForecast(db, "w1"));
});

test("an old table without the column still gets it in place", () => {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE world_forecasts (id INTEGER PRIMARY KEY AUTOINCREMENT, world_id TEXT NOT NULL, forecast_json TEXT NOT NULL, composed_at INTEGER NOT NULL DEFAULT (unixepoch()))");
  db.prepare("INSERT INTO world_forecasts (world_id, forecast_json) VALUES ('w1', '{}')").run();
  assert.equal(persistForecast(db, "w1", { weather: "sun" }, "u2").ok, true);
  assert.deepEqual(db.prepare("SELECT composed_by FROM world_forecasts ORDER BY id").all().map((r) => r.composed_by), [null, "u2"]);
});
