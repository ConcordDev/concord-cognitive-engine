// CC-PRE-06 (CB-1591): a tool-less agent (tools: []) asked to "Reply with OK"
// must finish and return the answer text. The planner makes one tool-null step
// ("the engine answers in writing"); before the fix the engine ran that step
// through the tool-pick machinery, an answer-shaped reply was rejected as
// model_malformed, and the run parked at awaiting_confirm (needs_help) with
// empty output — approve looped it back to the same park.
import test from "node:test";
import assert from "node:assert/strict";
import { memDb, fakeExec } from "./_helpers.js";
import { runAgentOnCore } from "../../lib/cockpit/agents-run.js";
import { requestStepCall } from "../../lib/cockpit/step-llm.js";
import { createMockModel } from "../../lib/cockpit/mock-model.js";

const base = (deps) => ({
  db: memDb(), userId: "u1", goal: "Reply with OK", allowTools: [], maxSteps: 5,
  runMacro: async () => ({ ok: true }), lensActions: new Map(), deps,
});

test("tool-less run completes when the model answers in writing (mock step call)", async () => {
  const mock = createMockModel({ steps: { "*": [{ tool: "answer", args: { text: "OK" } }] } });
  const r = await runAgentOnCore(base({
    engineDeps: { exec: fakeExec({}), sleep: async () => {}, stepCall: (a) => mock.next(a) },
  }));
  assert.equal(r.status, "completed");
  assert.equal(r.steps.length, 1);
  assert.ok(String(r.steps[0].output).includes("OK"), `output was ${JSON.stringify(r.steps[0].output)}`);
});

test("tool-less run completes through the real step call (scripted brain picks answer)", async () => {
  const brainChat = async ({ opts }) => {
    const props = opts?.format?.properties || {};
    if (props.tool) return { ok: true, text: JSON.stringify({ tool: "answer", why: "nothing to operate" }), tokensIn: 5, tokensOut: 2 };
    if (props.text) return { ok: true, text: JSON.stringify({ text: "OK" }), tokensIn: 5, tokensOut: 2 };
    if (props.summary) return { ok: true, text: JSON.stringify({ summary: "OK" }), tokensIn: 5, tokensOut: 2 };
    if (props.question) return { ok: true, text: JSON.stringify({ question: "?" }), tokensIn: 5, tokensOut: 2 };
    return { ok: true, text: "{}", tokensIn: 5, tokensOut: 2 };
  };
  const r = await runAgentOnCore(base({
    engineDeps: { exec: fakeExec({}), sleep: async () => {}, stepCall: (a) => requestStepCall({ ...a, deps: { brainChat } }) },
  }));
  assert.equal(r.status, "completed");
  assert.ok(String(r.steps[0].output).includes("OK"), `output was ${JSON.stringify(r.steps[0].output)}`);
});

test("tool-less run still completes when the model picks done (control)", async () => {
  const mock = createMockModel({ steps: { "*": [{ tool: "done", args: { summary: "OK" } }] } });
  const r = await runAgentOnCore(base({
    engineDeps: { exec: fakeExec({}), sleep: async () => {}, stepCall: (a) => mock.next(a) },
  }));
  assert.equal(r.status, "completed");
  assert.ok(String(r.steps[0].output).includes("OK"));
});
