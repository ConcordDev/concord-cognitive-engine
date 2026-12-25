// ctx.llm.chat({ onDelta }) streams Concord's own brain's answer as it is
// written. A stream that keeps writing is not cut by the fixed total timeout;
// one that goes quiet is cancelled and frees its queue slot.
//
// Boots server.js in-process with a stubbed brain that streams NDJSON.
//
// Run:
//   NODE_ENV=test node --test --import=./tests/preload/no-egress.mjs --test-timeout=300000 tests/llm-chat-stream.test.js
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { load } from "./depth/_harness.js";

process.env.CONCORD_BEHAVIOR_TEST_LLM = "true";
// This file stubs the brain itself, so it must boot with brains on even when
// the job sets CONCORD_DISABLE_BRAINS=true (audits.yml does): that switch
// short-circuits brain init and every chat answers "conscious brain offline".
delete process.env.CONCORD_DISABLE_BRAINS;
process.env.LLM_CONCURRENCY = "2";
process.env.CONCORD_LLM_TIMEOUT_FLOOR_MS = "1000"; // the fixed total timeout
process.env.CONCORD_LLM_STREAM_IDLE_MS = "1500";
for (const b of ["CONSCIOUS", "SUBCONSCIOUS", "UTILITY", "REPAIR"]) process.env[`BRAIN_${b}_MODEL`] = "probe:latest";

const enc = new TextEncoder();
const line = (o) => enc.encode(JSON.stringify(o) + "\n");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The prompt picks the stub's behaviour: "slow" writes 6 pieces 400ms apart
// (2.4s in all, past the 1s total), "stall" writes one piece and goes quiet.
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.endsWith("/api/tags")) return new Response(JSON.stringify({ models: [{ name: "probe:latest" }] }), { status: 200 });
  if (/\/api\/(chat|generate|pull)/.test(u)) {
    let body = {};
    try { body = JSON.parse(String(init.body || "{}")); } catch { body = {}; }
    const prompt = String((body.messages || []).at(-1)?.content || "");
    if (!["slow", "stall"].includes(prompt)) {
      return new Response(JSON.stringify({ model: "probe", message: { role: "assistant", content: "pong" }, done: true }), { status: 200 });
    }
    if (!body.stream) {
      return new Response(JSON.stringify({ model: "probe", message: { role: "assistant", content: "whole" }, done: true }), { status: 200 });
    }
    const stream = new ReadableStream({
      async start(c) {
        const onAbort = () => { try { c.error(Object.assign(new Error("aborted"), { name: "AbortError" })); } catch { /* closed */ } };
        init.signal?.addEventListener("abort", onAbort, { once: true });
        if (prompt === "stall") {
          c.enqueue(line({ model: "probe", message: { role: "assistant", content: "first" }, done: false }));
          return; // never writes again; only an abort ends it
        }
        for (let i = 0; i < 6; i++) {
          await sleep(400);
          if (init.signal?.aborted) return;
          c.enqueue(line({ model: "probe", message: { role: "assistant", content: `p${i} ` }, done: false }));
        }
        c.enqueue(line({ model: "probe", message: { role: "assistant", content: "" }, done: true, done_reason: "stop", prompt_eval_count: 5, eval_count: 6 }));
        c.close();
      },
    });
    return new Response(stream, { status: 200 });
  }
  return realFetch(url, init);
};

describe("ctx.llm.chat streams Concord's own brain", () => {
  let chat;
  before(async () => {
    // These calls carry no signed-in caller; by default such work waits (lib/background-ai.js).
    process.env.CONCORD_AI_INTENSITY = "normal";
    const t = await load();
    await sleep(4500); // the brains are probed at T+3s
    const ctx = t.makeCtx({ user: { id: "stream-probe", role: "member", brainMode: "private" }, headers: {}, get() { return ""; } });
    chat = (args) => ctx.llm.chat(args);
  });

  it("deltas arrive as written, and a stream longer than the fixed timeout completes", async () => {
    const deltas = [];
    const r = await chat({ messages: [{ role: "user", content: "slow" }], timeoutMs: 1000, onDelta: (d) => deltas.push(d) });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(deltas, ["p0 ", "p1 ", "p2 ", "p3 ", "p4 ", "p5 "]);
    assert.equal(r.content, deltas.join(""));
  });

  it("a stream that goes quiet is cancelled after the idle limit and frees its slot", async () => {
    const t0 = Date.now();
    const deltas = [];
    const r = await chat({ messages: [{ role: "user", content: "stall" }], onDelta: (d) => deltas.push(d) });
    const ms = Date.now() - t0;
    assert.deepEqual(deltas, ["first"]);
    assert.equal(r.ok, false);
    assert.ok(ms < 5000, `cancelled after ${ms}ms`);
    const after = await chat({ messages: [{ role: "user", content: "ping" }] });
    assert.equal(after.content, "pong");
  });

  it("__concordRunLensFor runs a lens action with extra server-side ctx (for streaming routes)", async () => {
    globalThis.__concordLensActions.set("streamprobe.echo", async (ctx, _a, p) => ({ ok: true, user: ctx.actor?.userId, hasStream: typeof ctx.stream?.onDelta === "function", p }));
    const req = { user: { id: "stream-probe", role: "member" }, headers: {}, get() { return ""; } };
    const r = await globalThis.__concordRunLensFor(req, "streamprobe", "echo", { q: 1 }, { stream: { onDelta: () => {} } });
    assert.equal(r.ok, true);
    assert.equal(r.user, "stream-probe");
    assert.equal(r.hasStream, true);
    assert.deepEqual(r.p, { q: 1 });
    const bad = await globalThis.__concordRunLensFor(req, "streamprobe", "echo", { q: Infinity });
    assert.equal(bad.ok, false);
    assert.equal(bad.status, 400);
    const missing = await globalThis.__concordRunLensFor(req, "streamprobe", "nope", {});
    assert.equal(missing.status, 404);
  });

  it("without onDelta the call is unchanged (not streamed)", async () => {
    const r = await chat({ messages: [{ role: "user", content: "slow" }] });
    assert.equal(r.content, "whole");
  });
});
