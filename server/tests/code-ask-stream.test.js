// Streaming Ask (code.codebase-chat with ctx.stream, and the SSE route
// POST /api/concord-code/ask/stream):
//   - deltas reach the client as the model writes; there is no 25s cap;
//   - a model that goes quiet, or a client that leaves, cancels the model call;
//   - a Private-mode user with a saved key is told why their key was not used;
//   - the route is behind CONCORD_CODE_ASK_STREAM (404 when off).
//
// Run:
//   NODE_ENV=test node --test --import=./tests/preload/no-egress.mjs --test-timeout=300000 tests/code-ask-stream.test.js
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { lensRun, depthCtx, load } from "./depth/_harness.js";
import { mountConcordCodeRoutes } from "../routes/concord-code.js";

process.env.CONCORD_CODE_LLM_DEADLINE_MS = "300"; // the non-streaming cap
process.env.CONCORD_CODE_ASK_STREAM_IDLE_MS = "500";
process.env.CONCORD_CODE_ASK_STREAM_MAX_MS = "5000";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PID = "ask-stream-proj";

// A model that writes `pieces` 150ms apart (longer in all than the 300ms
// non-streaming cap), or with stall=true writes one piece and goes quiet.
function streamingModel({ pieces = ["The ", "login ", "function."], stall = false } = {}) {
  const seen = { calls: 0, aborted: 0, args: null };
  const chat = (args) => {
    seen.calls++;
    seen.args = args;
    return new Promise((resolve) => {
      args.signal?.addEventListener("abort", () => { seen.aborted++; resolve({ ok: false, error: "aborted" }); }, { once: true });
      (async () => {
        for (const p of (stall ? pieces.slice(0, 1) : pieces)) {
          await sleep(150);
          if (args.signal?.aborted) return;
          args.onDelta?.(p);
        }
        if (!stall) resolve({ ok: true, content: pieces.join("") });
      })();
    });
  };
  return { seen, chat };
}

describe("code.codebase-chat streams when a server route gives it ctx.stream", () => {
  let ctx;
  before(async () => {
    ctx = await depthCtx("code-ask-stream");
    await lensRun("code", "files-write", { params: { projectId: PID, path: "src/auth.js", content: "export function login(user) { return !!user; }\n" } }, ctx);
  });
  after(() => { delete ctx.stream; });

  it("deltas arrive in order; an answer longer than the 25s-style cap completes", async () => {
    const m = streamingModel();
    const deltas = [];
    let context = null;
    ctx.llm = { enabled: true, chat: m.chat };
    ctx.stream = { onDelta: (d) => deltas.push(d), onContext: (c) => { context = c; } };
    const r = await lensRun("code", "codebase-chat", { params: { projectId: PID, message: "What does login do?" } }, ctx);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(deltas, ["The ", "login ", "function."]);
    assert.equal(r.result.reply, "The login function.");
    assert.deepEqual(context.contextFiles, r.result.contextFiles);
    assert.equal(m.seen.args.maxTokens, 4096);
    assert.equal(m.seen.calls, 1);
  });

  it("a model that goes quiet is cancelled at the idle limit, and says so", async () => {
    const m = streamingModel({ stall: true });
    const deltas = [];
    ctx.llm = { enabled: true, chat: m.chat };
    ctx.stream = { onDelta: (d) => deltas.push(d) };
    const t0 = Date.now();
    const out = (await lensRun("code", "codebase-chat", { params: { projectId: PID, message: "again" } }, ctx)).result;
    assert.ok(Date.now() - t0 < 3000);
    assert.equal(out.ok, false);
    assert.equal(out.error, "timeout");
    assert.equal(out.message, "The model wrote nothing for 1s; the model call was cancelled.");
    assert.deepEqual(deltas, ["The "]);
    assert.equal(m.seen.aborted, 1, "the model call itself was cancelled");
  });

  it("a client that leaves cancels the model call", async () => {
    const m = streamingModel({ pieces: ["a", "b", "c", "d", "e", "f"] });
    const gone = new AbortController();
    ctx.llm = { enabled: true, chat: m.chat };
    ctx.stream = { onDelta: () => {}, signal: gone.signal };
    setTimeout(() => gone.abort(), 200);
    const out = (await lensRun("code", "codebase-chat", { params: { projectId: PID, message: "leave" } }, ctx)).result;
    assert.equal(out.ok, false);
    assert.equal(out.error, "cancelled");
    assert.equal(m.seen.aborted, 1);
  });

  it("a client already gone before the call starts: answered at once, model call cancelled", async () => {
    const m = streamingModel();
    const gone = new AbortController();
    gone.abort();
    ctx.llm = { enabled: true, chat: m.chat };
    ctx.stream = { onDelta: () => {}, signal: gone.signal };
    const t0 = Date.now();
    const out = (await lensRun("code", "codebase-chat", { params: { projectId: PID, message: "gone" } }, ctx)).result;
    assert.ok(Date.now() - t0 < 300, "no hang waiting for an abort that already happened");
    assert.equal(out.error, "cancelled");
  });

  it("without ctx.stream nothing changes: no onDelta is passed and the cap still applies", async () => {
    delete ctx.stream;
    const m = streamingModel();
    ctx.llm = { enabled: true, chat: m.chat };
    const out = (await lensRun("code", "codebase-chat", { params: { projectId: PID, message: "plain" } }, ctx)).result;
    assert.equal(m.seen.args.onDelta, undefined);
    assert.equal(out.ok, false);
    assert.equal(out.error, "timeout");
  });

  it("Private mode with a saved key: the answer says the key was not used and where to change it", async () => {
    const { STATE } = await load();
    const db = ctx.db || STATE.db;
    ctx.db = db;
    const uid = ctx.actor.userId;
    db.prepare("DELETE FROM user_brain_overrides WHERE user_id = ?").run(uid);
    db.prepare("INSERT INTO user_brain_overrides (user_id, brain_slot, provider, model_id, encrypted_key, active) VALUES (?, 'conscious', 'anthropic', NULL, 'x', 1)").run(uid);
    const quick = { enabled: true, chat: async () => ({ ok: true, content: "answer" }) };
    ctx.llm = quick;
    ctx.actor.brainMode = "private";
    const r = await lensRun("code", "codebase-chat", { params: { projectId: PID, message: "hint?" } }, ctx);
    assert.equal(r.ok, true);
    const out = { result: r.result };
    assert.equal(out.result.byoHint.provider, "anthropic");
    assert.match(out.result.byoHint.message, /You have a Anthropic Claude key saved, but Private mode keeps every model call on Concord's brain\. Switch to High Power/);
    assert.deepEqual(out.result.byoHint.action, { label: "Change brain mode", href: "/lenses/byo-keys" });

    ctx.actor.brainMode = "high_power";
    const hp = (await lensRun("code", "codebase-chat", { params: { projectId: PID, message: "hint?" } }, ctx)).result;
    assert.equal(hp.reply, "answer");
    assert.equal(hp.byoHint, undefined, "in High Power the key is used, so there is nothing to say");
    db.prepare("DELETE FROM user_brain_overrides WHERE user_id = ?").run(uid);
    ctx.actor.brainMode = "private";
    const none = (await lensRun("code", "codebase-chat", { params: { projectId: PID, message: "hint?" } }, ctx)).result;
    assert.equal(none.reply, "answer");
    assert.equal(none.byoHint, undefined, "no saved key, no hint");
  });
});

// ── The SSE route ───────────────────────────────────────────────────
function parseSse(text) {
  return text.split("\n\n").filter((b) => b.includes("event:")).map((b) => {
    const ev = /event: (.*)/.exec(b)[1];
    const data = JSON.parse(/data: (.*)/.exec(b)[1]);
    return { ev, data };
  });
}

async function serve(env, runLensFor) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { id: "u-ask", role: "member" }; next(); });
  mountConcordCodeRoutes({ app, db: null, env, jobs: { sweep() {} }, runLensFor });
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

describe("POST /api/concord-code/ask/stream", () => {
  it("off by default: 404, so the client uses the non-streaming Ask", async () => {
    const s = await serve({}, async () => { throw new Error("must not run"); });
    const r = await fetch(`${s.url}/api/concord-code/ask/stream`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId: "p", message: "q" }) });
    assert.equal(r.status, 404);
    assert.equal((await r.json()).error, "ask_stream_off");
    await s.close();
  });

  it("on: context, deltas, then done with the macro's result", async () => {
    let seen = null;
    const s = await serve({ CONCORD_CODE_ASK_STREAM: "1" }, async (req, domain, action, params, extra) => {
      seen = { user: req.user.id, domain, action, params };
      extra.stream.onContext({ contextFiles: ["src/a.js"] });
      extra.stream.onDelta("Hel");
      extra.stream.onDelta("lo");
      return { ok: true, result: { reply: "Hello", contextFiles: ["src/a.js"] } };
    });
    const r = await fetch(`${s.url}/api/concord-code/ask/stream`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId: "p", message: "q", history: [], extra: "ignored" }) });
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type"), /text\/event-stream/);
    const events = parseSse(await r.text());
    assert.deepEqual(events.map((e) => e.ev), ["context", "delta", "delta", "done"]);
    assert.equal(events[1].data.text + events[2].data.text, "Hello");
    assert.deepEqual(events[3].data, { ok: true, result: { reply: "Hello", contextFiles: ["src/a.js"] } });
    assert.deepEqual(seen, { user: "u-ask", domain: "code", action: "codebase-chat", params: { projectId: "p", message: "q", history: [] } });
    await s.close();
  });

  it("a refusal from the lens path ends the stream as done:{ok:false}", async () => {
    const s = await serve({ CONCORD_CODE_ASK_STREAM: "1" }, async () => ({ ok: false, error: "authentication required", status: 401 }));
    const r = await fetch(`${s.url}/api/concord-code/ask/stream`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId: "p", message: "q" }) });
    const events = parseSse(await r.text());
    assert.deepEqual(events, [{ ev: "done", data: { ok: false, error: "authentication required" } }]);
    await s.close();
  });

  it("closing the request aborts the signal the macro was given", async () => {
    let signal = null;
    let resolveRun;
    const s = await serve({ CONCORD_CODE_ASK_STREAM: "1" }, (_req, _d, _a, _p, extra) => {
      signal = extra.stream.signal;
      extra.stream.onDelta("x");
      return new Promise((r) => { resolveRun = r; signal.addEventListener("abort", () => r({ ok: false, error: "cancelled" }), { once: true }); });
    });
    const ac = new AbortController();
    const r = await fetch(`${s.url}/api/concord-code/ask/stream`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId: "p", message: "q" }), signal: ac.signal });
    const reader = r.body.getReader();
    await reader.read(); // the first delta
    ac.abort();
    for (let i = 0; i < 40 && !signal.aborted; i++) await sleep(25);
    assert.equal(signal.aborted, true);
    resolveRun?.({ ok: false });
    await s.close();
  });
});
