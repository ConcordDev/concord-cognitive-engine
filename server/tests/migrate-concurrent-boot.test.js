// Two processes starting on one brand-new database must both end up on the full
// schema. Before the write lock + re-check in migrate.js, the slower one failed
// with "UNIQUE constraint failed: schema_version.version", stopped migrating and
// carried on against whatever tables existed at that moment.
import { it, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "concord-mig-race-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const migrate = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../migrate.js");
const COUNT = 12;

it("concurrent boots on a new database each finish every migration exactly once", async () => {
  const dir = path.join(root, "migrations");
  fs.mkdirSync(dir);
  for (let v = 1; v <= COUNT; v++) {
    // Slow, non-idempotent work: applying one twice throws "table already exists".
    fs.writeFileSync(path.join(dir, `${String(v).padStart(3, "0")}_t.js`),
      `export function up(db) { db.exec("CREATE TABLE t${v} (id INTEGER)"); const end = Date.now() + 15; while (Date.now() < end); }\n`);
  }
  const dbPath = path.join(root, "race.db");
  new Database(dbPath).pragma("journal_mode = WAL");
  const boot = () => new Promise((resolve, reject) => {
    const code = `const { runMigrations } = await import(${JSON.stringify(migrate)}); const r = await runMigrations(); console.log("RESULT " + JSON.stringify(r));`;
    const child = spawn(process.execPath, ["--input-type=module", "-e", code], {
      env: { ...process.env, DB_PATH: dbPath, DATA_DIR: root, CONCORD_MIGRATIONS_DIR: dir },
    });
    let out = "";
    child.stdout.on("data", (c) => { out += c; });
    child.stderr.on("data", (c) => { out += c; });
    child.on("error", reject);
    child.on("close", () => {
      const line = out.split("\n").find((l) => l.startsWith("RESULT "));
      if (line) resolve(JSON.parse(line.slice(7))); else reject(new Error(out));
    });
  });
  const results = await Promise.all([boot(), boot(), boot()]);
  for (const r of results) {
    assert.equal(r.error, undefined);
    assert.equal(r.currentVersion, COUNT);
  }
  assert.equal(results.reduce((n, r) => n + r.appliedCount, 0), COUNT, "each migration ran once across all three");
});
