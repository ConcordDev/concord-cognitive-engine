// D1: preview filtering (no tool markers/secrets), agent-loop stop
// signal + live preview of the final round.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { createPreviewFilter, stripPreviewSecrets } from "../lib/chat/preview-filter.js";
import { runAgentLoop } from "../lib/chat-agent.js";

describe("preview filter", () => {
  it("strips tool markers split across deltas and secrets", () => {
    const out = [];
    const f = createPreviewFilter((t) => out.push(t));
    f.push("Hello [TOOL_");
    f.push('CALL: {"tool":"web_search","params":{"q":"x"}}] world');
    f.push(" key sk-1234567890abcdef and Bearer abc.def-123 done");
    f.end();
    const text = out.join("");
    assert.ok(!text.includes("TOOL_CALL"), text);
    assert.ok(!text.includes("web_search"), text);
    assert.ok(!text.includes("sk-1234"), text);
    assert.ok(!text.includes("abc.def"), text);
    assert.ok(text.includes("Hello"), text);
    assert.ok(text.includes("world"), text);
  });
  it("stripPreviewSecrets redacts credential shapes, keeps prose", () => {
    assert.equal(stripPreviewSecrets("the api_key=supersecretvalue ok"),
      "the api_key=[redacted] ok");
    assert.equal(stripPreviewSecrets("plain answer"), "plain answer");
  });
});

describe("agent loop stop + preview", () => {
  it("aborted signal stops before any brain call", async () => {
    const db = new Database(":memory:");
    let brainCalls = 0;
    const ac = new AbortController(); ac.abort();
    const r = await runAgentLoop({
      db, userId: "u1", message: "hi", runMacro: async () => ({ ok: true }),
      lensActions: new Map(), history: [],
      opts: { signal: ac.signal, brainChat: async () => { brainCalls++; return { ok: true, text: "x" }; } },
    });
    assert.equal(brainCalls, 0);
    assert.equal(r.ok, false);
    assert.equal(r.error, "stopped");
  });
  it("onPreview receives filtered live deltas; final answer is checked text", async () => {
    const db = new Database(":memory:");
    const preview = [];
    const r = await runAgentLoop({
      db, userId: "u1", message: "hi", runMacro: async () => ({ ok: true }),
      lensActions: new Map(), history: [],
      opts: {
        onPreview: (t) => preview.push(t),
        brainChat: async ({ opts }) => {
          opts?.onDelta?.("Draft [TOOL_CALL: {\"tool\":\"x\"}] ");
          opts?.onDelta?.("answer sk-1234567890abcdef");
          return { ok: true, text: "Final checked answer." };
        },
      },
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.answer, "Final checked answer.");
    const p = preview.join("");
    assert.ok(p.includes("Draft"), p);
    assert.ok(!p.includes("TOOL_CALL") && !p.includes("sk-1234"), p);
  });
});
