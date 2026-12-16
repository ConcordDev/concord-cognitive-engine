/**
 * MCP search tools — LIKE fallback matches %, _ and \ literally, and
 * csl_proofs_run never resolves an inherited Object method as an
 * obligation (CodeQL "incomplete string escaping" and "unvalidated
 * dynamic method call" on mcp-tools.js).
 *
 * The defect: dtuSearch's LIKE fallback and atlasSearch escaped % and _
 * with a backslash but never declared ESCAPE '\', so SQLite read the
 * backslash as a literal character. A query such as "50%" therefore
 * looked for the text "50\" and never matched "cut 50% off".
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { dtuSearch, atlasSearch, cslProofsRun } from "../lib/mcp-tools.js";

// No dtus_fts table, so dtuSearch always takes the LIKE fallback.
function makeDb() {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE dtus (
    id TEXT PRIMARY KEY, title TEXT, content TEXT,
    tier TEXT, type TEXT, created_at TEXT
  );`);
  const ins = db.prepare("INSERT INTO dtus (id, title, content, tier, type, created_at) VALUES (?, ?, ?, 'regular', 'essay', ?)");
  ins.run("d1", "cut 50% off", "sale notes", "2026-01-01");
  ins.run("d2", "cut 500 off", "other notes", "2026-01-02");
  ins.run("d3", "snake_case names", "naming", "2026-01-03");
  ins.run("d4", "snakeXcase names", "naming", "2026-01-04");
  ins.run("d5", "path a\\b here", "paths", "2026-01-05");
  return db;
}

test("dtuSearch LIKE fallback: % in the query matches literally", async () => {
  const r = await dtuSearch(makeDb(), { query: "50%" });
  assert.equal(r.ok, true);
  assert.deepEqual(r.results.map((x) => x.id), ["d1"]);
});

test("dtuSearch LIKE fallback: _ is not a one-character wildcard", async () => {
  const r = await dtuSearch(makeDb(), { query: "snake_case" });
  assert.deepEqual(r.results.map((x) => x.id), ["d3"]);
});

test("dtuSearch LIKE fallback: a backslash matches itself", async () => {
  const r = await dtuSearch(makeDb(), { query: "a\\b" });
  assert.deepEqual(r.results.map((x) => x.id), ["d5"]);
});

test("atlasSearch: % and _ match literally, and the count agrees", async () => {
  const db = makeDb();
  const pct = await atlasSearch(db, { query: "50%" });
  assert.equal(pct.ok, true);
  assert.deepEqual(pct.results.map((x) => x.id), ["d1"]);
  assert.equal(pct.count, 1);
  const und = await atlasSearch(db, { query: "snake_case" });
  assert.deepEqual(und.results.map((x) => x.id), ["d3"]);
  assert.equal(und.count, 1);
});

test("cslProofsRun: inherited Object names are unknown obligations, not calls", async () => {
  const r = await cslProofsRun(null, { obligations: ["constructor", "toString", "__proto__"], payload: "{}" });
  for (const item of r.results) assert.equal(item.status, "unknown_obligation", item.obligation);
});
