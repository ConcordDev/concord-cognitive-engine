// Air-gap boot walk: spawn the real server with CONCORD_AIRGAP=1 and an
// attempt recorder (tests/preload/airgap-attempt-recorder.mjs, building on
// the no-egress preload's host rules) that logs every fetch/TCP/DNS attempt
// toward a non-local host without blocking it. Exercise core local routes
// — health, status, MCP discovery + call, a math lens action, receipt
// keys + verify — then assert the attempt log is empty: the guard, the
// job auto-disable, and the feature refusals must keep egress at zero,
// not merely fail after dialling.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_JS = path.join(__dirname, "..", "server.js");
const SERVER_CWD = path.join(__dirname, "..");
const RECORDER = path.join(__dirname, "preload", "airgap-attempt-recorder.mjs");

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

describe("air-gap boot (CONCORD_AIRGAP=1, zero egress)", () => {
  let child;
  let base;
  let dataDir;
  let attemptLog;
  let bootOutput = "";

  before(async () => {
    const port = await getFreePort();
    base = `http://127.0.0.1:${port}`;
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "concord-airgap-boot-"));
    attemptLog = path.join(dataDir, "egress-attempts.log");
    fs.writeFileSync(attemptLog, "");
    const env = {
      ...process.env,
      PORT: String(port),
      NODE_ENV: "e2e-test",
      AUTH_MODE: "public",
      CONCORD_NO_LISTEN: "false",
      CONCORD_AIRGAP: "1",
      AIRGAP_ATTEMPT_LOG: attemptLog,
      DATA_DIR: dataDir,
      DB_PATH: path.join(dataDir, "concord.db"),
      STATE_PATH: path.join(dataDir, "concord_state.json"),
      CONCORD_MODELS_DIR: path.join(dataDir, "models"),
      CONCORD_LOAD_SHED_ENABLED: "0",
      JWT_SECRET: "airgap-boot-test-secret-not-real",
      LOG_LEVEL: "info",
      LOG_FORMAT: "json",
    };
    // Cloud keys present on purpose: air-gap must refuse despite them.
    env.OPENAI_API_KEY = "sk-test-not-real";
    env.STRIPE_SECRET_KEY = "sk_test_notrealnotrealnotreal";
    // Channel/push credentials present on purpose: https.request channels
    // and web-push must stay gated at startup and on send (audit D3).
    env.DISCORD_BOT_TOKEN = "test-discord-token";
    env.DISCORD_WEBHOOK_URL = "https://discord.com/api/webhooks/1/test";
    env.TELEGRAM_BOT_TOKEN = "test-telegram-token";
    env.SENDGRID_API_KEY = "test-sendgrid-key";
    env.VAPID_PUBLIC_KEY = "test-vapid-public";
    env.VAPID_PRIVATE_KEY = "test-vapid-private";
    // Audit-2 M1–M3 + census keys present on purpose: transactional
    // SMTP, Signal/iMessage bridges, Sentry, TURN, alert webhook and
    // external Redis must all stay gated at startup and on exercise.
    env.SMTP_HOST = "smtp.example.com";
    env.SMTP_PORT = "587";
    env.SMTP_USER = "test-smtp-user";
    env.SMTP_PASS = "test-smtp-pass";
    env.SIGNAL_CLI_URL = "http://127.0.0.1:9";
    env.SIGNAL_PHONE_NUMBER = "+15550000000";
    env.IMESSAGE_BRIDGE_URL = "http://127.0.0.1:9";
    env.IMESSAGE_BRIDGE_PASSWORD = "test-bridge-password";
    env.SENTRY_DSN = "https://0123456789abcdef@o0.ingest.sentry.io/0";
    env.CF_TURN_KEY_ID = "test-turn-key";
    env.CF_TURN_KEY_API_TOKEN = "test-turn-token";
    env.ALERT_WEBHOOK_URL = "https://hooks.slack.com/services/T000/B000/test";
    env.REDIS_URL = "redis://198.51.100.7:6379";
    env.POSTGRES_URL = "postgres://concord:test@198.51.100.7:5432/concord";
    env.FEDERATION_ENABLED = "true";
    env.COMPUTER_USE_ENABLED = "true";
    child = spawn(process.execPath, ["--import", RECORDER, SERVER_JS], {
      env,
      cwd: SERVER_CWD,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const onData = (buf) => { bootOutput += buf.toString(); };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    const deadline = Date.now() + 120_000;
    for (;;) {
      if (child.exitCode !== null) {
        throw new Error(`server exited during boot (${child.exitCode}):\n${bootOutput.slice(-4000)}`);
      }
      try {
        const res = await fetch(`${base}/health`);
        if (res.ok) break;
      } catch { /* not up yet */ }
      if (Date.now() > deadline) {
        throw new Error(`server did not become healthy in 120s:\n${bootOutput.slice(-4000)}`);
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  }, { timeout: 180_000 });

  after(async () => {
    if (child && child.exitCode === null) {
      child.kill("SIGTERM");
      await Promise.race([
        new Promise((r) => child.once("exit", r)),
        new Promise((r) => setTimeout(r, 10_000)),
      ]);
      if (child.exitCode === null) child.kill("SIGKILL");
    }
    if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it("boot applied the airgapped deployment profile", () => {
    assert.match(bootOutput, /airgap.*zero-egress guard installed/i);
    assert.match(bootOutput, /deployment_profile_applied/);
    assert.match(bootOutput, /"profile":"airgapped"|profile: 'airgapped'|"profile": "airgapped"/);
  });

  it("core local routes answer offline", async () => {
    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);
    const status = await fetch(`${base}/api/status`);
    assert.ok(status.status < 500, `/api/status ${status.status}`);
  });

  it("MCP discovery and an anonymous MCP call work locally", async () => {
    const tools = await fetch(`${base}/mcp/tools`);
    assert.equal(tools.status, 200);
    const body = await tools.json();
    assert.equal(body.ok, true);
    assert.ok(Array.isArray(body.tools) && body.tools.length > 0);
    const call = await fetch(`${base}/mcp/call`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tool: "lens_list", args: {} }),
    });
    assert.ok(call.status < 500, `/mcp/call ${call.status}`);
  });

  it("math lens action computes locally with exact stats", async () => {
    const res = await fetch(`${base}/api/lens/run`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        domain: "math",
        name: "statisticalAnalysis",
        input: { values: [2, 4, 4, 4, 5, 5, 7, 9] },
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    const result = body.result?.result ?? body.result ?? body;
    assert.equal(result.mean, 5);
    assert.equal(result.n, 8);
  });

  it("receipt keys serve and a bogus receipt verifies as invalid, locally", async () => {
    const keys = await fetch(`${base}/api/receipts/keys`);
    assert.equal(keys.status, 200);
    const verify = await fetch(`${base}/api/receipts/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ receipt: { bogus: true } }),
    });
    assert.ok(verify.status < 500, `/api/receipts/verify ${verify.status}`);
    const verdict = await verify.json();
    assert.equal(verdict.valid, false);
  });

  it("SMTP/browser/ICE/Sentry surfaces refuse offline on exercise (audit-2 R5)", async () => {
    // Sentry init skipped despite a DSN (its transport would egress).
    assert.match(bootOutput, /\[Sentry\] Skipped under air-gap/);
    assert.doesNotMatch(bootOutput, /Backend error monitoring initialized/);

    // ICE endpoint serves no public STUN/TURN offline.
    const ice = await fetch(`${base}/api/webrtc/ice-servers`);
    assert.equal(ice.status, 200);
    const iceBody = await ice.json();
    assert.deepEqual(iceBody.iceServers, []);

    // Browser engine route refuses an external URL structured offline.
    const browse = await fetch(`${base}/api/browser/fetch`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: "https://example.com/" }),
    });
    const browseBody = await browse.json().catch(() => ({}));
    assert.notEqual(browse.status, 200, `browser fetch must refuse offline: ${JSON.stringify(browseBody)}`);
    assert.match(JSON.stringify(browseBody), /airgap_offline/);

    // Transactional SMTP: register + password-reset exercise the send
    // path; the service must read unconfigured and dial nothing (the
    // attempt log assertion below catches any SMTP DNS/TCP).
    const email = `airgap-boot-${Date.now()}@example.com`;
    await fetch(`${base}/api/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: `airgapboot${Date.now()}`, email, password: "airgap-boot-password-1" }),
    }).catch(() => {});
    const forgot = await fetch(`${base}/api/auth/forgot-password`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email }),
    });
    assert.ok(forgot.status < 500, `/api/auth/forgot-password ${forgot.status}`);
    const forgotBody = await forgot.json();
    assert.equal(forgotBody.emailConfigured, false, "SMTP must read unconfigured offline");
  });

  it("no outbound non-local attempt was made during boot or the walk", async () => {
    // Staggered settle: boot timers fire at several offsets (heartbeat,
    // feed manager, corpus ingest, entity exploration...). Poll the
    // attempt log across a longer window instead of one 3s sleep, so a
    // late timer cannot slip past the assertion (audit D9).
    const settleMs = Number(process.env.AIRGAP_BOOT_SETTLE_MS) || 15_000;
    const deadline = Date.now() + settleMs;
    for (;;) {
      const attempts = fs.readFileSync(attemptLog, "utf8").trim();
      assert.equal(attempts, "", `egress attempts recorded:\n${attempts}`);
      if (Date.now() >= deadline) break;
      await new Promise((r) => setTimeout(r, 2500));
    }
  }, { timeout: 60_000 });
});
