// A Chat reply has room for a full answer, and one cut at the length limit is
// continued once. Background loops keep their smaller cap (PR-F2).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { runAgentLoop } from "../lib/chat-agent.js";
import { resolveAgentMaxTokens } from "../lib/chat-reply-policy.js";

const KEYS = ["CONCORD_AGENT_MAX_TOKENS", "CONCORD_CHAT_SELF_CONTINUE", "CONCORD_SELF_CONTINUE_KILL"];
const FIRST = "Concrete cracks because it shrinks as it dries. The outside dries first, so the surface is";
const REST = " pulled into tension while the core stays wet. Cut control joints early.";
let calls;
/** Stops at the limit on the first call, then does as told. */
const brain = (then) => async (a) => {
  calls.push(a);
  return calls.length === 1 ? { ok: true, text: FIRST, doneReason: "length" } : then(a);
};
const finish = async () => ({ ok: true, text: REST, doneReason: "stop" });
const ask = (opts, then = finish) => runAgentLoop({
  db: new Database(":memory:"), userId: "u1", message: "Why does concrete crack as it cures?",
  runMacro: async () => ({ ok: false }), lensActions: new Map(), opts: { brainChat: brain(then), ...opts },
});

beforeEach(() => { calls = []; for (const k of KEYS) delete process.env[k]; });

test("chat asks for 8,192 tokens, everything else for 4,096, and the setting still wins", async () => {
  await ask({ surface: "chat" });
  assert.equal(calls[0].opts.maxTokens, 8192);
  calls = [];
  await ask({});
  assert.equal(calls[0].opts.maxTokens, 4096);
  const with_ = (v) => resolveAgentMaxTokens({ surface: "chat", env: { CONCORD_AGENT_MAX_TOKENS: v } });
  assert.deepEqual([with_("6000"), with_("99999")], [6000, 16384]);
});

test("a chat reply cut at the limit is continued once and reads as one answer", async () => {
  const r = await ask({ surface: "chat" });
  assert.equal(calls.length, 2);
  assert.equal(r.answer, FIRST + REST);
  assert.equal(r.selfContinuation.rounds, 1);
});

test("a second cut is not chased: the reply ends on a whole sentence and says how to go on", async () => {
  const r = await ask({ surface: "chat" }, async () => ({ ok: true, text: " pulled into tension while the core stays wet. Then the", doneReason: "length" }));
  assert.equal(calls.length, 2);
  assert.match(r.answer, /stays wet\.\s+\*\(I stopped after 2 parts\. Say "continue"/);
});

test("a background loop, a kill switch or a request that opted out is left as it was", async () => {
  for (const opts of [{}, { surface: "chat", selfContinue: false }]) {
    calls = [];
    assert.equal((await ask(opts)).selfContinuation, undefined);
    assert.equal(calls.length, 1);
  }
  calls = [];
  process.env.CONCORD_SELF_CONTINUE_KILL = "1";
  await ask({ surface: "chat" });
  assert.equal(calls.length, 1);
});

test("with little time left the reply goes out as it is", async () => {
  await ask({ surface: "chat", deadlineMs: Date.now() + 12_000 });
  assert.equal(calls.length, 1);
});
