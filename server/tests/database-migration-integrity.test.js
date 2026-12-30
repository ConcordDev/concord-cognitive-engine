// Migration integrity + restore safety pins.
//
// 1. An applied migration whose file content later changes must be
//    detected (recorded checksum) and block further migrations, instead
//    of silently running a schema nobody can reproduce.
// 2. A migration run that fails partway must report how many migrations
//    actually applied and the real current version, not 0/0.
// 3. Rollback of an applied version whose file is missing must fail
//    loudly, not skip it and report success.
// 4. The migrate CLI must exit non-zero when migrations fail.
// 5. scripts/restore.sh must not leave stale -wal/-shm sidecars beside
//    the restored database, must refuse a corrupt backup, and must
//    refuse path-traversal backup names.
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), "concord-db-integrity-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

let seq = 0;
async function loadRunner(dir) {
  process.env.CONCORD_MIGRATIONS_DIR = dir;
  const mod = await import(`../migrate.js?dbint=${Date.now()}-${seq++}`);
  delete process.env.CONCORD_MIGRATIONS_DIR;
  return mod;
}
function migDir(name) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
const writeMig = (dir, file, table) => fs.writeFileSync(path.join(dir, file),
  `export function up(db) { db.exec("CREATE TABLE IF NOT EXISTS ${table} (id INTEGER)"); }\n` +
  `export function down(db) { db.exec("DROP TABLE IF EXISTS ${table}"); }\n`);

describe("migration checksum drift", () => {
  it("records a checksum and blocks when an applied file changes", async () => {
    const dir = migDir("drift");
    writeMig(dir, "001_a.js", "ta");
    const { runMigrations } = await loadRunner(dir);
    const db = new Database(":memory:");
    const first = await runMigrations(db);
    assert.equal(first.appliedCount, 1);
    const row = db.prepare("SELECT checksum FROM schema_version WHERE version = 1").get();
    assert.match(row.checksum || "", /^[0-9a-f]{64}$/, "sha256 checksum recorded");

    // Edit the already-applied migration and add a new one: the new one
    // must NOT apply on top of a drifted history.
    writeMig(dir, "001_a.js", "ta_changed");
    writeMig(dir, "002_b.js", "tb");
    const second = await runMigrations(db);
    assert.ok(second.error, "drift is reported as an error");
    assert.match(second.error, /checksum|drift/i);
    assert.equal(second.appliedCount, 0);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
    assert.ok(!tables.includes("tb"), "pending migration did not apply over drift");
    db.close();
  });

  it("line-ending conversion alone is not drift", async () => {
    const dir = migDir("crlf");
    writeMig(dir, "001_a.js", "ta");
    const { runMigrations } = await loadRunner(dir);
    const db = new Database(":memory:");
    await runMigrations(db);
    const file = path.join(dir, "001_a.js");
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/\n/g, "\r\n"));
    const res = await runMigrations(db);
    assert.equal(res.error, undefined);
    db.close();
  });

  it("legacy rows without a checksum do not block (honest unknown)", async () => {
    const dir = migDir("legacy");
    writeMig(dir, "001_a.js", "ta");
    writeMig(dir, "002_b.js", "tb");
    const { runMigrations } = await loadRunner(dir);
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE schema_version (version INTEGER PRIMARY KEY, name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))); CREATE TABLE ta (id INTEGER);`);
    db.prepare("INSERT INTO schema_version (version, name) VALUES (1, 'a')").run();
    const res = await runMigrations(db);
    assert.equal(res.error, undefined);
    assert.equal(res.appliedCount, 1, "002 applies; 001 checksum is unknown, not invented");
    db.close();
  });
});

describe("honest failure reporting", () => {
  it("reports applied-so-far count and real version on failure", async () => {
    const dir = migDir("partial");
    writeMig(dir, "001_a.js", "ta");
    fs.writeFileSync(path.join(dir, "002_bad.js"),
      `export function up() { throw new Error("boom"); }\nexport function down() {}\n`);
    const { runMigrations } = await loadRunner(dir);
    const db = new Database(":memory:");
    const res = await runMigrations(db);
    assert.ok(res.error);
    assert.equal(res.appliedCount, 1, "001 did apply before 002 failed");
    assert.equal(res.currentVersion, 1);
    db.close();
  });

  it("rollback fails loudly when the migration file is missing", async () => {
    const dir = migDir("rollback-missing");
    writeMig(dir, "001_a.js", "ta");
    const { runMigrations, rollbackMigrations } = await loadRunner(dir);
    const db = new Database(":memory:");
    await runMigrations(db);
    fs.rmSync(path.join(dir, "001_a.js"));
    const res = await rollbackMigrations(0, db);
    assert.ok(res.error, "missing file is an error, not a silent skip");
    assert.equal(res.rolledBack, 0);
    assert.equal(res.currentVersion, 1, "version row still present");
    db.close();
  });

  it("CLI exits non-zero when a migration fails", () => {
    const dir = migDir("cli");
    fs.writeFileSync(path.join(dir, "001_bad.js"),
      `export function up() { throw new Error("boom"); }\nexport function down() {}\n`);
    const dbPath = path.join(root, "cli.db");
    const r = spawnSync(process.execPath, [path.join(HERE, "..", "migrate.js")], {
      env: { ...process.env, CONCORD_MIGRATIONS_DIR: dir, DB_PATH: dbPath, DATA_DIR: root },
      encoding: "utf8",
    });
    assert.notEqual(r.status, 0, `expected non-zero exit, got ${r.status}: ${r.stdout} ${r.stderr}`);
  });
});

describe("boot wiring", () => {
  it("server boot treats a migration error result as fatal in production", () => {
    // runMigrations reports failure via { error }, it does not throw;
    // boot must check it or production serves on a stale schema.
    const src = fs.readFileSync(path.join(HERE, "..", "server.js"), "utf8");
    const at = src.indexOf("await runSchemaMigrations(db)");
    assert.ok(at > 0);
    assert.match(src.slice(at, at + 600), /migrationResult\.error/);
  });
});

describe("restore.sh safety", () => {
  function setup(name) {
    const data = path.join(root, name);
    fs.mkdirSync(path.join(data, "backups"), { recursive: true });
    fs.mkdirSync(path.join(data, "db"), { recursive: true });
    return data;
  }
  function makeDb(file, marker) {
    const db = new Database(file);
    db.pragma("journal_mode = WAL");
    db.exec("CREATE TABLE marker (v TEXT)");
    db.prepare("INSERT INTO marker VALUES (?)").run(marker);
    db.close();
  }
  const runRestore = (data, arg) => spawnSync("bash",
    [path.join(HERE, "..", "scripts", "restore.sh"), ...(arg ? [arg] : [])],
    { env: { ...process.env, DATA_DIR: data, DB_PATH: path.join(data, "db", "concord.db") }, encoding: "utf8" });

  it("restores without leaving stale WAL sidecars", () => {
    const data = setup("restore-wal");
    makeDb(path.join(data, "backups", "concord-1.db"), "backup");
    const live = path.join(data, "db", "concord.db");
    makeDb(live, "live");
    // Stale sidecars from the old live database.
    fs.writeFileSync(`${live}-wal`, "stale-wal-bytes");
    fs.writeFileSync(`${live}-shm`, "stale-shm-bytes");
    const r = runRestore(data, "concord-1.db");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(!fs.existsSync(`${live}-wal`), "stale -wal removed");
    assert.ok(!fs.existsSync(`${live}-shm`), "stale -shm removed");
    const db = new Database(live, { readonly: true });
    assert.equal(db.prepare("SELECT v FROM marker").get().v, "backup");
    db.close();
  });

  it("refuses a corrupt backup and keeps the live database", () => {
    const data = setup("restore-corrupt");
    fs.writeFileSync(path.join(data, "backups", "concord-1.db"), "not a database at all");
    const live = path.join(data, "db", "concord.db");
    makeDb(live, "live");
    const r = runRestore(data, "concord-1.db");
    assert.notEqual(r.status, 0);
    const db = new Database(live, { readonly: true });
    assert.equal(db.prepare("SELECT v FROM marker").get().v, "live");
    db.close();
  });

  it("refuses path-traversal backup names", () => {
    const data = setup("restore-traversal");
    makeDb(path.join(root, "outside.db"), "outside");
    const r = runRestore(data, "../../outside.db");
    assert.notEqual(r.status, 0, "traversal outside the backup dir is refused");
  });
});
