// Planner reliability: a novel build must fail fast and plainly, retry a
// transient failure once with feedback, and never compile a plan with bare
// or absurd dimensions or an unknown material. The planner is mocked in
// every test — no live LLM.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  planBuild, validatePlannerIr, PLANNER_TIMEOUT_MS, PLANNER_FALLBACK_SUGGESTIONS,
} from "../lib/conkay/build/planner.js";
import { buildFromBrief } from "../lib/conkay/build/index.js";

const plan = (patch = {}) => JSON.stringify({
  summary: "a plate",
  ir: {
    design: { id: "plate", name: "plate" },
    nodes: [{
      id: "P1", kind: "Part", name: "plate", material: "steel-a36",
      position: { x: 0, y: 0, z: 0 },
      geometry: { shape: "box", length: "200 mm", width: "100 mm", height: "10 mm" },
      ...patch,
    }],
    edges: [],
  },
  lookups: [], questions: [], assumptions: [],
});
const NOVEL = "a hinged greenhouse vent opener with a wax cylinder";

test("default planner timeout is bounded well under the old 180 s", () => {
  assert.equal(PLANNER_TIMEOUT_MS, 60000);
  assert.ok(PLANNER_TIMEOUT_MS < 180000);
});

test("a hanging planner times out fast with a plain code and fallback suggestions", async () => {
  let calls = 0;
  const started = Date.now();
  const r = await planBuild({
    brief: NOVEL, timeoutMs: 50, lookup: null,
    chat: () => { calls++; return new Promise(() => {}); }, // never answers
  });
  const elapsed = Date.now() - started;
  assert.equal(r.ok, false);
  assert.equal(r.error, "planner_timeout");
  assert.match(r.message, /timed out/i);
  assert.match(r.message, /nothing was built/i);
  assert.deepEqual(r.suggestions, [...PLANNER_FALLBACK_SUGGESTIONS]);
  assert.equal(calls, 2, "one retry, then it stops — never a silent hang");
  assert.ok(elapsed < 1500, `bounded by the injected timeout, took ${elapsed} ms`);
});

test("a flaky planner succeeds on the one retry, with the failure fed back", async () => {
  const seen = [];
  let calls = 0;
  const r = await planBuild({
    brief: NOVEL, timeoutMs: 1000, lookup: null,
    chat: async (messages) => {
      calls++;
      seen.push(messages.at(-1).content);
      return calls === 1 ? { ok: false, error: "503 upstream unavailable" } : { ok: true, text: plan() };
    },
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(calls, 2);
  assert.match(seen[1], /previous planning call failed \(503 upstream unavailable\)/);
});

test("a throwing planner is a transient failure value, retried once", async () => {
  let calls = 0;
  const r = await planBuild({
    brief: NOVEL, timeoutMs: 1000, lookup: null,
    chat: async () => { calls++; if (calls === 1) throw new Error("socket reset"); return { ok: true, text: plan() }; },
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(calls, 2);
});

test("budget is terminal: distinct code, no retry spend, suggestions present", async () => {
  let calls = 0;
  const r = await planBuild({
    brief: NOVEL, timeoutMs: 1000, lookup: null,
    chat: async () => { calls++; return { ok: false, error: "byo_budget_exceeded" }; },
  });
  assert.equal(r.ok, false);
  assert.equal(r.error, "planner_budget");
  assert.match(r.message, /budget/i);
  assert.equal(calls, 1, "a budget stop is never retried");
  assert.ok(r.suggestions.length >= 3);
});

test("brains off on a novel design: honest fast no_model with suggestions", async () => {
  let calls = 0;
  const r = await planBuild({
    brief: NOVEL, timeoutMs: 1000, lookup: null,
    chat: async () => { calls++; return { ok: false, error: "no_model" }; },
  });
  assert.equal(r.ok, false);
  assert.equal(r.error, "no_model");
  assert.match(r.message, /can't reach it right now/);
  assert.equal(calls, 1, "no model is terminal, not retried");
  assert.deepEqual(r.suggestions, [...PLANNER_FALLBACK_SUGGESTIONS]);

  const noChat = await planBuild({ brief: NOVEL, lookup: null });
  assert.equal(noChat.ok, false);
  assert.equal(noChat.error, "no_model");
  assert.ok(noChat.suggestions.length >= 3);
});

test("provider tool-format failure gets its own code after the retry", async () => {
  let calls = 0;
  const r = await planBuild({
    brief: NOVEL, timeoutMs: 1000, lookup: null,
    chat: async () => { calls++; return { ok: false, error: "invalid tool call format" }; },
  });
  assert.equal(r.ok, false);
  assert.equal(r.error, "planner_format");
  assert.equal(calls, 2);
  assert.ok(r.suggestions.length >= 3);
});

test("a reply that is never JSON ends as planner_format, not a silent plan_invalid", async () => {
  let calls = 0;
  const r = await planBuild({
    brief: NOVEL, timeoutMs: 1000, lookup: null,
    chat: async () => { calls++; return { ok: true, text: "Sure! Here is your vent opener, it will be lovely." }; },
  });
  assert.equal(r.ok, false);
  assert.equal(r.error, "planner_format");
  assert.match(r.message, /format I could not use/);
  assert.ok(calls <= 4, `repair loop is bounded, got ${calls} calls`);
  assert.ok(r.suggestions.length >= 3);
});

test("a bare-unit dimension is rejected naming the field, then repaired", async () => {
  const seen = [];
  const replies = [
    plan({ geometry: { shape: "box", length: 200, width: "100 mm", height: "10 mm" } }),
    plan(),
  ];
  const r = await planBuild({
    brief: NOVEL, timeoutMs: 1000, lookup: null,
    chat: async (messages) => { seen.push(messages.at(-1).content); return { ok: true, text: replies.shift() }; },
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(seen[1], /nodes\(P1\)\.geometry\.length: bare number 200 has no unit/);
});

test("an absurd dimension is refused, never compiled at that scale", async () => {
  const seen = [];
  const r = await planBuild({
    brief: NOVEL, timeoutMs: 1000, lookup: null,
    chat: async (messages) => {
      seen.push(messages.at(-1).content);
      return { ok: true, text: plan({ geometry: { shape: "box", length: "200000 mm", width: "100 mm", height: "10 mm" } }) };
    },
  });
  assert.equal(r.ok, false);
  assert.equal(r.error, "plan_invalid");
  assert.match(r.errors.join(" "), /nodes\(P1\)\.geometry\.length: dimension "200000 mm" is absurd/);
  assert.match(seen[1], /absurd/, "the absurdity is fed back for repair");
  assert.ok(r.suggestions.length >= 3);
});

test("an unknown material is rejected naming it; aliases and defined-with-category pass", async () => {
  const r = await planBuild({
    brief: NOVEL, timeoutMs: 1000, lookup: null,
    chat: async () => ({ ok: true, text: plan({ material: "unobtainium-xyz" }) }),
  });
  assert.equal(r.ok, false);
  assert.equal(r.error, "plan_invalid");
  assert.match(r.errors.join(" "), /unknown material "unobtainium-xyz"/);

  // Alias through the existing registry.
  assert.deepEqual(validatePlannerIr(JSON.parse(plan({ material: "A36" })).ir), []);
  // Defined in the plan with a category and a sourced value.
  const defined = JSON.parse(plan({ material: "white-pine" })).ir;
  defined.materials = { "white-pine": { label: "Eastern white pine", category: "wood",
    density: { value: "350 kg/m3", source: "OpenStax University Physics 1, Table 14.1" } } };
  assert.deepEqual(validatePlannerIr(defined), []);
  // A hollow definition (no category, no sourced property) defines nothing.
  const hollow = JSON.parse(plan({ material: "mystery" })).ir;
  hollow.materials = { mystery: { label: "Mystery" } };
  assert.match(validatePlannerIr(hollow).join(" "), /materials\.mystery: defined with neither a category/);
});

test("every fallback suggestion builds deterministically with the brains off", async () => {
  for (const brief of PLANNER_FALLBACK_SUGGESTIONS) {
    const r = await buildFromBrief({
      brief, lookup: null, settle: false,
      chat: async () => { throw new Error("the model must not be called for a known family"); },
    });
    assert.equal(r.ok, true, `${brief}: ${JSON.stringify(r.errors || r.message || r.error)}`);
  }
});

test("a used-up AI allowance says so in its own words, once, never \"can't reach\"", async () => {
  for (const error of ["ai_allowance_person", "free_brain_ai_allowance_site", "ai_allowance_unavailable", "free_brain_daily_limit"]) {
    let calls = 0;
    const r = await planBuild({
      brief: NOVEL, lookup: null,
      chat: async () => { calls++; return { ok: false, error, message: "You've used today's free AI. It resets at 00:00 UTC." }; },
    });
    assert.equal(r.error, "planner_budget", error);
    assert.equal(calls, 1, "no second try at a limit");
    assert.match(r.message, /used today's free AI\. It resets at 00:00 UTC\. Nothing was built\./);
    assert.doesNotMatch(r.message, /can't reach/);
  }
});
