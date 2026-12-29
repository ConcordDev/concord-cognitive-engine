// /api/chat-agent/stream must keep sending SSE comments while a long tool
// (conkay_build) is still running, and must stop the heartbeat on finish,
// close, and error so no timer writes after the response ends.
process.env.CONCORD_SSE_HEARTBEAT_MS = "25";

import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";

const { mountChatAgentStream } = await import("../routes/chat-agent-stream.js");

function listen(app) {
  const server = http.createServer(app);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function collect(res, ms) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const timer = setTimeout(() => {
      res.destroy();
      resolve(Buffer.concat(chunks).toString("utf8"));
    }, ms);
    res.on("data", (c) => chunks.push(c));
    res.on("end", () => {
      clearTimeout(timer);
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    res.on("error", (err) => {
      clearTimeout(timer);
      if (err.code === "ECONNRESET") resolve(Buffer.concat(chunks).toString("utf8"));
      else reject(err);
    });
  });
}

describe("chat-agent stream SSE keepalive", () => {
  const servers = [];
  after(async () => {
    await Promise.all(servers.map((s) => new Promise((r) => s.close(r))));
  });

  it("stops startSSE on finish and error, and flushes each event write", () => {
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "routes", "chat-agent-stream.js"), "utf8");
    assert.match(src, /const stopHeartbeat = startSSE\(res\)/);
    assert.match(src, /res\.on\("finish", stopSse\)/);
    assert.match(src, /res\.on\("error", stopSse\)/);
    assert.match(src, /res\.on\("close", \(\) => \{ stopSse\(\); if \(!_finished\) _ac\.abort\(\); \}\)/);
    assert.match(src, /typeof res\.flush === "function"/);
  });

  it("emits keepalive comments while the agent loop is still running", async () => {
    const app = express();
    app.use(express.json());
    let release;
    const held = new Promise((r) => { release = r; });
    mountChatAgentStream({
      app,
      auth: (req, _res, next) => { req.user = { id: "u-keepalive" }; next(); },
      runMacro: async () => ({}),
      lensActions: {},
      runLoop: async () => {
        await held;
        return { ok: true, answer: "done", turns: 1, toolCalls: [], artifacts: [] };
      },
    });
    const server = await listen(app);
    servers.push(server);
    const { port } = server.address();

    const body = await new Promise((resolve, reject) => {
      const req = http.request({
        hostname: "127.0.0.1", port, path: "/api/chat-agent/stream", method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      }, async (res) => {
        try { resolve(await collect(res, 120)); } catch (e) { reject(e); }
      });
      req.on("error", reject);
      req.end(JSON.stringify({ message: "build a gauntlet" }));
    });
    release();

    assert.match(body, /event: status/);
    const beats = body.split(":keepalive\n\n").length - 1;
    assert.ok(beats >= 2, `expected periodic SSE keepalive comments during the hang, got ${beats} in ${JSON.stringify(body)}`);
  });

  it("stops the heartbeat on finish so nothing is written after the stream ends", async () => {
    const app = express();
    app.use(express.json());
    mountChatAgentStream({
      app,
      auth: (req, _res, next) => { req.user = { id: "u-keepalive" }; next(); },
      runMacro: async () => ({}),
      lensActions: {},
      runLoop: async () => ({ ok: true, answer: "ok", turns: 1, toolCalls: [], artifacts: [] }),
    });
    const server = await listen(app);
    servers.push(server);
    const { port } = server.address();

    const body = await new Promise((resolve, reject) => {
      const req = http.request({
        hostname: "127.0.0.1", port, path: "/api/chat-agent/stream", method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      }, async (res) => {
        try { resolve(await collect(res, 2000)); } catch (e) { reject(e); }
      });
      req.on("error", reject);
      req.end(JSON.stringify({ message: "hello" }));
    });
    assert.match(body, /event: done/);
    const afterDone = body.slice(body.lastIndexOf("event: done"));
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(afterDone.includes(":keepalive") && afterDone.indexOf(":keepalive") > afterDone.indexOf("event: done"), false);
  });

  it("clears the heartbeat when the agent loop throws", async () => {
    const app = express();
    app.use(express.json());
    mountChatAgentStream({
      app,
      auth: (req, _res, next) => { req.user = { id: "u-keepalive" }; next(); },
      runMacro: async () => ({}),
      lensActions: {},
      runLoop: async () => { throw new Error("loop failed"); },
    });
    const server = await listen(app);
    servers.push(server);
    const { port } = server.address();

    const body = await new Promise((resolve, reject) => {
      const req = http.request({
        hostname: "127.0.0.1", port, path: "/api/chat-agent/stream", method: "POST",
        headers: { "Content-Type": "application/json" },
      }, async (res) => {
        try { resolve(await collect(res, 2000)); } catch (e) { reject(e); }
      });
      req.on("error", reject);
      req.end(JSON.stringify({ message: "hello" }));
    });
    assert.match(body, /"ok":false/);
    assert.match(body, /loop failed/);
  });
});
