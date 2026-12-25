// ctx.llm.chat({ signal }): a caller that gives up frees its model-queue slot
// at once. Before: Ask (code.codebase-chat) stopped waiting after 25s but the
// model call kept its _llmQueue slot until the 120s model timeout, so a burst
// of Asks against an unreachable brain filled every slot and every chat on the
// server waited ~2 minutes, even after the brain came back.
//
// Boots server.js in-process with 4 queue slots and a stubbed brain that hangs
// until its request is aborted.
//
// Run:
//   NODE_ENV=test node --test --import=./tests/preload/no-egress.mjs --test-timeout=300000 tests/llm-chat-abort-frees-queue.test.js
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
// The harness imports server.js only when load() runs, so the env below is
// set before the server reads it.
import { load } from "./depth/_harness.js";

process.env.CONCORD_BEHAVIOR_TEST_LLM = "true"; // let the brains come up in test
// This file stubs the brain itself, so it must boot with brains on even when
// the job sets CONCORD_DISABLE_BRAINS=true (audits.yml does): that switch
// short-circuits brain init and every chat answers "conscious brain offline".
delete process.env.CONCORD_DISABLE_BRAINS;
process.env.LLM_CONCURRENCY = "4";
for (const b of ["CONSCIOUS", "SUBCONSCIOUS", "UTILITY", "REPAIR"]) process.env[`BRAIN_${b}_MODEL`] = "probe:latest";

let brainUp = false;
let openBrainCalls = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.endsWith("/api/tags")) return new Response(JSON.stringify({ models: [{ name: "probe:latest" }] }), { status: 200 });
  if (/\/api\/(chat|generate|pull)/.test(u)) {
    if (brainUp) {
      return new Response(JSON.stringify({ model: "probe", message: { role: "assistant", content: "pong" }, done: true, eval_count: 1, prompt_eval_count: 1 }), { status: 200 });
    }
    // Count only this file's requests (prompts "q0".."q5"); the server's own
    // background work may call the brain too.
    let mine = false;
    try { mine = (JSON.parse(String(init.body || "{}")).messages || []).some((m) => /^q\d$/.test(String(m.content))); } catch { mine = false; }
    if (mine) openBrainCalls++;
    return new Promise((_res, rej) => {
      init.signal?.addEventListener("abort", () => {
        if (mine) openBrainCalls--;
        const e = new Error("aborted"); e.name = "AbortError"; rej(e);
      }, { once: true });
    });
  }
  return realFetch(url, init);
};

const within = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r({ timedOut: true }), ms))]);

describe("ctx.llm.chat frees its queue slot when the caller aborts", () => {
  let chat;
  before(async () => {
    // These calls carry no signed-in caller; by default such work waits (lib/background-ai.js).
    process.env.CONCORD_AI_INTENSITY = "normal";
    const t = await load();
    await new Promise((r) => setTimeout(r, 4500)); // the brains are probed at T+3s
    const ctx = t.makeCtx({ user: { id: "abort-probe", role: "member", brainMode: "private" }, headers: {}, get() { return ""; } });
    chat = (args) => ctx.llm.chat(args);
  });

  it("aborted calls resolve at once and release every slot", async () => {
    const controllers = Array.from({ length: 6 }, () => new AbortController());
    const calls = controllers.map((ac, i) => chat({ messages: [{ role: "user", content: `q${i}` }], signal: ac.signal }));
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(openBrainCalls, 4, "4 slots are busy with the hanging brain; 2 calls wait in the queue");
    for (const ac of controllers) ac.abort();
    const results = await within(Promise.all(calls), 2000);
    assert.ok(!results.timedOut, "every aborted call resolved within 2s");
    for (const r of results) {
      assert.equal(r.ok, false);
      assert.equal(r.error, "aborted");
    }
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(openBrainCalls, 0, "the running model calls were aborted, not left holding slots");
  });

  it("once the brain is back, the next chat is answered right away", async () => {
    brainUp = true;
    const r = await within(chat({ messages: [{ role: "user", content: "ping" }] }), 3000);
    assert.ok(!r.timedOut, "no slot is still held by an abandoned call");
    assert.equal(r.ok, true);
    assert.equal(r.content, "pong");
  });

  it("an already-aborted signal never reaches the model", async () => {
    brainUp = true;
    const ac = new AbortController(); ac.abort();
    const r = await chat({ messages: [{ role: "user", content: "never" }], signal: ac.signal });
    assert.deepEqual({ ok: r.ok, error: r.error }, { ok: false, error: "aborted" });
  });
});
