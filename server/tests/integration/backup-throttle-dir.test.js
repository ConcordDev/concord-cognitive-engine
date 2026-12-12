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
const today = () => new Date().toISOString().slice(0, 10);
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
  const d = path.join(root, "data", "backups", today());
  mkdirSync(d, { recursive: true });
  writeFileSync(path.join(d, "concord.db.gz"), "x");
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
});
