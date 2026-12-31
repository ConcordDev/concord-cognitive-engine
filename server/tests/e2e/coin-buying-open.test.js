// The buy form opens on this server's word alone, so the real config route has
// to agree with what checkout will do. Test key only; Stripe is never reached.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { armOrphanGuard } from "../lib/e2e-orphan-guard.js";

const SERVER_CWD = join(dirname(fileURLToPath(import.meta.url)), "../..");

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}

async function startServer(dataDir, extra) {
  const port = await freePort();
  const env = {
    ...process.env, PORT: String(port), NODE_ENV: "e2e-test", CONCORD_NO_LISTEN: "false", AUTH_MODE: "hybrid",
    CONCORD_LOAD_SHED_ENABLED: "0", CONCORD_ENFORCE_CSRF: "true", DATA_DIR: dataDir,
    LOG_LEVEL: "info", LOG_FORMAT: "json", OPENAI_API_KEY: "", ANTHROPIC_API_KEY: "", ...extra,
  };
  // The child derives its own database from DATA_DIR; the preload's absolute paths would win over it.
  delete env.DB_PATH;
  delete env.STATE_PATH;
  delete env.CONCORD_DISABLE_CSRF;
  delete env.CONCORD_RATE_LIMIT_BYPASS;
  const child = spawn(process.execPath, ["server.js"], { env, cwd: SERVER_CWD, stdio: "ignore" });
  armOrphanGuard(child, dataDir);
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited early (${child.exitCode})`);
    try { if ((await fetch(`${base}/health`)).status < 500) return { child, base }; } catch { /* not listening yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  child.kill("SIGKILL");
  throw new Error("server did not become ready");
}

async function stopServer(child) {
  if (!child || child.exitCode !== null) return;
  const gone = new Promise((r) => child.once("exit", r));
  child.kill("SIGTERM");
  const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
  await gone;
  clearTimeout(timer);
}

const KEY = { STRIPE_SECRET_KEY: `sk_test_${"x".repeat(24)}` };

async function withServer(extra, fn) {
  const dataDir = mkdtempSync(join(tmpdir(), "concord-e2e-buy-"));
  let child;
  try {
    const started = await startServer(dataDir, extra);
    child = started.child;
    await fn(started.base);
  } finally {
    await stopServer(child);
    rmSync(dataDir, { recursive: true, force: true });
  }
}

async function buyer(base) {
  const username = `buyer${Date.now()}`;
  const reg = await fetch(`${base}/api/auth/register`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, email: `${username}@example.com`, password: "CorrectHorseBattery9!", dateOfBirth: "1990-01-01", _t: Date.now() - 5000 }),
  });
  assert.equal(reg.status, 201);
  return { "Content-Type": "application/json", Authorization: `Bearer ${(await reg.json()).token}` };
}

async function config(base, headers) {
  const res = await fetch(`${base}/api/economic/config`, { headers });
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  return body;
}

describe("E2E - coin buying opens only when checkout would accept it", { timeout: 280000 }, () => {
  it("a Stripe key with money off keeps the form closed and checkout refusing", () => withServer({ ...KEY, CONCORD_MONEY_LIVE: "" }, async (base) => {
    const headers = await buyer(base);
    const body = await config(base, headers);
    assert.equal(body.stripeEnabled, true);
    assert.equal(body.purchasesOpen, false);
    assert.equal(typeof body.fees.tokenPurchase, "number");
    assert.equal("tokenPackages" in body, false, "coins sell at one price; there is no package list");
    const buy = await fetch(`${base}/api/economy/buy/checkout`, {
      method: "POST", headers,
      body: JSON.stringify({ tokens: 10 }),
    });
    const refused = await buy.json();
    assert.equal(refused.ok, false);
    assert.equal(refused.error, "money_off", JSON.stringify(refused));
  }));

  it("opens with both on, and stays closed with no key", async () => {
    await withServer({ ...KEY, CONCORD_MONEY_LIVE: "1" }, async (base) => assert.equal((await config(base, await buyer(base))).purchasesOpen, true));
    await withServer({ STRIPE_SECRET_KEY: "", CONCORD_MONEY_LIVE: "1" }, async (base) => assert.equal((await config(base, await buyer(base))).purchasesOpen, false));
  });
});
