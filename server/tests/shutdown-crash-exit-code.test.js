// A crash that ends in gracefulShutdown must still exit non-zero.
//
// gracefulShutdown used to finish with process.exit(0) whatever started it.
// An uncaught exception at boot therefore looked like a clean stop: two
// production-shape suites (guest-read-privacy, guest-write-gate) crashed at
// boot for weeks and still exited 0, so nothing noticed. This boots the real
// server in production shape with FRONTEND_URL unset, which throws an
// uncaught exception from the oauth route registration, and asserts the
// process exits 1 after a graceful shutdown.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";
import { armOrphanGuard } from "./lib/e2e-orphan-guard.js";

const SERVER_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function boot(extraEnv) {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "crash-exit-"));
  dirs.push(dataDir);
  const env = {
    ...process.env,
    NODE_ENV: "production",
    AUTH_MODE: "jwt",
    CONCORD_NO_LISTEN: "true",
    EMBEDDINGS_ENABLED: "false",
    JWT_SECRET: "crash-exit-test-only-jwt-secret-0123456789",
    SESSION_SECRET: "crash-exit-test-only-session-secret-0123456789",
    ADMIN_PASSWORD: "crash-exit-test-only-admin-password",
    DATA_DIR: dataDir,
    DB_PATH: path.join(dataDir, "concord.db"),
    ...extraEnv,
  };
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete env[k];
  const child = spawn(process.execPath, ["server.js"], { cwd: SERVER_DIR, env, stdio: ["ignore", "pipe", "pipe"] });
  armOrphanGuard(child, null);
  let out = "";
  child.stdout.on("data", (b) => { out += b; });
  child.stderr.on("data", (b) => { out += b; });
  const exited = new Promise((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })));
  return { child, exited, output: () => out };
}

test("an uncaught exception at boot shuts down gracefully and exits 1", { timeout: 240_000 }, async () => {
  const { exited, output } = boot({ FRONTEND_URL: undefined, NEXT_PUBLIC_FRONTEND_URL: undefined, CONCORD_FRONTEND_URL: undefined });
  const { code } = await exited;
  assert.match(output(), /"event":"uncaught_exception"/, "the boot crash happened");
  assert.match(output(), /"event":"shutdown_complete"/, "it went through the graceful path");
  assert.equal(code, 1, "a crash-started shutdown exits non-zero");
});

/** A migrated database, so servers opened on it go straight to making the first account. */
async function migratedDb() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "first-account-"));
  dirs.push(dir);
  const file = path.join(dir, "concord.db");
  const db = new Database(file);
  await runMigrations(db);
  return { db, env: { NODE_ENV: "test", DATA_DIR: dir, DB_PATH: file } };
}
const seen = (server, text) => new Promise((resolve) => {
  const poll = setInterval(() => { if (server.output().includes(text)) { clearInterval(poll); resolve(true); } }, 100);
  server.exited.then(() => { clearInterval(poll); resolve(server.output().includes(text)); });
});

test("two servers starting on one new database both start, with one owner account", { timeout: 240_000 }, async () => {
  const { db, env } = await migratedDb();
  const servers = [boot(env), boot(env)];
  try {
    assert.deepEqual(await Promise.all(servers.map((s) => seen(s, "macro_registry_validated"))), [true, true]);
    for (const s of servers) assert.doesNotMatch(s.output(), /uncaught_exception/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM users WHERE username = 'admin'").get().n, 1);
  } finally {
    db.close();
    for (const s of servers) s.child.kill("SIGKILL");
    await Promise.all(servers.map((s) => s.exited));
  }
});

test("a crash too early for the graceful path still exits 1, outside production too", { timeout: 120_000 }, async () => {
  const { db, env } = await migratedDb();
  db.exec("CREATE TRIGGER no_accounts BEFORE INSERT ON users BEGIN SELECT RAISE(ABORT, 'no accounts today'); END");
  db.close();
  const { exited, output } = boot(env);
  const { code } = await exited;
  assert.match(output(), /no accounts today/);
  assert.equal(code, 1);
});
