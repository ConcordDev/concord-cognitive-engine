import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { memDb, fakeExec } from "./_helpers.js";
import { runAgentOnCore, withClosingSummary } from "../../lib/cockpit/agents-run.js";
import { planRun } from "../../lib/cockpit/planner.js";
import { createMockModel } from "../../lib/cockpit/mock-model.js";
import { getRun, listSteps } from "../../lib/cockpit/run-store.js";
import { driveRun } from "../../lib/cockpit/engine.js";

const saved = process.env.CONCORD_COCKPIT_RUNS;
before(() => { process.env.CONCORD_COCKPIT_RUNS = "1"; });
after(() => { if (saved === undefined) delete process.env.CONCORD_COCKPIT_RUNS; else process.env.CONCORD_COCKPIT_RUNS = saved; });

const st = (i, tool, goal) => ({ key: `s${i}`, goal, tool, args: null, expects: [], dependsOn: [], required: true });

test("resume preserves the agent's tool list even for a fully bound step", async () => {
  const db = memDb();
  const exec = fakeExec({ web_search: [{ ok: true, result: { title: "not expected" } }] });
  const r = await runAgentOnCore({
    db, userId: "u1", goal: "notes only", allowTools: ["dtu_search"], maxSteps: 2, deadlineMs: 1,
    deps: { planRun: async () => ({ ok: true, steps: [{ ...st(1, "web_search", "search"), args: { query: "notes" } }] }) },
  });
  const resumed = await driveRun({ db, runId: r.cockpitRunId, owner: "pump", deps: { exec } });
  assert.equal(resumed.status, "failed");
  assert.equal(exec.calls.length, 0);
});

test("a capped agent preserves unfinished work without marking the prefix complete", async () => {
  const db = memDb();
  const exec = fakeExec({ web_search: [{ ok: true, result: { title: "report" } }] });
  const r = await runAgentOnCore({
    db, userId: "u1", goal: "research", allowTools: ["web_search"], maxSteps: 1,
    deps: { exec, planRun: async () => ({ ok: true, steps: [1, 2].map((i) => ({ ...st(i, "web_search", "search"), args: { query: `q${i}` } })) }) },
  });
  assert.equal(r.status, "paused");
  assert.equal(getRun(db, r.cockpitRunId).statusReason, "budget:steps");
  assert.equal(listSteps(db, r.cockpitRunId)[1].status, "pending");
  assert.equal(exec.calls.length, 1);
});

test("a tool-less agent plans one answer step (CC-PRE-06)", async () => {
  const r = await planRun({ db: memDb(), userId: "u1", goal: "write me a haiku", profile: "local-2b", lensActions: new Map(), allowTools: [] });
  assert.equal(r.steps.length, 1);
  assert.equal(r.steps[0].tool, "answer");
});

test("goal-shaped steps with different goals run in order", async () => {
  const db = memDb();
  const exec = fakeExec({ dtu_read: [{ tool: "dtu_read", ok: true, result: { title: "Beams", total: 1 } }], summarize: [{ tool: "summarize", ok: true, result: { text: "Beams carry load." } }] });
  const mock = createMockModel({ steps: {} });
  const r = await runAgentOnCore({
    db, userId: "u1", goal: "summarize my notes on beams", allowTools: ["dtu_read", "summarize"], maxSteps: 5,
    runMacro: async () => ({ ok: true }), lensActions: new Map(),
    deps: { planRun: async () => ({ ok: true, source: "template", steps: [st(1, "dtu_read", "read my notes on beams"), st(2, "summarize", "summarize what was read")] }), engineDeps: { exec, sleep: async () => {}, stepCall: (a) => mock.next(a) } },
  });
  assert.ok(r.cockpitRunId);
  assert.equal(r.steps.length, 2);
  assert.notEqual(r.steps[0].input, r.steps[1].input);
  assert.equal(r.steps[0].tool, "dtu_read");
  assert.ok(!r.steps.some((s) => s.tool === "classify"));
});

test("maxSteps caps the plan", async () => {
  const db = memDb();
  const exec = fakeExec({ dtu_read: [{ tool: "dtu_read", ok: true, result: { total: 1 } }] });
  const mock = createMockModel({ steps: {} });
  const r = await runAgentOnCore({
    db, userId: "u1", goal: "read a lot", allowTools: ["dtu_read"], maxSteps: 2,
    runMacro: async () => ({ ok: true }), lensActions: new Map(),
    deps: { planRun: async () => ({ ok: true, source: "template", steps: [1, 2, 3, 4].map((i) => st(i, "dtu_read", `read ${i}`)) }), engineDeps: { exec, sleep: async () => {}, stepCall: (a) => mock.next(a) } },
  });
  assert.ok(r.steps.length <= 2);
});

test("a plan that stops at a search gets a closing summarize step when summarize is allowed", () => {
  const goal = "Summarize recent news on cold-climate heat pumps in three bullet points";
  const plan = [st(1, "web_search", "search the news")];
  const out = withClosingSummary(plan, { allowTools: ["web_search", "summarize"], maxSteps: 5, goal });
  assert.equal(out.length, 2);
  assert.equal(out[1].tool, "summarize");
  assert.deepEqual(out[1].dependsOn, ["s1"]);
  assert.match(out[1].goal, /cold-climate heat pumps/);
  // not when summarize isn't allowed, the plan already ends by writing, or there's no room
  assert.equal(withClosingSummary(plan, { allowTools: ["web_search"], maxSteps: 5, goal }).length, 1);
  assert.equal(withClosingSummary([...plan, st(2, "summarize", "sum")], { allowTools: ["web_search", "summarize"], maxSteps: 5, goal }).length, 2);
  assert.equal(withClosingSummary([st(1, "answer", "a")], { allowTools: ["summarize"], maxSteps: 5, goal }).length, 1);
  assert.equal(withClosingSummary(plan, { allowTools: ["web_search", "summarize"], maxSteps: 1, goal }).length, 1);
});

test("the run materializes the closing summarize step after the search", async () => {
  const db = memDb();
  const r = await runAgentOnCore({
    db, userId: "u1", goal: "news on heat pumps in three bullets", allowTools: ["web_search", "summarize"], maxSteps: 5, deadlineMs: 1,
    deps: { planRun: async () => ({ ok: true, steps: [{ ...st(1, "web_search", "search"), args: { query: "heat pumps" } }] }) },
  });
  const steps = listSteps(db, r.cockpitRunId);
  assert.deepEqual(steps.map((x) => x.tool), ["web_search", "summarize"]);
  assert.deepEqual(steps[1].dependsOn, [steps[0].id]);
});
