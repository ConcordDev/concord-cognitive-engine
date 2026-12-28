// Audit-1 send-back pins (D1–D9).
// Each test was red at head 1af388e65e: economy/domain Stripe bypass,
// redirect bypass, https.request channels + push, over-allow classifier,
// BYO exemption scope, audit-chain disk/truncation/fork, k8s DNS scope,
// boot recorder oracle coverage. (D7 frontend pins live in
// concord-frontend/tests/airgap-frontend.test.ts.)
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import https from "node:https";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const auditDir = fs.mkdtempSync(path.join(os.tmpdir(), "concord-airgap-auditfix-"));
process.env.AUDIT_LOG_DIR = auditDir;
// Channel modules read tokens at import time — set before dynamic import.
process.env.DISCORD_BOT_TOKEN = "test-discord-token";
process.env.DISCORD_WEBHOOK_URL = "https://discord.com/api/webhooks/1/test";
process.env.TELEGRAM_BOT_TOKEN = "test-telegram-token";
process.env.SENDGRID_API_KEY = "test-sendgrid-key";
process.env.CONCORD_SERVICES_PAYMENTS = "on";

const savedEnv = { ...process.env };
const realFetch = globalThis.fetch;
let fetchCalls = [];
function stubFetch(handler) {
  fetchCalls = [];
  globalThis.fetch = async (input, init) => {
    fetchCalls.push(String(typeof input === "string" ? input : input?.url || input));
    if (handler) return handler(input, init);
    return new Response(JSON.stringify({ ok: true }), {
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

describe("D1 economy + domain Stripe gated under air-gap", () => {
  it("economy/stripe.js stripeEnabled/getStripe refuse identically to lib/stripe.js", async () => {
    process.env.STRIPE_SECRET_KEY = "sk_test_notrealnotrealnotreal";
    setAirgap(true);
    stubFetch();
    const econ = await import("../economy/stripe.js");
    assert.equal(econ.stripeEnabled(), false);
    assert.equal(await econ.getStripe(), null);
    // Even a test-injected client must not be handed out offline.
    econ._setStripeClientForTest({ checkout: { sessions: { create: async () => ({}) } } });
    try {
      assert.equal(await econ.getStripe(), null);
      const r = await econ.createCheckoutSession(null, { userId: "u", tokens: 10 });
      assert.ok(isOffline(r), `checkout refusal structured: ${JSON.stringify(r)}`);
      const o = await econ.createConnectOnboarding(null, { userId: "u" });
      assert.ok(isOffline(o), `onboarding refusal structured: ${JSON.stringify(o)}`);
      const w = await econ.processStripeWithdrawal(null, { withdrawalId: "w1" });
      assert.ok(isOffline(w), `withdrawal refusal structured: ${JSON.stringify(w)}`);
    } finally {
      econ._setStripeClientForTest(null);
    }
    assert.equal(fetchCalls.length, 0);
    setAirgap(false);
    delete process.env.STRIPE_SECRET_KEY;
  });

  it("accounting/retail/services direct api.stripe.com actions refuse structured, zero fetch", async () => {
    process.env.STRIPE_SECRET_KEY = "sk_test_notrealnotrealnotreal";
    setAirgap(true);
    stubFetch();
    globalThis._concordSTATE = { dtus: new Map() };
    globalThis._concordSaveStateDebounced = () => {};
    const actions = new Map();
    const register = (domain, name, fn) => actions.set(`${domain}.${name}`, fn);
    (await import("../domains/accounting.js")).default(register);
    (await import("../domains/retail.js")).default(register);
    (await import("../domains/services.js")).default(register);
    const ctx = { actor: { userId: "u" }, userId: "u" };
    const call = (key, params = {}) =>
      actions.get(key)(ctx, { id: null, data: {}, meta: {} }, params);
    for (const [key, params] of [
      ["accounting.invoice-create-payment-link", { id: "inv1", customerEmail: "a@b.c" }],
      ["retail.cart-create-payment-intent", { cartId: "c1" }],
      ["retail.cart-confirm-paid-with-intent", { cartId: "c1", paymentIntentId: "pi_1" }],
      ["services.bookingCreatePaymentIntent", { client: "Ada", subtotal: 100 }],
      ["services.bookingConfirmPayment", { paymentIntentId: "pi_1" }],
    ]) {
      const r = await call(key, params);
      assert.ok(isOffline(r), `${key} structured offline, got ${JSON.stringify(r)}`);
    }
    assert.equal(fetchCalls.length, 0, `no Stripe fetch: ${fetchCalls.join(",")}`);
    setAirgap(false);
    delete process.env.STRIPE_SECRET_KEY;
  });
});

describe("D3 channels + push gated (https.request / web-push)", () => {
  it("discord/telegram/email sends refuse structured and open no https request", { timeout: 20000 }, async () => {
    setAirgap(true);
    let httpsCalls = 0;
    const realRequest = https.request;
    // Counting fake: never dials. A gated channel must not even call this.
    const { EventEmitter } = await import("node:events");
    https.request = () => {
      httpsCalls++;
      const req = new EventEmitter();
      req.write = () => {};
      req.destroy = () => {};
      req.end = () => setImmediate(() => req.emit("error", new Error("stubbed https")));
      return req;
    };
    try {
      const discord = await import("../channels/discord.js");
      const telegram = await import("../channels/telegram.js");
      const email = await import("../channels/email.js");
      assert.ok(isOffline(await discord.sendWebhook("https://discord.com/api/webhooks/1/x", "hi")));
      assert.ok(isOffline(await discord.sendDM("123", "hi")));
      assert.ok(isOffline(await discord.sendEmbedDM("123", { title: "t" })));
      assert.ok(isOffline(await discord.sendFollowup("tok", "hi")));
      assert.ok(isOffline(await discord.getBotInfo()));
      assert.deepEqual(discord.isConfigured(), { bot: false, webhook: false, offline: true });
      assert.ok(isOffline(await telegram.sendMessage("1", "hi")));
      assert.ok(isOffline(await telegram.registerWebhook("https://example.com/hook")));
      assert.ok(isOffline(await telegram.removeWebhook()));
      assert.ok(isOffline(await telegram.getWebhookInfo()));
      assert.equal(telegram.isConfigured(), false);
      assert.ok(isOffline(await email.sendEmail("a@b.c", "s", "<p>hi</p>")));
      assert.ok(isOffline(await email.sendNotification("a@b.c", { title: "t", body: "b" })));
      assert.equal(email.isConfigured(), false);
      const index = await import("../channels/index.js");
      const status = index.getChannelStatus();
      assert.equal(status.telegram.configured, false);
      assert.equal(status.discord.configured.bot, false);
      assert.equal(status.email.configured, false);
      assert.equal(status.telegram.offline, true);
      const routed = await index.routeMessage("u1", "hello", "telegram", {});
      assert.equal(routed.error, "airgap_offline");
      assert.equal(routed.offline, true);
    } finally {
      https.request = realRequest;
    }
    assert.equal(httpsCalls, 0, "no https.request under air-gap");
    setAirgap(false);
  });

  it("lib/push sendPush refuses structured without loading web-push/expo senders", { timeout: 20000 }, async () => {
    setAirgap(true);
    process.env.VAPID_PUBLIC_KEY = "test-public";
    process.env.VAPID_PRIVATE_KEY = "test-private";
    const { sendPush } = await import("../lib/push.js");
    const rows = [
      { id: 1, token: JSON.stringify({ endpoint: "https://fcm.googleapis.com/fcm/send/x" }), platform: "web" },
      { id: 2, token: "ExponentPushToken[x]", platform: "expo" },
    ];
    const db = { prepare: () => ({ all: () => rows, run: () => ({ changes: 1 }) }) };
    const r = await sendPush(db, { userId: "u", title: "t", body: "b" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "airgap_offline");
    assert.equal(r.offline, true);
    assert.equal(r.sent, 0);
    assert.ok(r.results.every((x) => x.ok === false && x.reason === "airgap_offline"));
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    setAirgap(false);
  });
});

describe("D4 classifier narrowing + metadata carve-out", () => {
  it("metadata, CGNAT, 0/8 and link-local literals are not local; allowlist cannot resurrect metadata", async () => {
    const { isLocalOrInternalHost } = await import("../lib/airgap.js");
    for (const h of [
      "169.254.169.254", "169.254.170.2", "169.254.1.1", "metadata.google.internal",
      "metadata.google", "metadata.goog", "metadata", "fd00:ec2::254",
      "100.64.1.2", "100.100.100.200", "0.1.2.3", "0.0.0.1",
      "::ffff:169.254.169.254", "::ffff:a9fe:a9fe",
    ]) {
      assert.equal(isLocalOrInternalHost(h), false, `${h} must not be local/internal`);
    }
    // Allowlist may name a specific CGNAT/link-local internal host, never metadata.
    assert.equal(isLocalOrInternalHost("100.64.1.2", { CONCORD_AIRGAP_ALLOW_HOSTS: "100.64.1.2" }), true);
    assert.equal(isLocalOrInternalHost("169.254.169.254", { CONCORD_AIRGAP_ALLOW_HOSTS: "169.254.169.254" }), false);
    assert.equal(isLocalOrInternalHost("metadata.google.internal", { CONCORD_AIRGAP_ALLOW_HOSTS: "*.google.internal" }), false);
    // Genuinely local/internal stays allowed.
    for (const h of ["localhost", "127.0.0.1", "10.0.0.5", "172.16.3.4", "192.168.1.10",
      "ollama-conscious", "db.internal", "svc.cluster.local", "fd00::1", "fe80::1", "0.0.0.0"]) {
      assert.equal(isLocalOrInternalHost(h), true, `${h} should stay local/internal`);
    }
  });
});

describe("D5 BYO exemption only for local/custom provider types", () => {
  it("cloud adapter + local-looking baseUrl still refuses; local/custom types are exempt from the airgap refusal", async () => {
    setAirgap(true);
    stubFetch();
    const { providerChat } = await import("../lib/byo-providers.js");
    const msgs = [{ role: "user", content: "hi" }];
    for (const provider of ["openai", "anthropic", "google", "together", "azure_openai"]) {
      const r = await providerChat({
        provider, apiKey: "test-key", slot: "conscious", modelId: "m",
        baseUrl: "http://127.0.0.1:11434/v1", messages: msgs,
      });
      assert.equal(r.ok, false, provider);
      assert.equal(r.error, "airgap_offline", `${provider} must not be exempted by baseUrl`);
    }
    assert.equal(fetchCalls.length, 0, `cloud adapters dialled: ${fetchCalls.join(",")}`);
    // local/custom types: not refused as airgap_offline (the compat
    // adapter's own SSRF/base-url rules may still refuse — no egress either way).
    for (const provider of ["local_openai", "custom_openai"]) {
      const r = await providerChat({
        provider, apiKey: "test-key", slot: "conscious", modelId: "m",
        baseUrl: "https://127.0.0.1:11434/v1", messages: msgs,
      });
      assert.notEqual(r.error, "airgap_offline", `${provider} local endpoint exempt from airgap refusal`);
    }
    assert.equal(fetchCalls.length, 0);
    setAirgap(false);
  });
});

describe("D6 audit chain disk fidelity, truncation anchor, multi-process", () => {
  it("undefined/Date/NaN metadata hashes the exact serialized form (disk re-read verifies)", async () => {
    const { logAudit, verifyAuditChain } = await import("../lib/audit-logger.js");
    const entry = logAudit("audit-fix", "test.disk", "t1", {
      missing: undefined,
      when: new Date("2026-12-28T00:00:00.000Z"),
      nested: { alsoMissing: undefined, keep: 1 },
      list: [undefined, Number.NaN, Number.POSITIVE_INFINITY],
    });
    assert.equal(verifyAuditChain([entry]).ok, true, "in-memory entry verifies");
    const lines = fs.readFileSync(path.join(auditDir, "audit.log"), "utf8").trim().split("\n");
    const disk = JSON.parse(lines[lines.length - 1]);
    assert.equal(disk.hash, entry.hash);
    const verdict = verifyAuditChain([disk]);
    assert.equal(verdict.ok, true, `disk entry verifies: ${JSON.stringify(verdict)}`);
  });

  it("head/tail truncation is detectable with genesis + anchor checks", async () => {
    const { logAudit, verifyAuditChain, getAuditChainHead } = await import("../lib/audit-logger.js");
    const a = logAudit("audit-fix", "test.anchor.a", "t", {});
    const b = logAudit("audit-fix", "test.anchor.b", "t", {});
    const c = logAudit("audit-fix", "test.anchor.c", "t", {});
    const head = getAuditChainHead();
    assert.equal(head.hash, c.hash);
    assert.equal(verifyAuditChain([a, b, c], { anchor: head }).ok, true);
    const tailCut = verifyAuditChain([a, b], { anchor: head });
    assert.equal(tailCut.ok, false, "tail truncation vs anchor must fail");
    const headCut = verifyAuditChain([b, c], { requireGenesis: true });
    assert.equal(headCut.ok, false, "head truncation vs genesis must fail");
    // A genuine genesis-starting chain passes requireGenesis when it is one.
    if (a.seq === 1) assert.equal(verifyAuditChain([a, b, c], { requireGenesis: true }).ok, true);
  });

  it("two concurrent writer processes produce one un-forked chain", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "concord-audit-mp-"));
    const loggerUrl = new URL("../lib/audit-logger.js", import.meta.url).href;
    const goFile = path.join(dir, "go");
    const childSrc = `
      import fs from "node:fs";
      const { logAudit } = await import(${JSON.stringify(loggerUrl)});
      while (!fs.existsSync(${JSON.stringify(goFile)})) await new Promise((r) => setTimeout(r, 5));
      for (let i = 0; i < 25; i++) logAudit("mp", "test.mp." + i, "t", { i });
    `;
    const run = () => new Promise((resolve, reject) => {
      const p = spawn(process.execPath, ["--input-type=module", "-e", childSrc], {
        env: { ...process.env, AUDIT_LOG_DIR: dir }, stdio: ["ignore", "pipe", "pipe"],
      });
      let err = "";
      p.stderr.on("data", (d) => { err += d; });
      p.on("error", reject);
      p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`child ${code}: ${err}`))));
    });
    try {
      const both = Promise.all([run(), run()]);
      await new Promise((r) => setTimeout(r, 500));
      fs.writeFileSync(goFile, "go");
      await both;
      const entries = fs.readFileSync(path.join(dir, "audit.log"), "utf8")
        .trim().split("\n").map((l) => JSON.parse(l));
      assert.equal(entries.length, 50);
      assert.deepEqual(entries.map((e) => e.seq), Array.from({ length: 50 }, (_, i) => i + 1),
        "seq 1..50 with no duplicates/forks");
      const { verifyAuditChain } = await import("../lib/audit-logger.js");
      assert.equal(verifyAuditChain(entries, { requireGenesis: true }).ok, true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("resume works when the last line exceeds the old 256KB tail window", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "concord-audit-big-"));
    const loggerUrl = new URL("../lib/audit-logger.js", import.meta.url).href;
    const run = (src) => new Promise((resolve, reject) => {
      const p = spawn(process.execPath, ["--input-type=module", "-e", src], {
        env: { ...process.env, AUDIT_LOG_DIR: dir }, stdio: ["ignore", "pipe", "pipe"],
      });
      let out = ""; let err = "";
      p.stdout.on("data", (d) => { out += d; });
      p.stderr.on("data", (d) => { err += d; });
      p.on("error", reject);
      p.on("exit", (code) => (code === 0 ? resolve(out) : reject(new Error(`child ${code}: ${err}`))));
    });
    try {
      await run(`const { logAudit } = await import(${JSON.stringify(loggerUrl)});
        logAudit("big", "test.big", "t", { blob: "x".repeat(400 * 1024) });`);
      const out = await run(`const { logAudit } = await import(${JSON.stringify(loggerUrl)});
        const e = logAudit("big", "test.after", "t", {});
        console.log(JSON.stringify({ seq: e.seq, prevHash: e.prevHash }));`);
      const second = JSON.parse(out.trim());
      assert.equal(second.seq, 2, "chain resumed past the oversized line, not reset to genesis");
      const entries = fs.readFileSync(path.join(dir, "audit.log"), "utf8")
        .trim().split("\n").map((l) => JSON.parse(l));
      assert.equal(second.prevHash, entries[0].hash);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("D8 k8s DNS policy scope", () => {
  it("DNS egress is restricted to kube-dns pods, not all of kube-system", () => {
    const yaml = fs.readFileSync(
      path.join(__dirname, "..", "..", "k8s", "network-policies.airgap.yaml"), "utf8");
    const dnsDoc = yaml.split(/^---$/m).find((d) => d.includes("airgap-allow-dns"));
    assert.ok(dnsDoc, "dns policy present");
    assert.match(dnsDoc, /podSelector:/, "dns policy selects pods, not just namespace");
    assert.match(dnsDoc, /k8s-app:\s*kube-dns/, "dns policy pins kube-dns pods");
  });
});

describe("D9 recorder oracle coverage (inject-egress red proof)", () => {
  it("recorder catches dns.resolve*, UDP and child-process egress attempts, with an independent oracle", async () => {
    const recorderSrc = fs.readFileSync(
      path.join(__dirname, "preload", "airgap-attempt-recorder.mjs"), "utf8");
    assert.doesNotMatch(recorderSrc, /from\s+["']\.\.\/\.\.\/lib\/airgap\.js["']/,
      "recorder must not import the classifier it checks");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "concord-recorder-"));
    const log = path.join(dir, "attempts.log");
    fs.writeFileSync(log, "");
    const recorder = path.join(__dirname, "preload", "airgap-attempt-recorder.mjs");
    // Inject egress attempts that never complete a real connection:
    // resolve4 to a public name (recorded before lookup), UDP send to a
    // public IP, and a child process spawn (curl-style egress vector).
    const src = `
      import dns from "node:dns";
      import dgram from "node:dgram";
      import { spawn } from "node:child_process";
      dns.resolve4("example.invalid", () => {});
      const sock = dgram.createSocket("udp4");
      sock.send(Buffer.from("x"), 53, "203.0.113.1", () => sock.close());
      const child = spawn("curl", ["-s", "https://example.invalid/"], { stdio: "ignore" });
      child.on("error", () => {});
      setTimeout(() => process.exit(0), 400);
    `;
    await new Promise((resolve, reject) => {
      const p = spawn(process.execPath, ["--import", recorder, "--input-type=module", "-e", src], {
        env: { ...process.env, AIRGAP_ATTEMPT_LOG: log }, stdio: ["ignore", "pipe", "pipe"],
      });
      let err = "";
      p.stderr.on("data", (d) => { err += d; });
      p.on("error", reject);
      p.on("exit", () => resolve(err));
    });
    const attempts = fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean)
      .map((l) => JSON.parse(l));
    const kinds = new Set(attempts.map((a) => a.kind));
    assert.ok(kinds.has("dns"), `dns.resolve* recorded: ${JSON.stringify(attempts)}`);
    assert.ok(kinds.has("udp"), `udp recorded: ${JSON.stringify(attempts)}`);
    assert.ok(kinds.has("child"), `child spawn recorded: ${JSON.stringify(attempts)}`);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("D2/D4 fetch guard redirects + resolve-pin (real local server)", () => {
  let server;
  let base;
  before(async () => {
    server = http.createServer((req, res) => {
      if (req.url === "/to-external") {
        res.writeHead(302, { location: "https://example.com/evil" }); res.end();
      } else if (req.url === "/to-metadata") {
        res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" }); res.end();
      } else if (req.url === "/to-local") {
        res.writeHead(302, { location: "/final" }); res.end();
      } else if (req.url === "/loop") {
        res.writeHead(302, { location: "/loop" }); res.end();
      } else if (req.url === "/post302") {
        res.writeHead(302, { location: "/echo" }); res.end();
      } else if (req.url === "/post307") {
        res.writeHead(307, { location: "/echo" }); res.end();
      } else if (req.url === "/echo") {
        let body = "";
        req.on("data", (c) => { body += c; });
        req.on("end", () => {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ method: req.method, body }));
        });
      } else if (req.url === "/final") {
        res.writeHead(200, { "content-type": "text/plain" }); res.end("final");
      } else {
        res.writeHead(404); res.end();
      }
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(async () => { await new Promise((r) => server.close(r)); });

  it("local→external and local→metadata redirects are refused; local→local keeps semantics; loops bound", async () => {
    globalThis.fetch = realFetch;
    setAirgap(true);
    const { installAirgapFetchGuard } = await import("../lib/airgap.js");
    assert.equal(installAirgapFetchGuard(), true);
    await assert.rejects(() => globalThis.fetch(`${base}/to-external`),
      (e) => e.code === "airgap_offline");
    await assert.rejects(() => globalThis.fetch(`${base}/to-metadata`),
      (e) => e.code === "airgap_offline");
    const local = await globalThis.fetch(`${base}/to-local`);
    assert.equal(local.status, 200);
    assert.equal(await local.text(), "final");
    await assert.rejects(() => globalThis.fetch(`${base}/loop`),
      (e) => e.code === "airgap_offline" || /redirect/i.test(e.message));
    // 302 POST rewrites to GET without body; 307 preserves both.
    const r302 = await (await globalThis.fetch(`${base}/post302`, { method: "POST", body: "x=1" })).json();
    assert.deepEqual(r302, { method: "GET", body: "" });
    const r307 = await (await globalThis.fetch(`${base}/post307`, { method: "POST", body: "x=1" })).json();
    assert.deepEqual(r307, { method: "POST", body: "x=1" });
    // redirect:"manual" returns the 302 itself; following it manually is re-checked.
    const manual = await globalThis.fetch(`${base}/to-external`, { redirect: "manual" });
    assert.equal(manual.status, 302);
    await assert.rejects(() => globalThis.fetch(manual.headers.get("location")),
      (e) => e.code === "airgap_offline");
    setAirgap(false);
  });

  it("named local host that does not resolve to a non-public address is refused before dialling", async () => {
    setAirgap(true);
    const { guardedFetch } = await import("../lib/airgap.js");
    // Single-label name with no such service: resolution must fail closed,
    // never fall through to an unpinned dial.
    await assert.rejects(
      () => guardedFetch("http://no-such-service-airgap-test:11434/api/tags"),
      (e) => e.code === "airgap_offline",
    );
    setAirgap(false);
  });
});
