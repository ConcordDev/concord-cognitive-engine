// AI cost controls, PR 5: the free conscious-brain budget holds on the real
// chat surface. Boots server.js through the depth harness and drives
// chat.respond (ctx.llm.chat's local path, its direct-brain fallback and the
// no-ctx.llm direct branch are all budgeted in server.js). The brain is a
// fetch stub that answers like Ollama, so the test sees every brain call.
//
// One it() on purpose: a second chat.respond in a sibling test races the
// harness teardown (see tests/chat-ai-unavailable.test.js).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { macroRuntime } from "../depth/_harness.js";
import { setSetting } from "../../lib/ai-cost-settings.js";

describe("chat.respond and the free conscious-brain budget", () => {
  it("spent: no brain call and a clear message; raised: the brain answers again, with no restart", async () => {
    const { runMacro, STATE, ctx } = await macroRuntime("free-brain-chat");
    const db = ctx.db || STATE.db || globalThis._concordDB;
    assert.ok(db, "the harness exposes the server DB");
    const originalFetch = globalThis.fetch;
    let brainCalls = 0;
    globalThis.fetch = async (url, opts) => {
      const u = typeof url === "string" ? url : (url && url.url) || String(url);
      if (u.includes("/api/chat")) {
        brainCalls++;
        return new Response(JSON.stringify({ model: "local-test", message: { role: "assistant", content: "Budget test answer." }, done: true, done_reason: "stop", prompt_eval_count: 5, eval_count: 4 }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return originalFetch(url, opts);
    };
    try {
      assert.equal(setSetting(db, "conscious_free.platform_daily_calls", 0).ok, true);
      const refused = await runMacro("chat", "respond", { sessionId: `sess-budget-${ctx.actor.userId}`, message: "Reply with just the word OK.", brainOverride: "conscious" }, ctx);
      assert.equal(brainCalls, 0, "a spent budget reaches no brain, not even the direct fallback");
      assert.match(String(refused.reply), /resets at 00:00 UTC/);
      const refusedRow = db.prepare("SELECT refused FROM ai_usage_daily WHERE scope = 'conscious_free' AND subject = '*' ORDER BY day DESC LIMIT 1").get();
      assert.ok(refusedRow?.refused >= 1, "the refusal is counted in the database");

      assert.equal(setSetting(db, "conscious_free.platform_daily_calls", 1000).ok, true);
      const served = await runMacro("chat", "respond", { sessionId: `sess-budget2-${ctx.actor.userId}`, message: "Reply with just the word OK.", brainOverride: "conscious" }, ctx);
      assert.ok(brainCalls >= 1, "the raised budget lets the brain answer");
      assert.doesNotMatch(String(served.reply), /resets at 00:00 UTC/);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
