// Schema-drift gate: SQLite's implicit rowid is a real column on every ordinary
// table, so a query naming it is not drift (idle-behavior.js's random seek over
// dtus, sports-league-engine.js's tie-break on l.rowid). The rule is pinned both
// ways: rowid passes; rowid on a WITHOUT ROWID table, and a made-up column on
// any table, still fail. The rule itself is checked against real SQLite. (The
// gate-level made-up-column case is tests/ci-gate-negative-cases.test.js "CI gate
// 4/6"; a second temp file under server/ here would race the other gate runs.)
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { columnExists, isWithoutRowid } from "../../../scripts/lib/schema-drift-columns.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const GATE = path.join(ROOT, "scripts", "verify-schema-drift.mjs");
const gate = () => JSON.parse(execFileSync(process.execPath, [GATE, "--json"], { cwd: ROOT, maxBuffer: 64 << 20 }).toString());

describe("the rule matches SQLite", () => {
  it("rowid/oid/_rowid_ read on an ordinary table and throw on a WITHOUT ROWID table", () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE plain (id TEXT PRIMARY KEY, v INTEGER); CREATE TABLE keyed (id TEXT PRIMARY KEY, v INTEGER) WITHOUT ROWID");
    const rows = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table'").all();
    const schema = new Map(rows.map((r) => [r.name, new Set(db.pragma(`table_info(${r.name})`).map((c) => c.name))]));
    const without = new Set(rows.filter((r) => isWithoutRowid(r.sql)).map((r) => r.name));
    assert.deepEqual([...without], ["keyed"]);
    for (const col of ["rowid", "oid", "_rowid_", "ROWID", "v", "made_up_col"]) {
      for (const table of ["plain", "keyed"]) {
        let works = true;
        try { db.prepare(`SELECT ${col} FROM ${table}`).all(); } catch { works = false; }
        assert.equal(columnExists(schema, without, table, col), works, `${table}.${col}: SQLite says ${works}`);
      }
    }
    assert.equal(columnExists(schema, without, "no_such_table", "rowid"), null, "an unknown table is not judged");
    db.close();
  });

  it("a real column named rowid is found the ordinary way, even WITHOUT ROWID", () => {
    assert.equal(columnExists(new Map([["t", new Set(["rowid"])]]), new Set(["t"]), "t", "rowid"), true);
  });
});

describe("the gate", () => {
  it("does not report the rowid sites as drift", { timeout: 60_000 }, () => {
    const rowid = gate().findings.filter((f) => ["rowid", "oid", "_rowid_"].includes(String(f.column).toLowerCase()));
    assert.deepEqual(rowid, []);
  });
});
