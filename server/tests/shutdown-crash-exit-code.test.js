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
