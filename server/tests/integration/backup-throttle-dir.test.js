// scripts/backup.sh skips when today's server backup already exists. The
// check must look in the folder the server writes (BACKUP_DIR, else
// DATA_DIR/backups), not in ./data/backups under whatever directory the
// script runs from: a stray backup there used to skip a real backup.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "scripts", "backup.sh");
// backup.sh names today's folder with `date +%F` in the machine's local
// timezone. Seed yesterday, today and tomorrow (UTC) so the script's "today"
// is always among them, whatever the timezone or the time of day.
const DAY = 24 * 60 * 60 * 1000;
const aroundToday = () => [-1, 0, 1].map((o) => new Date(Date.now() + o * DAY).toISOString().slice(0, 10));
let work;
before(() => { work = mkdtempSync(path.join(tmpdir(), "concord-backup-throttle-")); });
after(() => { rmSync(work, { recursive: true, force: true }); });

function run({ cwd, dataDir }) {
  const env = { ...process.env, DATA_DIR: dataDir, DB_PATH: path.join(dataDir, "db", "concord.db"), TMPDIR: path.join(work, "lock") };
  delete env.BACKUP_DIR;
  delete env.CONCORD_BACKUP_DIR;
  mkdirSync(env.TMPDIR, { recursive: true });
  try {
    return execFileSync("bash", [SCRIPT], { cwd, env, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    return String(e.stdout || "") + String(e.stderr || "");
  }
}
const seedServerBackup = (root) => {
  for (const day of aroundToday()) {
    const d = path.join(root, "data", "backups", day);
    mkdirSync(d, { recursive: true });
    writeFileSync(path.join(d, "concord.db.gz"), "x");
  }
};

describe("backup.sh throttle folder", () => {
  it("a recent backup under the current directory's ./data/backups does not skip a backup for another DATA_DIR", () => {
    const cwd = path.join(work, "cwd-a");
    seedServerBackup(cwd);
    const out = run({ cwd, dataDir: path.join(work, "other-a", "data") });
    assert.doesNotMatch(out, /skip: recent backup exists/);
  });

  it("a recent server backup under DATA_DIR/backups/<today> still skips", () => {
    const root = path.join(work, "box-b");
    seedServerBackup(root);
    const cwd = path.join(work, "cwd-b");
    mkdirSync(cwd, { recursive: true });
    const out = run({ cwd, dataDir: path.join(root, "data") });
    assert.match(out, /skip: recent backup exists/);
  });

  it("with no database to back up the run still finishes (COMPRESSED_SIZE unset under set -u)", () => {
    const dataDir = path.join(work, "empty-c", "data");
    mkdirSync(dataDir, { recursive: true });
    const env = { ...process.env, DATA_DIR: dataDir, DB_PATH: path.join(dataDir, "db", "concord.db"), BACKUP_DIR: path.join(work, "empty-c", "out"), TMPDIR: path.join(work, "lock") };
    delete env.CONCORD_BACKUP_DIR;
    mkdirSync(env.TMPDIR, { recursive: true });
    const out = execFileSync("bash", [SCRIPT], { cwd: work, env, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] });
    assert.match(out, /No database found/);
    assert.match(out, /OK \(no database backup\)/);
  });
});

