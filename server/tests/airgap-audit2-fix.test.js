// Audit-2 send-back pins (M1–M4 + residuals R1–R5) plus the census
// finds from the fix pass
// (Sentry, TURN/STUN, remote-DB dial, Redis, worker fetch guard,
// error-alert webhook). Each test was red at head 6f38567a4.
// (M4/R4 frontend pins live in concord-frontend/tests/airgap-frontend.test.ts.)
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const auditDir = fs.mkdtempSync(path.join(os.tmpdir(), "concord-airgap-audit2-"));
process.env.AUDIT_LOG_DIR = auditDir;
// Modules that capture config at import time — set before dynamic import.
process.env.SIGNAL_CLI_URL = "http://127.0.0.1:9";
process.env.SIGNAL_PHONE_NUMBER = "+15550000000";
process.env.IMESSAGE_BRIDGE_URL = "http://127.0.0.1:9";
process.env.IMESSAGE_BRIDGE_PASSWORD = "test-bridge-password";
process.env.COMPUTER_USE_ENABLED = "true";
process.env.CF_TURN_KEY_ID = "test-turn-key";
process.env.CF_TURN_KEY_API_TOKEN = "test-turn-token";
process.env.ALERT_WEBHOOK_URL = "https://hooks.slack.com/services/T000/B000/test";
process.env.REDIS_URL = "redis://198.51.100.7:6379";
// Never let a pre-fix browser-engine pin launch a real Chromium: point
// Playwright at an empty browsers dir so a launch attempt fails fast
// (and, post-fix, the gate refuses before any launch is attempted).
process.env.PLAYWRIGHT_BROWSERS_PATH = fs.mkdtempSync(path.join(os.tmpdir(), "concord-no-browsers-"));

const savedEnv = { ...process.env };
const realFetch = globalThis.fetch;
let fetchCalls = [];
function stubFetch(handler) {
  fetchCalls = [];
  globalThis.fetch = async (input, init) => {
    fetchCalls.push(String(typeof input === "string" ? input : input?.url || input));
    if (handler) return handler(input, init);
    return new Response(JSON.stringify({ ok: true, timestamp: 1, data: { guid: "g1" } }), {
      status: 200, headers: { "content-type": "application/json" },
    });
  };
}
function setAirgap(on) {
  if (on) process.env.CONCORD_AIRGAP = "1";
  else delete process.env.CONCORD_AIRGAP;
}
const isOffline = (r) => r && r.ok === false && r.error === "airgap_offline" && r.offline === true;

after(() => {
  globalThis.fetch = realFetch;
  for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k];
  Object.assign(process.env, savedEnv);
  fs.rmSync(auditDir, { recursive: true, force: true });
});

function runChild(script, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
      env: { ...process.env, ...env },
      cwd: path.join(__dirname, ".."),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (b) => { out += b; });
    child.stderr.on("data", (b) => { err += b; });
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error(`child timeout: ${err}`)); }, 30_000);
    child.on("exit", (code) => { clearTimeout(timer); resolve({ code, out, err }); });
  });
}

describe("M1 transactional SMTP (nodemailer) gated under air-gap", () => {
  it("emailConfigured/status false and sendEmail refuses structured, zero SMTP connections", { timeout: 40_000 }, async () => {
    // Minimal SMTP listener standing in for the relay: pre-fix the
    // transporter connects, verifies and delivers MAIL/RCPT/DATA here.
    let connections = 0;
    const delivered = [];
    const server = net.createServer((socket) => {
      connections++;
      socket.write("220 relay.test ESMTP\r\n");
      let inData = false;
      socket.on("data", (buf) => {
        for (const line of buf.toString().split("\r\n")) {
          if (!line) continue;
          if (inData) {
            if (line === ".") { inData = false; socket.write("250 queued\r\n"); }
            continue;
          }
          const cmd = line.split(" ")[0].toUpperCase();
          if (cmd === "EHLO" || cmd === "HELO") socket.write("250 relay.test\r\n");
          else if (cmd === "MAIL" || cmd === "RCPT") { delivered.push(line); socket.write("250 ok\r\n"); }
          else if (cmd === "DATA") { inData = true; socket.write("354 go\r\n"); }
          else if (cmd === "QUIT") { socket.write("221 bye\r\n"); socket.end(); }
          else socket.write("250 ok\r\n");
        }
      });
      socket.on("error", () => {});
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const port = server.address().port;
    try {
      const svcUrl = pathToFileURL(path.join(__dirname, "..", "lib", "email-service.js")).href;
      const script = `
        const svc = await import(${JSON.stringify(svcUrl)});
        const configured = svc.emailConfigured();
        const status = svc.getEmailServiceStatus();
        const send = await svc.sendEmail({ to: "a@b.c", subject: "hi", text: "hello" });
        const reset = await svc.sendPasswordResetEmail("u1", "a@b.c", "ada");
        console.log(JSON.stringify({ configured, statusConfigured: status.configured, send, resetOk: reset.ok, resetError: reset.error }));
        process.exit(0);
      `;
      const { code, out, err } = await runChild(script, {
        CONCORD_AIRGAP: "1",
        SMTP_HOST: "127.0.0.1",
        SMTP_PORT: String(port),
        SMTP_USER: "",
        SMTP_PASS: "",
      });
      assert.equal(code, 0, err);
      const r = JSON.parse(out.trim().split("\n").pop());
      assert.equal(r.configured, false, "emailConfigured() must read false offline");
      assert.equal(r.statusConfigured, false, "status.configured must read false offline");
      assert.ok(isOffline(r.send), `sendEmail structured offline, got ${JSON.stringify(r.send)}`);
      assert.equal(r.resetOk, false);
      assert.equal(r.resetError, "airgap_offline");
      assert.equal(connections, 0, "no SMTP connection may be opened offline");
      assert.deepEqual(delivered, []);
    } finally {
      server.close();
    }
  });
});

describe("M2 Playwright browser engine + callers gated under air-gap", () => {
  function fakeBrowser(calls) {
    const routes = [];
    const page = {
      goto: async (url) => { calls.goto.push(url); },
      waitForSelector: async () => {},
      content: async () => "<html><title>t</title><body>local page</body></html>",
      title: async () => "t",
      evaluate: async () => "local page",
      screenshot: async () => Buffer.from("png"),
      $$eval: async () => [],
      setDefaultTimeout: () => {},
      url: () => calls.goto[calls.goto.length - 1] || "about:blank",
      context: () => ({ close: async () => {} }),
    };
    const browser = {
      isConnected: () => true,
      newContext: async () => {
        calls.contexts++;
        return {
          route: async (pattern, handler) => { routes.push({ pattern, handler }); },
          // The URL guard fails closed without websocket interception.
          routeWebSocket: async () => {},
          newPage: async () => page,
          close: async () => {},
        };
      },
      close: async () => {},
    };
    return { browser, routes, page };
  }

  it("engine refuses external URLs before launch on every method; local still renders", { timeout: 40_000 }, async () => {
    setAirgap(true);
    const eng = await import("../lib/browser-engine.js");
    const calls = { launch: 0, goto: [], contexts: 0 };
    const { browser, routes } = fakeBrowser(calls);
    eng.__setEnsureBrowserForTests(async () => { calls.launch++; return browser; });
    try {
      const ext = "https://example.com/secret?x=1";
      for (const [name, run] of [
        ["fetchRenderedPage", () => eng.browserEngine.fetchRenderedPage(ext, { timeout: 1000 })],
        ["screenshot", () => eng.browserEngine.screenshot(ext, { timeout: 1000 })],
        ["extractData", () => eng.browserEngine.extractData(ext, { h: "h1" }, { timeout: 1000 })],
        ["fillForm", () => eng.browserEngine.fillForm(ext, [{ selector: "#a", value: "v" }], { timeout: 1000 })],
        ["scrollAndCapture", () => eng.browserEngine.scrollAndCapture(ext, { timeout: 1000 })],
        ["fetchHtmlFallback", () => eng.fetchHtmlFallback(ext, { timeout: 1000 })],
      ]) {
        const r = await run();
        assert.ok(isOffline(r), `${name} structured offline, got ${JSON.stringify(r).slice(0, 200)}`);
      }
      assert.equal(calls.launch, 0, "Chromium must not launch for an external URL offline");
      assert.deepEqual(calls.goto, []);

      // Local target still allowed, and the context route-intercepts
      // subresources so a local page cannot dial out (redirect/img/ws).
      const local = await eng.browserEngine.fetchRenderedPage("http://127.0.0.1:5050/health", { timeout: 1000 });
      assert.equal(local.ok, true, JSON.stringify(local).slice(0, 200));
      assert.deepEqual(calls.goto, ["http://127.0.0.1:5050/health"]);
      // Two "**/*" handlers: the SSRF URL guard first, the air-gap
      // interceptor registered last (Playwright runs it first). Probe
      // the air-gap one — it is the subresource egress check.
      const guard = routes.filter((r) => r.pattern === "**/*").pop();
      assert.ok(guard, "air-gap route interceptor registered on the context");
      const probe = async (url) => {
        const seen = { abort: 0, fallback: 0, continue: 0 };
        await guard.handler({
          request: () => ({ url: () => url }),
          abort: async () => { seen.abort++; },
          fallback: async () => { seen.fallback++; },
          continue: async () => { seen.continue++; },
        });
        return seen;
      };
      assert.equal((await probe("https://example.com/track.png")).abort, 1, "external subresource aborted");
      assert.equal((await probe("wss://example.com/socket")).abort, 1, "external websocket aborted");
      assert.equal((await probe("http://169.254.169.254/latest/meta-data/")).abort, 1, "metadata aborted");
      const localProbe = await probe("http://127.0.0.1:5050/app.js");
      assert.equal(localProbe.abort, 0, "local subresource allowed");
      assert.equal((await probe("data:image/png;base64,AAAA")).abort, 0, "data: allowed");

      // The allowance is explicit-loopback-under-air-gap only: LAN and
      // metadata targets stay blocked offline, and loopback itself is
      // SSRF-blocked again the moment air-gap is off.
      assert.equal(eng.checkFirstBrowserUrl("http://192.168.1.1/admin").ok, false, "LAN blocked offline");
      assert.equal(eng.checkFirstBrowserUrl("http://169.254.169.254/latest/meta-data/").ok, false, "metadata blocked offline");
      setAirgap(false);
      assert.equal(eng.checkFirstBrowserUrl("http://127.0.0.1:5050/health").ok, false, "loopback blocked without air-gap");
      assert.equal(eng.checkFirstBrowserUrl("http://localhost:5050/health").ok, false, "localhost blocked without air-gap");
    } finally {
      eng.__setEnsureBrowserForTests(null);
      setAirgap(false);
    }
  });

  it("computer-use navigate/screenshot refuse external URLs before launch", { timeout: 40_000 }, async () => {
    setAirgap(true);
    const cu = await import("../lib/tools/computer-use-tool.js");
    let launches = 0;
    const gotos = [];
    cu._setComputerUsePlaywrightForTests({
      chromium: {
        launch: async () => {
          launches++;
          const page = {
            goto: async (url) => { gotos.push(url); },
            title: async () => "t",
            url: () => gotos[gotos.length - 1] || "about:blank",
            screenshot: async () => Buffer.from("png"),
            isClosed: () => false,
          };
          return {
            isConnected: () => true,
            on: () => {},
            newContext: async () => ({ route: async () => {}, newPage: async () => page }),
            close: async () => {},
          };
        },
      },
    });
    try {
      for (const args of [
        { action: "navigate", url: "https://example.com/" },
        { action: "screenshot", url: "https://example.com/" },
      ]) {
        const r = JSON.parse(await cu.executeComputerUse({ args }, { userId: "audit2" }));
        assert.ok(isOffline(r), `computer-use ${args.action} structured offline, got ${JSON.stringify(r)}`);
      }
      assert.equal(launches, 0, "Chromium must not launch for an external URL offline");
      assert.deepEqual(gotos, []);
    } finally {
      cu._setComputerUsePlaywrightForTests(null);
      await cu.closeAllComputerUseSessions();
      setAirgap(false);
    }
  });

  it("chat browse_url/browser_act surface the offline refusal, not ok:true", { timeout: 40_000 }, async () => {
    setAirgap(true);
    const { executeToolCall } = await import("../lib/chat-agent.js");
    try {
      const browse = await executeToolCall({}, async () => ({}), new Map(), {
        tool: "browse_url", params: { url: "https://example.com/" },
      });
      assert.equal(browse.ok, false);
      assert.equal(browse.error, "airgap_offline", JSON.stringify(browse).slice(0, 200));
      assert.equal(browse.offline, true);
      const act = await executeToolCall({}, async () => ({}), new Map(), {
        tool: "browser_act",
        params: { url: "https://example.com/", actions: [{ kind: "fill", selector: "#a", value: "v" }] },
      });
      assert.equal(act.ok, false);
      assert.equal(act.error, "airgap_offline", JSON.stringify(act).slice(0, 200));
      assert.equal(act.offline, true);
    } finally {
      setAirgap(false);
    }
  });
});

describe("M3 Signal / iMessage bridge adapters gated under air-gap", () => {
  it("isConfigured false, send structured offline, poll empty, zero bridge fetch", async () => {
    setAirgap(true);
    stubFetch(async () => new Response(JSON.stringify([{ envelope: {} }]), {
      status: 200, headers: { "content-type": "application/json" },
    }));
    try {
      const signal = await import("../lib/messaging/adapters/signal.js");
      assert.equal(signal.isConfigured(), false);
      assert.equal(signal.verifyIncoming({}), false);
      assert.ok(isOffline(await signal.sendMessage("+15550000001", "hi")));
      assert.deepEqual(await signal.pollMessages(), []);
      const imessage = await import("../lib/messaging/adapters/imessage.js");
      assert.equal(imessage.isConfigured(), false);
      assert.equal(imessage.verifyIncoming({ headers: { "x-bluebubbles-password": "test-bridge-password" } }), false);
      assert.ok(isOffline(await imessage.sendMessage("chat-guid", "hi")));
      assert.equal(fetchCalls.length, 0, `no bridge fetch: ${fetchCalls.join(",")}`);
    } finally {
      globalThis.fetch = realFetch;
      setAirgap(false);
    }
  });
});

describe("R1 IPv6 metadata raw-string variants classify as metadata", () => {
  it("canonicalizes IPv6 groups in the server classifier", async () => {
    const { isMetadataHost, isLocalOrInternalHost } = await import("../lib/airgap.js");
    for (const h of [
      "fd00:ec2::254", "fd00:0ec2::254", "fd00:ec2::0254",
      "fd00:ec2:0:0:0:0:0:254", "fd00:0ec2:0000:0000:0000:0000:0000:0254",
      "::ffff:a9fe:a9fe", "::ffff:0:a9fe:a9fe", "0:0:0:0:0:ffff:a9fe:a9fe",
      "::ffff:169.254.169.254", "::ffff:0:169.254.169.254",
    ]) {
      assert.equal(isMetadataHost(h), true, h);
      assert.equal(isLocalOrInternalHost(h), false, h);
    }
    // Canonicalization must not break genuinely local IPv6 spellings.
    for (const h of ["::1", "0:0:0:0:0:0:0:1", "fd00:0001::1", "fe80:0:0:0::1", "::ffff:0:7f00:1", "::ffff:127.0.0.1"]) {
      assert.equal(isLocalOrInternalHost(h), true, h);
    }
    assert.equal(isLocalOrInternalHost("2606:4700::6810:85e5"), false);
  });

  it("recorder oracle shares no IPv6 blind spot", { timeout: 40_000 }, async () => {
    const log = path.join(auditDir, "recorder-r1.log");
    fs.writeFileSync(log, "");
    const recorder = path.join(__dirname, "preload", "airgap-attempt-recorder.mjs");
    const script = `
      import dns from "node:dns";
      for (const h of ["fd00:0ec2::254", "::ffff:0:a9fe:a9fe"]) {
        await new Promise((r) => dns.lookup(h, () => r()));
      }
    `;
    const child = spawn(process.execPath, ["--import", recorder, "--input-type=module", "-e", script], {
      env: { ...process.env, AIRGAP_ATTEMPT_LOG: log },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const code = await new Promise((r) => child.on("exit", r));
    assert.equal(code, 0);
    const lines = fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean);
    assert.equal(lines.length, 2, `both metadata spellings recorded: ${lines.join(" | ")}`);
  });
});

describe("R2 cross-origin redirect strips credential headers", () => {
  it("x-api-key and friends never cross an origin boundary; same-origin keeps them", { timeout: 40_000 }, async () => {
    setAirgap(true);
    const seen = [];
    const target = http.createServer((req, res) => {
      seen.push({ url: req.url, headers: req.headers });
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("ok");
    });
    await new Promise((r) => target.listen(0, "127.0.0.1", r));
    const targetPort = target.address().port;
    const source = http.createServer((req, res) => {
      if (req.url === "/landing") {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end("ok");
        return;
      }
      if (req.url === "/cross") {
        res.writeHead(302, { location: `http://127.0.0.1:${targetPort}/landing` });
      } else {
        res.writeHead(302, { location: "/landing" });
      }
      res.end();
    });
    await new Promise((r) => source.listen(0, "127.0.0.1", r));
    const sourcePort = source.address().port;
    try {
      const { guardedFetch } = await import("../lib/airgap.js");
      const headers = {
        authorization: "Bearer secret",
        cookie: "session=secret",
        "x-api-key": "secret-key",
        "api-key": "secret-key-2",
        "x-auth-token": "secret-token",
        "x-access-token": "secret-access",
      };
      const cross = await guardedFetch(`http://127.0.0.1:${sourcePort}/cross`, { headers });
      assert.equal(cross.status, 200);
      await cross.text();
      const landed = seen.find((s) => s.url === "/landing");
      assert.ok(landed);
      for (const h of Object.keys(headers)) {
        assert.equal(landed.headers[h], undefined, `${h} must be stripped cross-origin`);
      }
      seen.length = 0;
      const same = await guardedFetch(`http://127.0.0.1:${sourcePort}/same`, { headers });
      assert.equal(same.status, 200);
      await same.text();
      // Same-origin landing is served by `source`, not recorded in `seen`;
      // re-request through target as its own origin to observe retention.
      const direct = await guardedFetch(`http://127.0.0.1:${targetPort}/landing`, { headers });
      assert.equal(direct.status, 200);
      await direct.text();
      assert.equal(seen[0].headers["x-api-key"], "secret-key");
    } finally {
      source.close();
      target.close();
      setAirgap(false);
    }
  });
});

describe("R3 audit lock ownership, stale race, timeout degradation", () => {
  it("release never unlinks another owner's lock; stale dead-owner lock is stolen", { timeout: 40_000 }, async () => {
    const audit = await import("../lib/audit-logger.js");
    const seam = audit.__lockInternalsForTests;
    assert.ok(seam, "lock internals seam exported for the ownership pin");
    const held = seam.acquireLock();
    try {
      // Simulate: our lock was stolen and a fresh owner now holds it.
      fs.writeFileSync(seam.LOCK_FILE, "999999:someone-elses-token");
    } finally {
      seam.releaseLock(held);
    }
    assert.equal(
      fs.readFileSync(seam.LOCK_FILE, "utf8"), "999999:someone-elses-token",
      "release must not delete a lock it no longer owns",
    );
    fs.unlinkSync(seam.LOCK_FILE);

    // Stale lock from a dead pid: stolen, append proceeds, chain intact.
    fs.writeFileSync(seam.LOCK_FILE, "999999:dead-owner-token");
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(seam.LOCK_FILE, old, old);
    const entry = audit.logAudit("audit2", "test.stale-steal", "target", {});
    assert.ok(entry.hash, "append after stale steal is chained");
    assert.equal(fs.existsSync(seam.LOCK_FILE), false, "lock released after append");
  });

  it("lock timeout degrades explicitly instead of throwing into the caller", { timeout: 40_000 }, async () => {
    const audit = await import("../lib/audit-logger.js");
    const seam = audit.__lockInternalsForTests;
    assert.ok(seam, "lock internals seam exported for the timeout pin");
    // Fresh lock held by a live pid (us): must not be stolen, and the
    // writer must surface a degraded entry rather than throw after 10s.
    fs.writeFileSync(seam.LOCK_FILE, `${process.pid}:live-owner-token`);
    process.env.AUDIT_LOCK_TIMEOUT_MS = "300";
    try {
      const entry = audit.logAudit("audit2", "test.lock-timeout", "target", {});
      assert.equal(entry.persisted, false);
      assert.equal(entry.degraded, "audit_lock_timeout");
      assert.equal(
        fs.readFileSync(seam.LOCK_FILE, "utf8"), `${process.pid}:live-owner-token`,
        "fresh live lock is never stolen or deleted",
      );
      const head = audit.getAuditChainHead();
      assert.ok(Number.isInteger(head.seq), "chain head still answers under lock contention");
    } finally {
      delete process.env.AUDIT_LOCK_TIMEOUT_MS;
      try { fs.unlinkSync(seam.LOCK_FILE); } catch { /* already gone */ }
    }
  });
});

describe("census finds gated (Sentry/TURN/DB-dial/Redis/workers/alert webhook)", () => {
  it("cloudflare TURN minting refuses offline; error-alert webhook refuses offline", async () => {
    setAirgap(true);
    stubFetch();
    try {
      const turn = await import("../lib/cloudflare-turn.js");
      assert.equal(turn.isConfigured(), false);
      assert.equal(await turn.mintIceServers({ ttl: 3600 }), null);
      const alerting = await import("../lib/error-alerting.js");
      const r = await alerting.sendAlert({ title: "t", message: "m" });
      assert.ok(isOffline(r), `sendAlert structured offline, got ${JSON.stringify(r)}`);
      assert.equal(fetchCalls.length, 0, `no TURN/webhook fetch: ${fetchCalls.join(",")}`);
    } finally {
      globalThis.fetch = realFetch;
      setAirgap(false);
    }
  });

  it("remote database dial refuses offline before DNS", async () => {
    setAirgap(true);
    try {
      const { validateDbTarget } = await import("../lib/ssrf-guard.js");
      let lookups = 0;
      const r = await validateDbTarget("db.example.com", 5432, {
        lookup: async () => { lookups++; return [{ address: "93.184.216.34", family: 4 }]; },
      });
      assert.equal(r.ok, false);
      assert.equal(r.code, "airgap_offline");
      assert.equal(lookups, 0, "no DNS for a remote DB target offline");
      const literal = await validateDbTarget("93.184.216.34", 5432);
      assert.equal(literal.ok, false);
      assert.equal(literal.code, "airgap_offline");
    } finally {
      setAirgap(false);
    }
  });

  it("external Redis refuses offline and stays in local mode", async () => {
    setAirgap(true);
    try {
      const redis = await import("../lib/redis-adapter.js");
      const r = await redis.initRedis();
      assert.equal(r.connected, false);
      assert.equal(r.mode, "local");
      assert.equal(r.reason, "airgap_offline");
    } finally {
      setAirgap(false);
    }
  });

  it("worker-thread fetch guard refuses external fetch before the transport", { timeout: 40_000 }, async () => {
    const installUrl = pathToFileURL(path.join(__dirname, "..", "lib", "ollama-request-guard-install.js")).href;
    const script = `
      let transportCalls = 0;
      globalThis.fetch = async () => { transportCalls++; return new Response("ok"); };
      await import(${JSON.stringify(installUrl)});
      let outcome;
      try {
        await fetch("https://example.com/secret");
        outcome = "dialled";
      } catch (err) {
        outcome = err.code || err.message;
      }
      console.log(JSON.stringify({ outcome, transportCalls }));
    `;
    const { code, out, err } = await runChild(script, { CONCORD_AIRGAP: "1" });
    assert.equal(code, 0, err);
    const r = JSON.parse(out.trim().split("\n").pop());
    assert.equal(r.outcome, "airgap_offline");
    assert.equal(r.transportCalls, 0);
  });

  it("server Sentry init is skipped under air-gap (source pin; boot walk proves it live)", () => {
    const src = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
    const sentryAt = src.indexOf("SENTRY_DSN");
    assert.ok(sentryAt > 0);
    const window = src.slice(Math.max(0, sentryAt - 600), sentryAt + 200);
    assert.match(window, /air-?gap/i, "Sentry init must be air-gap gated");
    // Every native-socket infra dial in server.js (2x socket.io Redis
    // adapter, initRedis, initPostgres) goes through the air-gap infra
    // check, and the federation relay refuses offline (boot walk
    // exercises these with external REDIS_URL/POSTGRES_URL present).
    assert.ok((src.match(/_airgapInfraUrlAllowed/g) || []).length >= 5,
      "all server.js Redis/Postgres dial sites are air-gap gated");
    assert.match(src, /startChicken3Federation[\s\S]{0,400}airgap_offline/);
  });
});
