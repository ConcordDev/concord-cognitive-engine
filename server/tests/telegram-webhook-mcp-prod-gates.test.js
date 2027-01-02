// Production middleware stack: Telegram webhook and operator MCP keys
// reach their handler-verified routes without opening neighbouring paths.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { registerServerCleanExit } from "./lib/server-clean-exit.js";

process.env.NODE_ENV = "production";
process.env.AUTH_MODE = "jwt";
process.env.CONCORD_ENFORCE_CSRF = "true";
delete process.env.CONCORD_DISABLE_CSRF;
delete process.env.CONCORD_MCP_PUBLIC;
process.env.CONCORD_NO_LISTEN = "true";
process.env.CONCORD_LOAD_SHED_ENABLED = "0";
process.env.EMBEDDINGS_ENABLED = "false";
process.env.FRONTEND_URL ||= "https://concord.test";
if (String(process.env.JWT_SECRET || "").length < 32) {
  process.env.JWT_SECRET = "telegram-gate-test-jwt-secret-0123456789abcdef";
}
if (String(process.env.SESSION_SECRET || "").length < 32) {
  process.env.SESSION_SECRET = "telegram-gate-test-session-secret-0123456789";
}
process.env.ADMIN_PASSWORD ||= "telegram-gate-test-admin-password";
process.env.TELEGRAM_WEBHOOK_SECRET = "telegram-gate-test-webhook-secret";

const mod = await import("../server.js");
const { __TEST__ } = mod;
const { app, STATE, resetRateLimitsForIp } = __TEST__;
registerServerCleanExit(() => __TEST__);

const { createOperatorKey, revokeOperatorKey } = await import("../lib/ops-provisioning.js");
const telegram = await import("../channels/telegram.js");
const { isOperatorMcpRequest } = await import("../middleware/csrf.js");

let base;
let server;
let operatorKey;
let testDb;

async function freshLimits() {
  for (const ip of ["127.0.0.1", "::ffff:127.0.0.1", "::1"]) {
    await resetRateLimitsForIp(ip);
  }
}

async function call(method, path, { headers = {}, body, resetLimits = true } = {}) {
  if (resetLimits) await freshLimits();
  const res = await fetch(base + path, {
    method,
    headers: {
      "content-type": "application/json",
      "user-agent": "TelegramBot (like TwitterBot)",
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* MCP may answer SSE */ }
  return { status: res.status, text, json, headers: res.headers };
}

before(async () => {
  const db = STATE?.db || __TEST__.db;
  assert.ok(db, "server database is available");
  testDb = db;
  operatorKey = createOperatorKey(db, { operatorId: "op_prod_gate_test" }).key;
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.on("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => { try { server?.close(); } catch { /* teardown */ } });

describe("production gates for webhook and operator MCP", () => {
  it("webhook reaches its secret check; lookalikes stay gated", async () => {
    const update = { update_id: 991001, unsupported: true };
    const accepted = await call("POST", "/api/channels/telegram/webhook", {
      headers: { "x-telegram-bot-api-secret-token": process.env.TELEGRAM_WEBHOOK_SECRET },
      body: update,
    });
    assert.equal(accepted.status, 200, accepted.text);
    assert.equal(accepted.json?.handled, false);

    const refused = await call("POST", "/api/channels/telegram/webhook", {
      headers: { "x-telegram-bot-api-secret-token": "wrong-secret" },
      body: { update_id: 991002, unsupported: true },
    });
    assert.equal(refused.status, 403, refused.text);
    assert.equal(refused.json?.error, "forbidden");

    const missing = await call("POST", "/api/channels/telegram/webhook", {
      body: { update_id: 991003, unsupported: true },
    });
    assert.equal(missing.status, 403, missing.text);

    for (const userAgent of ["", "bot"]) {
      const automated = await call("POST", "/api/channels/telegram/webhook", {
        headers: {
          "x-telegram-bot-api-secret-token": process.env.TELEGRAM_WEBHOOK_SECRET,
          "user-agent": userAgent,
        },
        body: { update_id: userAgent ? 991004 : 991005, unsupported: true },
      });
      assert.equal(automated.status, 200, `${userAgent || "empty"} UA -> ${automated.text}`);
    }

    await freshLimits();
    for (let i = 0; i < 35; i++) {
      const burst = await call("POST", "/api/channels/telegram/webhook", {
        resetLimits: false,
        headers: { "x-telegram-bot-api-secret-token": process.env.TELEGRAM_WEBHOOK_SECRET },
        body: { update_id: 992000 + i, unsupported: true },
      });
      assert.equal(burst.status, 200, `burst ${i} -> ${burst.status} ${burst.text}`);
    }

    const savedSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
    delete process.env.TELEGRAM_WEBHOOK_SECRET;
    try {
      const unconfigured = await call("POST", "/api/channels/telegram/webhook", {
        headers: { "x-telegram-bot-api-secret-token": savedSecret },
        body: { update_id: 991006, unsupported: true },
      });
      assert.equal(unconfigured.status, 503, unconfigured.text);
      assert.equal(unconfigured.json?.error, "webhook_secret_not_configured");
    } finally {
      process.env.TELEGRAM_WEBHOOK_SECRET = savedSecret;
    }

    for (const [method, path] of [
      ["POST", "/api/channels/telegram/webhook/extra"],
      ["POST", "/api/channels/telegram/webhook-extra"],
      ["POST", "/api/channels/telegram/webhook/"],
      ["POST", "/api/channels/telegram/Webhook"],
      ["PUT", "/api/channels/settings"],
      ["POST", "/api/channels/send"],
    ]) {
      const gated = await call(method, path, { body: {} });
      assert.equal(gated.status, 401, `${method} ${path} -> ${gated.status} ${gated.text}`);
    }
  });

  it("a client website's chat gets through from that website; lookalikes stay gated", async () => {
    const { dispatchOpsTool, setPaymentOverride, validateOperatorKey } = await import("../lib/ops-provisioning.js");
    const operator = validateOperatorKey(testDb, `Bearer ${operatorKey}`);
    const contact = { name: "Bo", email: "bo@shop.test" };
    const shop = await dispatchOpsTool(testDb, operator, "concord.ops.business.create", { name: "Gate Test Detailing", type: "car detailing", owner_contact: contact, escalation_contact: contact, hours: "Mon-Fri 9-5" });
    assert.ok(shop.ok, JSON.stringify(shop));
    await dispatchOpsTool(testDb, operator, "concord.ops.agent.configure", { business_id: shop.business_id, websites: ["gate-shop.example"] });
    setPaymentOverride(testDb, shop.business_id, { by: "site-owner", role: "owner" });

    const browser = { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1", "content-type": "text/plain;charset=UTF-8", "sec-fetch-site": "cross-site", "sec-fetch-mode": "cors" };
    const from = (origin, path, body = {}, more = {}) => call("POST", path, { headers: { ...browser, origin, ...more }, body: { visitor: "v".repeat(43), ...body }, resetLimits: false });
    const path = `/api/channels/web/${shop.slug}`;
    await freshLimits();
    for (let i = 0; i < 45; i++) {
      const r = await from("https://gate-shop.example", `${path}/${i % 2 ? "poll" : "hello"}`);
      assert.equal(r.status, 200, `${i} -> ${r.status} ${r.text}`);
      assert.equal(r.headers.get("access-control-allow-origin"), "https://gate-shop.example");
      assert.equal(r.headers.get("access-control-allow-credentials"), null);
      assert.equal(r.headers.get("set-cookie"), null);
    }
    const said = await from("https://gate-shop.example", `${path}/say`, { id: "gate-message-1", text: "Do you do boats?" });
    assert.equal(said.status, 200, said.text);
    assert.deepEqual(said.json.messages.map((m) => m.from), ["you", "assistant"]);

    const elsewhere = await from("https://evil.example", `${path}/hello`);
    assert.equal(elsewhere.status, 404, elsewhere.text);
    assert.equal(elsewhere.headers.get("access-control-allow-origin"), null);

    for (const other of [`${path}/hello/`, `${path}/settings`, `${path}/Hello`, `${path}/hello/extra`, `/api/channels/web/${shop.slug}.x/hello`, "/api/channels/web/hello", "/api/channels/web-x/a/hello"]) {
      const gated = await from("https://gate-shop.example", other);
      assert.equal(gated.status, 401, `${other} -> ${gated.status} ${gated.text}`);
    }
  });

  it("providers reach a shop's other doors on the exact routes, and only with their signature", async () => {
    const { createHmac } = await import("node:crypto");
    const post = (path, type, body, headers = {}) => fetch(base + path, { method: "POST", headers: { "content-type": type, "user-agent": "TwilioProxy/1.1 (bot)", ...headers }, body }).then(async (r) => ({ status: r.status, text: await r.text() }));
    const doors = "/api/channels/doors", mailKey = "k".repeat(32), body = JSON.stringify({ object: "page", entry: [] });
    await freshLimits();
    assert.equal((await post(`${doors}/meta`, "application/json", body)).status, 404, "switched off");
    Object.assign(process.env, { OPS_DOORS: "sms,meta,mail", META_APP_SECRET: "gate-meta", TWILIO_AUTH_TOKEN: "gate-twilio", OPS_MAIL_KEY: mailKey, CONCORD_PUBLIC_URL: "https://gate.test" });
    try {
      const signed = { "x-hub-signature-256": `sha256=${createHmac("sha256", "gate-meta").update(body).digest("hex")}` };
      for (let i = 0; i < 35; i++) assert.equal((await post(`${doors}/meta`, "application/json", body, signed)).status, 200, `burst ${i}`);
      assert.equal((await post(`${doors}/meta`, "application/json", `${body} `, signed)).status, 403, "the exact bytes are checked");
      const form = { From: "+12125550111", To: "+12125550199", Body: "hi & bye", MessageSid: "SMgate" };
      const sign = createHmac("sha1", "gate-twilio").update(`https://gate.test${doors}/sms/text${Object.keys(form).sort().map((k) => k + form[k]).join("")}`).digest("base64");
      const sms = (signature) => post(`${doors}/sms/text`, "application/x-www-form-urlencoded", new URLSearchParams(form).toString(), { "x-twilio-signature": signature });
      const ok = await sms(sign);
      assert.equal(ok.status, 200, ok.text); assert.match(ok.text, /<Response><\/Response>/);
      assert.equal((await sms("wrong")).status, 403);
      assert.equal((await post(`${doors}/mail/${mailKey}`, "application/json", "{}")).status, 200);
      assert.equal((await post(`${doors}/mail/${"x".repeat(32)}`, "application/json", "{}")).status, 403);
      for (const other of ["sms", "sms/text/", "sms/send", "meta/x", "mail/short", "list"]) assert.equal((await post(`${doors}/${other}`, "application/json", "{}", signed)).status, 401, other);
    } finally { for (const k of ["OPS_DOORS", "META_APP_SECRET", "TWILIO_AUTH_TOKEN", "OPS_MAIL_KEY", "CONCORD_PUBLIC_URL"]) delete process.env[k]; }
  });

  it("operator key reaches MCP validation only on the exact endpoint", async () => {
    const init = {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "prod-gate-test", version: "0" },
      },
    };
    const opened = await call("POST", "/mcp", {
      headers: {
        authorization: `Bearer ${operatorKey}`,
        accept: "application/json, text/event-stream",
      },
      body: init,
    });
    assert.equal(opened.status, 200, opened.text);
    const sessionId = opened.headers.get("mcp-session-id");
    assert.ok(sessionId, "MCP session id returned");

    const listed = await call("POST", "/mcp", {
      headers: {
        authorization: `Bearer ${operatorKey}`,
        accept: "application/json, text/event-stream",
        "mcp-session-id": sessionId,
      },
      body: {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "concord.ops.business.list", arguments: {} },
      },
    });
    assert.equal(listed.status, 200, listed.text);
    assert.match(listed.text, /businesses/);

    const nonOps = await call("POST", "/mcp", {
      headers: {
        authorization: `Bearer ${operatorKey}`,
        accept: "application/json, text/event-stream",
        "mcp-session-id": sessionId,
      },
      body: {
        jsonrpc: "2.0",
        id: 20,
        method: "tools/call",
        params: { name: "concord.math", arguments: { expression: "1+1" } },
      },
    });
    assert.match(nonOps.text, /operator_scope_only/);

    await freshLimits();
    for (let i = 0; i < 35; i++) {
      const burst = await call("POST", "/mcp", {
        resetLimits: false,
        headers: {
          authorization: `Bearer ${operatorKey}`,
          accept: "application/json, text/event-stream",
          "mcp-session-id": sessionId,
        },
        body: {
          jsonrpc: "2.0",
          id: 100 + i,
          method: "tools/call",
          params: { name: "concord.ops.business.list", arguments: {} },
        },
      });
      assert.equal(burst.status, 200, `operator burst ${i} -> ${burst.status} ${burst.text}`);
      assert.match(burst.text, /businesses/);
    }

    const lowerOpened = await call("POST", "/mcp", {
      headers: {
        authorization: `bearer ${operatorKey}`,
        accept: "application/json, text/event-stream",
      },
      body: init,
    });
    assert.equal(lowerOpened.status, 200, lowerOpened.text);
    const lowerSession = lowerOpened.headers.get("mcp-session-id");
    assert.ok(lowerSession);
    const deleted = await call("DELETE", "/mcp", {
      headers: {
        authorization: `Bearer ${operatorKey}`,
        accept: "application/json, text/event-stream",
        "mcp-session-id": lowerSession,
      },
    });
    assert.equal(deleted.status, 200, deleted.text);
    for (const method of ["POST", "GET", "DELETE"]) {
      assert.equal(isOperatorMcpRequest({
        method, path: "/mcp", headers: { authorization: "Bearer cops_test" },
      }), true, method);
    }
    for (const method of ["PUT", "PATCH", "OPTIONS"]) {
      assert.equal(isOperatorMcpRequest({
        method, path: "/mcp", headers: { authorization: "Bearer cops_test" },
      }), false, method);
    }
    assert.equal(isOperatorMcpRequest({
      method: "POST", path: "/mcp", headers: { authorization: "bearer cops_test" },
    }), true);
    assert.equal(isOperatorMcpRequest({
      method: "POST", path: "/mcp", headers: { authorization: "Bearer COPS_test" },
    }), false);

    // A forged operator-shaped key reaches the MCP host validator and
    // is refused there; it must not mint an anonymous session or reach
    // anonymous tools.
    const forgedInit = await call("POST", "/mcp", {
      headers: {
        authorization: "Bearer cops_forged-test-key",
        cookie: "concord_auth=forged.junk.token",
        accept: "application/json, text/event-stream",
      },
      body: init,
    });
    assert.equal(forgedInit.status, 401, forgedInit.text);
    assert.match(forgedInit.text, /operator_key_invalid/);
    assert.equal(forgedInit.headers.get("mcp-session-id"), null);
    for (const [id, name, args] of [
      [3, "concord.ops.business.list", {}],
      [4, "concord.math", { expression: "1+1" }],
    ]) {
      const forgedCall = await call("POST", "/mcp", {
        headers: {
          authorization: "Bearer cops_forged-test-key",
          cookie: "concord_auth=forged.junk.token",
          accept: "application/json, text/event-stream",
        },
        body: {
          jsonrpc: "2.0",
          id,
          method: "tools/call",
          params: { name, arguments: args },
        },
      });
      assert.equal(forgedCall.status, 401, `${name} -> ${forgedCall.text}`);
      assert.match(forgedCall.text, /operator_key_invalid/);
    }

    const revoked = createOperatorKey(testDb, { operatorId: "op_prod_gate_revoked" });
    revokeOperatorKey(testDb, { keyId: revoked.key_id });
    const revokedInit = await call("POST", "/mcp", {
      headers: {
        authorization: `Bearer ${revoked.key}`,
        accept: "application/json, text/event-stream",
      },
      body: init,
    });
    assert.equal(revokedInit.status, 401, revokedInit.text);
    assert.match(revokedInit.text, /operator_key_invalid/);
    assert.equal(revokedInit.headers.get("mcp-session-id"), null);

    const uppercaseInit = await call("POST", "/mcp", {
      headers: {
        authorization: "Bearer COPS_forged-test-key",
        accept: "application/json, text/event-stream",
      },
      body: init,
    });
    assert.equal(uppercaseInit.status, 401, uppercaseInit.text);
    assert.equal(uppercaseInit.headers.get("mcp-session-id"), null);

    for (const path of ["/mcp/call", "/mcp/extra", "/MCP", "/api/dtus"]) {
      const gated = await call("POST", path, {
        headers: { authorization: `Bearer ${operatorKey}` },
        body: {},
      });
      assert.equal(gated.status, 401, `${path} -> ${gated.status} ${gated.text}`);
    }
    const put = await call("PUT", "/mcp", {
      headers: { authorization: `Bearer ${operatorKey}` },
      body: {},
    });
    assert.equal(put.status, 401, put.text);
  });

  it("Telegram API base URL honours its port", async () => {
    const seen = [];
    const capture = createServer((req, res) => {
      const chunks = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        seen.push({ method: req.method, url: req.url, body: Buffer.concat(chunks).toString("utf8") });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, result: { message_id: 7 } }));
      });
    });
    await new Promise((resolve) => capture.listen(0, resolve));
    const savedToken = process.env.TELEGRAM_BOT_TOKEN;
    const savedBase = process.env.TELEGRAM_API_BASE_URL;
    try {
      process.env.TELEGRAM_BOT_TOKEN = "123:test-token";
      process.env.TELEGRAM_API_BASE_URL = `http://127.0.0.1:${capture.address().port}/`;
      const sent = await telegram.sendMessage("123", "hello", { parseMode: null });
      assert.equal(sent.ok, true, JSON.stringify(sent));
      assert.equal(seen.length, 1);
      assert.equal(seen[0].method, "POST");
      assert.equal(seen[0].url, "/bot123:test-token/sendMessage");
      assert.deepEqual(JSON.parse(seen[0].body), { chat_id: "123", text: "hello" });

      process.env.TELEGRAM_API_BASE_URL = `http://127.0.0.1:${capture.address().port}/prefix/`;
      assert.equal((await telegram.sendMessage("123", "prefixed", { parseMode: null })).ok, true);
      assert.equal(seen[1].url, "/prefix/bot123:test-token/sendMessage");

      process.env.TELEGRAM_API_BASE_URL = `http://127.0.0.1:${capture.address().port}/bot123:test-token`;
      assert.equal((await telegram.sendMessage("123", "already based", { parseMode: null })).ok, true);
      assert.equal(seen[2].url, "/bot123:test-token/sendMessage");

      process.env.TELEGRAM_API_BASE_URL = `http://[::1]:${capture.address().port}/`;
      assert.equal((await telegram.sendMessage("123", "ipv6 loopback", { parseMode: null })).ok, true);
      assert.equal(seen[3].url, "/bot123:test-token/sendMessage");

      process.env.TELEGRAM_API_BASE_URL = `http://localhost:${capture.address().port}/`;
      assert.equal((await telegram.sendMessage("123", "named loopback", { parseMode: null })).ok, true);
      assert.equal(seen[4].url, "/bot123:test-token/sendMessage");

      assert.equal(telegram.verifyWebhookSecret("anything", ""), false);

      process.env.TELEGRAM_API_BASE_URL = "http://example.com:8080";
      const plaintext = await telegram.sendMessage("123", "refused", { parseMode: null });
      assert.equal(plaintext.ok, false);
      assert.match(plaintext.error, /https outside loopback/);
      assert.equal(seen.length, 5);

      for (const baseUrl of ["http://localhost.evil:8080", "http://0.0.0.0:8080"]) {
        process.env.TELEGRAM_API_BASE_URL = baseUrl;
        const refusedBase = await telegram.sendMessage("123", "refused", { parseMode: null });
        assert.equal(refusedBase.ok, false, baseUrl);
        assert.match(refusedBase.error, /https outside loopback/);
        assert.equal(seen.length, 5);
      }

      process.env.TELEGRAM_API_BASE_URL = "ftp://127.0.0.1:8080";
      const invalid = await telegram.sendMessage("123", "refused", { parseMode: null });
      assert.equal(invalid.ok, false);
      assert.match(invalid.error, /http or https/);
      assert.equal(seen.length, 5);
    } finally {
      if (savedToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
      else process.env.TELEGRAM_BOT_TOKEN = savedToken;
      if (savedBase === undefined) delete process.env.TELEGRAM_API_BASE_URL;
      else process.env.TELEGRAM_API_BASE_URL = savedBase;
      await new Promise((resolve) => capture.close(resolve));
    }
  });
});
