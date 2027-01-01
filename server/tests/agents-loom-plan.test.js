// Agents plan a run from its goal: the language model picks steps from the
// agent's own working tools; nothing runs until the person starts the run.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerAgentsActions, { parseLoomPlan } from "../domains/agents.js";

const ACTIONS = new Map();
const call = (name, ctx, input = {}) => ACTIONS.get(name)(ctx, { data: input }, input);
before(() => { registerAgentsActions((_d, name, fn) => ACTIONS.set(name, fn)); });
beforeEach(() => { globalThis._concordSTATE = {}; });
const who = { actor: { userId: "plan-a" }, userId: "plan-a" };
const withLlm = (text) => ({ ...who, llm: { chat: async () => ({ text, model: "test-model" }) } });

async function agentWith(tools) {
  return (await call("loom-agent-save", who, { name: "Researcher", goal: "Find PLA bed temperatures", tools, budgetTokens: 5000 })).result.agent;
}

describe("agents plan from the goal", () => {
  it("returns the model's steps, limited to the agent's working tools, and starts nothing", async () => {
    const agent = await agentWith(["web_search", "summarize", "dtu_create", "db_query"]);
    const reply = '```json\n[{"tool":"web_search","input":"PLA bed temperature maker guidance"},{"tool":"db_query","input":"x"},{"tool":"summarize","input":"Give the usual range"},{"tool":"dtu_create","input":"Save the range as a card"}]\n```';
    const r = await call("loom-plan", withLlm(reply), { agentId: agent.id, goal: "Find the PLA bed temperature and save it" });
    assert.equal(r.ok, true);
    assert.deepEqual(r.result.steps.map((s) => s.tool), ["web_search", "summarize", "dtu_create"]);
    assert.equal(r.result.steps[2].waits, true);
    assert.equal(r.result.steps[0].label, "Search the web");
    assert.equal((await call("loom-board", who, {})).result.totalRuns, 0);
  });
  it("says so when there is no language model, instead of inventing a plan", async () => {
    const agent = await agentWith(["web_search"]);
    const r = await call("loom-plan", who, { agentId: agent.id, goal: "Anything" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "llm_unavailable");
  });
  it("refuses an unreadable answer rather than guessing steps", async () => {
    const agent = await agentWith(["web_search"]);
    const r = await call("loom-plan", withLlm("I would search the web."), { agentId: agent.id, goal: "Anything" });
    assert.equal(r.error, "plan_unreadable");
  });
  it("parseLoomPlan keeps only allowed tools, drops empty inputs and caps at 8", () => {
    const many = JSON.stringify(Array.from({ length: 12 }, (_, i) => ({ tool: "summarize", input: `step ${i}` })));
    assert.equal(parseLoomPlan(many, ["summarize"]).length, 8);
    assert.deepEqual(parseLoomPlan('[{"tool":"summarize","input":""},{"tool":"rm","input":"x"}]', ["summarize"]), []);
  });
});

describe("agents run delete", () => {
  it("deletes a finished run, refuses one still waiting, and only touches your own", async () => {
    const agent = (await call("loom-agent-save", who, { name: "Filer", goal: "Find notes", tools: ["dtu_read", "dtu_create"], budgetTokens: 5000 })).result.agent;
    const done = (await call("loom-run-start", who, { agentId: agent.id, goal: "Find notes", steps: [{ tool: "dtu_read", input: "crates" }] })).result.run;
    const waiting = (await call("loom-run-start", who, { agentId: agent.id, goal: "Save a note", steps: [{ tool: "dtu_create", input: "a note" }] })).result.run;
    assert.equal(waiting.status, "waiting_approval");
    const other = { actor: { userId: "plan-b" }, userId: "plan-b" };
    assert.equal((await call("loom-run-delete", other, { runId: done.id })).error, "run not found");
    assert.equal((await call("loom-run-delete", who, { runId: waiting.id })).error, "run_in_progress");
    const r = await call("loom-run-delete", who, { runId: done.id });
    assert.equal(r.result.deleted, done.id);
    assert.equal((await call("loom-board", who, {})).result.totalRuns, 1);
  });
});
