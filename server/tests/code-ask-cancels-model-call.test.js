// Ask (code.codebase-chat), the multi-file plan and tab-completion cancel their
// model call when they stop waiting, and Ask reports why no model answered.
//
// Before: they wrapped ctx.llm.chat in a timeout that only stopped waiting, so
// the model call kept its slot in the server's model queue until the model's
// own 120s timeout (and a burst of them stalled every chat on the server). And
// a failed model call came back as ok:true with a "(no response)" reply.
//
// The model here is a stub ctx.llm.chat that records the signal it was given.
//
// Run:
//   NODE_ENV=test node --test --import=./tests/preload/no-egress.mjs --test-timeout=300000 tests/code-ask-cancels-model-call.test.js
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { lensRun, depthCtx } from "./depth/_harness.js";

process.env.CONCORD_CODE_LLM_DEADLINE_MS = "400";

function hangingModel() {
  const seen = { calls: 0, aborted: 0 };
  const chat = (args) => {
    seen.calls++;
    return new Promise((resolve) => {
      if (!args.signal) return; // never settles: nothing can cancel it
      args.signal.addEventListener("abort", () => { seen.aborted++; resolve({ ok: false, error: "aborted" }); }, { once: true });
    });
  };
  return { seen, chat };
}

describe("code: model calls are cancelled when the caller stops waiting", () => {
  let ctx;
  const PID = "ask-cancel-proj";
  before(async () => {
    ctx = await depthCtx("code-ask-cancel");
    await lensRun("code", "files-write", { params: { projectId: PID, path: "src/auth.js", content: "export function login(user) { return !!user; }\n" } }, ctx);
  });

  it("Ask: past the deadline the model call is aborted and the reply says so", async () => {
    const m = hangingModel();
    ctx.llm = { enabled: true, chat: m.chat };
    const r = await lensRun("code", "codebase-chat", { params: { projectId: PID, message: "What does login do?" } }, ctx);
    const out = r.result;
    assert.equal(out.ok, false);
    assert.equal(out.error, "timeout");
    assert.match(out.message, /^No answer within 1s; the model call was cancelled\.$/);
    assert.equal(m.seen.calls, 1);
    assert.equal(m.seen.aborted, 1, "the model call itself was cancelled, not just abandoned");
  });

  it("Ask: a failed model call is an error with its reason, not '(no response)'", async () => {
    const limit = { provider: "openai", error: "byo_budget_exceeded", message: "You're over your cap.", action: { label: "Change your limits", href: "/lenses/byo-keys" } };
    ctx.llm = { enabled: true, chat: async () => ({ ok: false, error: "byo_budget_exceeded", message: "You're over your cap.", byoLimit: limit }) };
    const r = await lensRun("code", "codebase-chat", { params: { projectId: PID, message: "What does login do?" } }, ctx);
    const out = r.result;
    assert.equal(out.ok, false);
    assert.equal(out.error, "byo_limit");
    assert.equal(out.message, "You're over your cap.");
    assert.deepEqual(out.byoLimit, limit);

    ctx.llm = { enabled: true, chat: async () => ({ ok: false, error: "fetch failed" }) };
    const r2 = (await lensRun("code", "codebase-chat", { params: { projectId: PID, message: "again" } }, ctx)).result;
    assert.equal(r2.ok, false);
    assert.equal(r2.error, "fetch failed");
    assert.doesNotMatch(JSON.stringify(r2), /no response/);
  });

  it("tab-completion: past its 3.5s deadline the model call is aborted", async () => {
    const m = hangingModel();
    ctx.llm = { enabled: true, chat: m.chat };
    const r = await lensRun("code", "tab-completion", { params: { prefix: "function add(a, b) {", language: "javascript" } }, ctx);
    assert.equal(r.result?.result?.completion ?? r.result?.completion, "");
    assert.equal(m.seen.aborted, 1);
  });

  it("multi-file plan: past the deadline the model call is aborted", async () => {
    const m = hangingModel();
    ctx.llm = { enabled: true, chat: m.chat };
    await lensRun("code", "multi-file-plan", { params: { projectId: PID, prompt: "rename login to signIn", useRetrieval: true } }, ctx);
    assert.equal(m.seen.calls, 1);
    assert.equal(m.seen.aborted, 1);
  });
});
