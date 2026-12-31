// D1: deadline through planner/lookups, prompt slimming measured,
// trusted-note cap, parallel lookups.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { planBuild } from "../lib/conkay/build/planner.js";
import { buildFromBrief } from "../lib/conkay/build/index.js";
import { sanitizeAgentHistory, trustedNote } from "../lib/chat/agent-history-sanitize.js";
import { TOOL_SCHEMA_BLOCK, AGENT_TOOL_NAMES, selectToolSchemaBlock } from "../lib/chat-agent.js";

const planJson = (lookups = []) => JSON.stringify({
  summary: "box", lookups,
  ir: { design: { id: "d1", name: "Box" }, nodes: [], edges: [] },
});

describe("planner deadline + parallel lookups", () => {
  it("continuation calls are bounded by remaining budget, not full bound", async () => {
    let calls = 0;
    const chat = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 60));
      return { ok: true, text: calls === 1 ? '{"summary":"cut off' : planJson() };
    };
    const t0 = Date.now();
    const r = await planBuild({ brief: "a thing", chat, lookup: null, timeoutMs: 5000, budgetMs: 90 });
    assert.ok(Date.now() - t0 < 400, `took ${Date.now() - t0}ms`);
    assert.equal(r.ok, false);
  });
  it("lookups run in parallel, order preserved", async () => {
    let active = 0; let maxActive = 0;
    const lookup = async (q) => {
      active++; maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, q === "a" ? 50 : 5));
      active--;
      return { ok: true, results: [{ book: `Book ${q}`, section: "1", passage: `value ${q}` }] };
    };
    let calls = 0;
    const chat = async (messages) => {
      calls++;
      if (calls === 1) return { ok: true, text: planJson([{ query: "a", for: "x" }, { query: "b", for: "y" }]) };
      const last = messages[messages.length - 1].content;
      assert.ok(last.indexOf("Book a") < last.indexOf("Book b"), "order preserved");
      return { ok: true, text: planJson() };
    };
    const r = await planBuild({ brief: "a thing", chat, lookup, timeoutMs: 5000 });
    assert.equal(maxActive, 2, "lookups overlapped");
    assert.ok(r.sources?.length === 2 || r.ok === false, JSON.stringify(r).slice(0, 200));
  });
  it("buildFromBrief passes deadline budget to the planner", async () => {
    const chat = async () => { await new Promise((r) => setTimeout(r, 80)); return { ok: true, text: planJson() }; };
    const t0 = Date.now();
    const r = await buildFromBrief({
      brief: "a novel widget of some kind", chat, lookup: async () => ({ ok: true, results: [] }),
      timeoutMs: 5000, deadlineMs: Date.now() + 60, settle: false,
    });
    assert.ok(Date.now() - t0 < 500, `took ${Date.now() - t0}ms`);
    assert.equal(r.ok, false);
  });
});

describe("trusted note cap", () => {
  it("huge trusted notes are capped with a truncation marker", () => {
    const big = trustedNote("x".repeat(100000));
    const out = sanitizeAgentHistory([big, { role: "user", content: "hi" }]);
    const total = out.reduce((a, m) => a + m.content.length, 0);
    assert.ok(total <= 30000, `total ${total}`);
    assert.ok(out.some((m) => m.content.includes("truncated")), "marker present");
  });
});

describe("prompt slimming measured", () => {
  const questions = [
    ["what is the capital of France?", []],
    ["design a steel shelf that holds 40 lb", ["conkay_build"]],
    ["search the web for today's news", ["web_search"]],
    ["generate an image of a cat", ["generate_image"]],
    ["run the accounting aging report", ["list_lens_actions", "run_lens_action"]],
  ];
  it("names every tool for any request, so no wording hides one", () => {
    for (const q of ["make me a logo for my bakery", "sketch a dragon", "turn that into a pdf",
      "summarize https://example.com", "is it going to rain tomorrow", "make a figurine of my cat", "hi"]) {
      for (const surface of ["chat", "conkay"]) {
        const slim = selectToolSchemaBlock({ message: q, surface, role: "founder", env: { CONCORD_POD_JOBS: "1" } });
        const missing = AGENT_TOOL_NAMES.filter((t) => !new RegExp(`\\b${t}\\b`).test(slim));
        assert.deepEqual(missing, [], `${surface}: ${q}`);
      }
    }
  });
  it("doesn't offer run_python as available when the account can't run it", () => {
    const slim = selectToolSchemaBlock({ message: "plot this", role: "member", env: {} });
    assert.doesNotMatch(slim, /run_python \(/);
  });
  it("relevant tools retained, block much smaller than full", () => {
    for (const [q, must] of questions) {
      const slim = selectToolSchemaBlock({ message: q });
      for (const t of must) assert.ok(slim.includes(`- ${t}:`), `${q} keeps ${t}`);
      assert.ok(slim.length < TOOL_SCHEMA_BLOCK.length * 0.6,
        `${q}: ${slim.length} vs ${TOOL_SCHEMA_BLOCK.length}`);
    }
  });
});
