import test from "node:test";
import assert from "node:assert/strict";
import { memDb, fakeExec } from "./_helpers.js";
import * as store from "../../lib/cockpit/run-store.js";
import { tickRun, driveRun, resolveRefs, runProgress } from "../../lib/cockpit/engine.js";
import { createMockModel } from "../../lib/cockpit/mock-model.js";
import { planRun, materializePlan } from "../../lib/cockpit/planner.js";
import { makeExec } from "../../lib/cockpit/executor.js";
import { verifyStep } from "../../lib/cockpit/verifier.js";
import { applyDecision } from "../../lib/cockpit/confirm.js";

const sleep = async () => {};
const ok = (tool, result = { done: true }) => ({ tool, ok: true, result });
const fail = (tool, error) => ({ tool, ok: false, error });

function setup(steps, { mockFixture = { steps: {} }, table = {}, surface = "chat" } = {}) {
  const db = memDb();
  const { run } = store.createRun(db, { userId: "u1", surface, goal: "test goal", modelProfile: "local-2b" });
  store.insertSteps(db, run.id, 1, steps.map((s, i) => ({ id: `stp_${i + 1}`, expects: [], ...s })));
  const exec = fakeExec(table);
  const mock = createMockModel(mockFixture);
  const deps = { exec, sleep, stepCall: (a) => mock.next(a) };
  return { db, run, exec, mock, deps, drive: (extra = {}) => driveRun({ db, runId: run.id, owner: "t1", deps, ...extra }), get: () => store.getRun(db, run.id), steps: () => store.listSteps(db, run.id) };
}
const ws = (n, extra = {}) => ({ goal: `search ${n}`, tool: "web_search", args: { query: `q${n}` }, ...extra });

test("adaptive recovery rebinds one failed compute node without repeating its prefix or changing its checks", async (ctx) => {
  const saved = process.env.CONCORD_COCKPIT_ADAPTIVE;
  process.env.CONCORD_COCKPIT_ADAPTIVE = "1";
  ctx.after(() => { if (saved == null) delete process.env.CONCORD_COCKPIT_ADAPTIVE; else process.env.CONCORD_COCKPIT_ADAPTIVE = saved; });
  const t = setup([ws(1), {
    goal: "compute 2 plus 2", tool: "conkay_solve", args: { solver_id: "example" }, dependsOn: ["stp_1"],
    expects: [{ kind: "range", path: "value", min: 4, max: 4 }],
  }], { table: {
    web_search: [ok("web_search")], conkay_solve: [fail("conkay_solve", "solver is disabled")],
    run_compute: [ok("run_compute", { value: 4 })],
  } });
  store.updateRun(t.db, t.run.id, { budget: { ...t.get().budget, allowTools: ["web_search", "conkay_solve", "run_compute"] } });
  t.deps.stepCall = ({ forcedTool }) => {
    assert.equal(forcedTool, "run_compute");
    return { ok: true, call: { tool: forcedTool, args: { key: "symbolic.evaluate", input: { expression: "2+2" } } } };
  };
  await t.drive();
  assert.deepEqual(t.exec.calls.map((c) => c.tool), ["web_search", "conkay_solve", "run_compute"]);
  assert.equal(t.get().status, "done");
  assert.ok(t.steps()[1].receipt.checks.some((c) => c.kind === "range" && c.pass));
  assert.equal(t.steps()[1].repairs.filter((r) => r.kind === "replan").length, 1);
});

test("workflow reuse learns only the caller's verified graph and rebinds all input", async (ctx) => {
  const saved = process.env.CONCORD_COCKPIT_WORKFLOWS;
  process.env.CONCORD_COCKPIT_WORKFLOWS = "1";
  ctx.after(() => { if (saved == null) delete process.env.CONCORD_COCKPIT_WORKFLOWS; else process.env.CONCORD_COCKPIT_WORKFLOWS = saved; });
  const t = setup([ws(1), ws(2, { dependsOn: ["stp_1"] })], { table: { web_search: [ok("web_search", { value: 42 })] } });
  await t.drive();
  const plan = (userId, allowTools) => planRun({ db: t.db, goal: t.run.goal, userId, allowTools, deps: { brainChat: async () => ({ text: "{}" }) } });
  const learned = await plan("u1");
  assert.equal(learned.source, "workflow");
  assert.deepEqual(learned.steps[1].dependsOn, [learned.steps[0].key]);
  assert.ok(learned.steps.every((s) => s.args === null));
  assert.notEqual((await plan("u2")).source, "workflow");
  assert.notEqual((await plan("u1", ["dtu_search"])).source, "workflow");
  store.updateStep(t.db, "stp_1", { receipt: null });
  assert.notEqual((await plan("u1")).source, "workflow");
});

test("recipe plan carries the schema through model binding, verifies and finishes at the exact budget", async () => {
  const db = memDb();
  const goal = "please convert two kN to N";
  let bindings = 0;
  const { run } = store.createRun(db, { userId: "u1", surface: "chat", goal, budget: { maxSteps: 2 } });
  const plan = await planRun({ goal });
  assert.equal(plan.templateId, "recipe_calc");
  materializePlan(db, run.id, 1, plan.steps);
  const exec = makeExec({ db, userId: run.userId, lensActions: new Map(), surface: run.surface });
  const result = await driveRun({ db, runId: run.id, owner: "test", deps: {
    exec, verify: verifyStep,
    stepCall: ({ packet, recipeId }) => {
      bindings++;
      assert.equal(recipeId, "unit_conversion");
      assert.match(packet.prior[0].values["inputs for unit_conversion"], /value:number, from:string, to:string/);
      return { ok: true, call: { tool: "run_recipe", args: { recipe: "unit_conversion", inputs: { value: 2, from: "kN", to: "N" } } } };
    },
  } });
  assert.equal(result.status, "done");
  assert.equal(bindings, 1);
  const step = store.listSteps(db, run.id)[1];
  assert.equal(step.result.receipt.result.value, 2000);
  assert.equal(step.resultSummary.values.verified, true);
});

test("a canonical conversion binds exactly and runs without a planner or step model", async () => {
  const db = memDb();
  const goal = "convert -2.5e1 kN to N";
  const { run } = store.createRun(db, { userId: "u1", surface: "chat", goal });
  const plan = await planRun({ goal, deps: { brainChat: assert.fail } });
  assert.equal(plan.templateId, "recipe_calc");
  materializePlan(db, run.id, 1, plan.steps);
  const exec = makeExec({ db, userId: run.userId, lensActions: new Map(), surface: run.surface });
  const result = await driveRun({ db, runId: run.id, owner: "test", deps: { exec, stepCall: assert.fail } });
  assert.equal(result.status, "done");
  const step = store.listSteps(db, run.id)[1];
  assert.equal(step.result.receipt.result.value, -25000);
  assert.equal(step.result.verified, true);
});

test("pause during dispatch keeps the completed evidence and resumes without repetition", async () => {
  const t = setup([ws(1), ws(2)], { table: { web_search: [
    () => { store.updateRun(t.db, t.run.id, { status: "paused", statusReason: "user" }); return ok("web_search", { value: 42 }); },
    ok("web_search"),
  ] } });
  await t.drive();
  assert.equal(t.get().status, "paused");
  assert.equal(t.steps()[0].result.value, 42);
  assert.equal(t.steps()[0].status, "done");
  store.updateRun(t.db, t.run.id, { status: "running" });
  await t.drive();
  assert.deepEqual(t.exec.calls.map((c) => c.params.query), ["q1", "q2"]);
});

test("cancel while waiting for the model prevents the proposed tool call", async () => {
  const t = setup([{ goal: "search", tool: "web_search", args: null }]);
  t.deps.stepCall = () => {
    store.updateRun(t.db, t.run.id, { status: "cancelled" });
    return { ok: true, call: { tool: "web_search", args: { query: "late" } } };
  };
  await t.drive();
  assert.equal(t.get().status, "cancelled");
  assert.equal(t.exec.calls.length, 0);
});

test("a late tool result cannot resurrect a cancelled run", async () => {
  const t = setup([ws(1), ws(2)], { table: { web_search: () => {
    store.updateRun(t.db, t.run.id, { status: "cancelled" });
    return ok("web_search");
  } } });
  await t.drive();
  assert.equal(t.get().status, "cancelled");
  assert.equal(t.exec.calls.length, 1);
});

test("a second request from the same driver cannot borrow an active tick's lease", async () => {
  const t = setup([ws(1)], { table: { web_search: [ok("web_search")] } });
  await Promise.all([t.drive(), t.drive()]);
  assert.equal(t.exec.calls.length, 1);
});

test("a 100-second 3D job keeps its lease against a second driver and commits once", async (ctx) => {
  ctx.mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: Date.now() });
  let finish;
  const t = setup([{ goal: "Model a bracket", tool: "generate_3d", args: { prompt: "bracket" } }], { table: { generate_3d: [
    () => new Promise((resolve) => { finish = resolve; }),
    ok("generate_3d", { modelId: "duplicate" }),
  ] } });
  const original = t.drive();
  await new Promise((resolve) => setImmediate(resolve));
  for (const ms of [30000, 30000, 30000, 10000]) ctx.mock.timers.tick(ms);
  const competing = await t.drive({ owner: "pump" });
  finish(ok("generate_3d", { modelId: "bracket" }));
  assert.equal((await original).status, "done");
  assert.equal(competing.reason, "leased");
  assert.equal(t.exec.calls.length, 1);
  assert.equal(t.steps()[0].result.modelId, "bracket");
  assert.equal(t.get().leaseOwner, null);
});

test("a late response cannot overwrite the result from a replacement driver", async () => {
  let finish;
  const t = setup([ws(1)], { table: { web_search: [
    () => new Promise((resolve) => { finish = resolve; }),
    ok("web_search", { value: 2 }),
  ] } });
  const original = t.drive();
  await new Promise((resolve) => setImmediate(resolve));
  store.expireLeaseForTest(t.db, t.run.id);
  await t.drive();
  finish(ok("web_search", { value: 1 }));
  assert.equal((await original).reason, "lease_lost");
  assert.equal(t.steps()[0].result.value, 2);
});

test("a model reply cannot replace a required tool dispatch", async () => {
  const t = setup([{ goal: "search", tool: "web_search", args: null }], {
    mockFixture: { steps: { "*": [{ tool: "done", args: { summary: "searched" } }] } },
  });
  await t.drive({ maxTicks: 1 });
  assert.equal(t.steps()[0].errorClass, "bad_args");
  assert.equal(t.exec.calls.length, 0);
});

test("an unrelated prior result cannot silently supply a missing argument", async () => {
  const t = setup([ws(1), { goal: "search again", tool: "web_search", args: null }], {
    table: { web_search: [ok("web_search", { query: "unrelated" })] },
    mockFixture: { steps: { "*": [{ tool: "ask_user", args: { question: "Which query?" } }] } },
  });
  await t.drive();
  assert.equal(t.get().status, "awaiting_confirm");
  assert.equal(t.exec.calls.length, 1);
});

test("missing recipe fields ask once and the reply is used instead of rerunning incomplete args", async () => {
  const t = setup([{ goal: "convert", tool: "run_recipe", args: { recipe: "unit_conversion", inputs: { value: 3, from: "m" } } }]);
  t.deps.exec = makeExec({ db: t.db, userId: "u1", lensActions: new Map(), surface: "chat" });
  t.deps.stepCall = ({ packet }) => {
    assert.ok(packet.constraints.includes("User said: cm"));
    assert.ok(packet.constraints.some((s) => s.includes('"value":3')));
    return { ok: true, call: { tool: "run_recipe", args: { recipe: "unit_conversion", inputs: { value: 3, from: "m", to: "cm" } } } };
  };
  await t.drive();
  assert.equal(t.get().status, "awaiting_confirm");
  assert.equal(t.get().usage.toolCalls, 1);
  assert.match(t.steps()[0].errorText, /missing: to/);
  assert.ok(applyDecision(t.db, { run: t.get(), step: t.steps()[0], userId: "u1", decision: "answer", answer: "cm" }).ok);
  await t.drive();
  assert.equal(t.get().status, "done");
  assert.equal(t.steps()[0].result.value, 300);
});

test("a failed recipe is retained, never retried with different numbers or used downstream", async () => {
  const t = setup([
    { goal: "check column", tool: "run_recipe", args: { recipe: "column_buckling", inputs: {
      lengthM: 2.5, modulusPa: 200e9, widthM: 0.06, heightM: 0.1, loadN: 500000,
    } } },
    ws(2, { dependsOn: ["stp_1"] }),
  ]);
  t.deps.exec = makeExec({ db: t.db, userId: "u1", lensActions: new Map(), surface: "chat" });
  t.deps.verify = verifyStep;
  await t.drive();
  assert.equal(t.get().status, "failed");
  assert.equal(t.steps()[0].result.verified, false);
  assert.equal(t.steps()[0].attempts, 1);
  assert.equal(t.steps()[1].errorClass, "dependency_failed");
  assert.equal(t.mock.calls.length, 0);
});

test("materialized nested references bind by key; missing values never dispatch a partial call", async () => {
  const t = setup([], { table: { web_search: [ok("web_search", { hits: [{ title: "Concord" }] })] } });
  materializePlan(t.db, t.run.id, 1, [
    { ...ws(1), key: "first" },
    { ...ws(2), key: "second", dependsOn: ["first"], args: { query: { $ref: "first.result.hits.0.title" } } },
    { ...ws(3), key: "third", dependsOn: ["second"], args: { query: "valid", limit: { $ref: "second.result.missing" } } },
  ]);
  await t.drive();
  assert.deepEqual(t.exec.calls.map((c) => c.params.query), ["q1", "Concord"]);
  assert.equal(t.get().status, "failed");
  assert.equal(t.steps()[2].errorClass, "dependency_failed");
});

test("a model-selected step can bind a nested input to a prior summary", async () => {
  const t = setup([ws(1), { goal: "convert", tool: "run_recipe", args: null, dependsOn: ["stp_1"] }], {
    table: { web_search: [ok("web_search", { value: 0 })], run_recipe: [ok("run_recipe")] },
    mockFixture: { steps: { "*": [{ tool: "run_recipe", args: {
      recipe: "unit_conversion", inputs: { value: { $ref: "stp_1.values.value" }, from: "m", to: "mm" },
    } }] } },
  });
  await t.drive();
  assert.equal(t.exec.calls[1].params.inputs.value, 0);
});

test("1. fully specified steps never call the model", async () => {
  const t = setup([ws(1), ws(2), ws(3)], { table: { web_search: [ok("web_search")] } });
  await t.drive();
  assert.equal(t.get().status, "done");
  assert.equal(t.mock.calls.length, 0);
  assert.equal(t.exec.calls.length, 3);
});

test("2. a step with no tool asks the model once", async () => {
  const t = setup([{ goal: "find something", tool: null, args: null }], {
    mockFixture: { steps: { "*": [{ tool: "web_search", args: { query: "q" }, why: "x" }] } },
    table: { web_search: [ok("web_search")] },
  });
  await t.drive();
  assert.equal(t.get().status, "done");
  assert.equal(t.mock.calls.length, 1);
});

test("3. a 503 once is retried and the step takes two attempts", async () => {
  const t = setup([ws(1), ws(2)], { table: { web_search: [ok("web_search"), fail("web_search", "HTTP 503"), ok("web_search")] } });
  await t.drive();
  assert.equal(t.get().status, "done");
  assert.equal(t.steps()[1].attempts, 2);
});

test("4. an optional step that cannot work is skipped and the run still finishes", async () => {
  const t = setup([ws(1), { goal: "export it", tool: "export_dtu", args: { dtuId: "d1", format: "md" }, required: false }], {
    table: { web_search: [ok("web_search")], export_dtu: [fail("export_dtu", "unsupported part: x")] },
  });
  await t.drive();
  assert.equal(t.steps()[1].status, "skipped");
  assert.equal(t.get().status, "done");
});

test("5. a required step that keeps failing asks for help, never fails the run", async () => {
  const t = setup([ws(1), { goal: "find the note", tool: null, args: null }], {
    mockFixture: { steps: { "*": [{ tool: "dtu_search", args: { query: "q" }, why: "x" }] } },
    table: { web_search: [ok("web_search")], dtu_search: [fail("dtu_search", "DTU not found")] },
  });
  await t.drive();
  assert.equal(t.get().status, "awaiting_confirm");
  assert.equal(t.get().statusReason, "needs_help");
});

test("6. a governance refusal stops the run and later steps never run", async () => {
  const t = setup([ws(1), { goal: "search the notes", tool: "dtu_search", args: { query: "q" } }, { goal: "read page", tool: "browse_url", args: { url: "http://a.test" } }], {
    table: { web_search: [ok("web_search")], dtu_search: [fail("dtu_search", "forbidden_by_governance")], browse_url: [ok("browse_url")] },
  });
  await t.drive();
  const run = t.get();
  assert.equal(run.status, "failed");
  assert.ok(run.statusReason.startsWith("hard_stop:"));
  assert.ok(!t.exec.calls.some((c) => c.tool === "browse_url"));
  assert.equal(t.steps()[2].status, "pending");
});

test("7. a $ref resolves to an earlier step's value", async () => {
  let seen = null;
  const t = setup([
    { goal: "find", tool: "dtu_search", args: { query: "q" } },
    { goal: "export", tool: "export_dtu", args: { dtuId: { $ref: "stp_1.values.dtuId" }, format: "md" }, dependsOn: ["stp_1"] },
  ], { table: { dtu_search: [{ tool: "dtu_search", ok: true, result: { dtuId: "d9" } }], export_dtu: (c) => { seen = c.params.dtuId; return ok("export_dtu"); } } });
  await t.drive();
  assert.equal(seen, "d9");
  assert.equal(t.get().status, "done");
});

test("8. two owners at once: only one advances", async () => {
  const t = setup([ws(1)], { table: { web_search: [ok("web_search")] } });
  const [a, b] = await Promise.all([
    tickRun({ db: t.db, runId: t.run.id, owner: "A", deps: t.deps }),
    tickRun({ db: t.db, runId: t.run.id, owner: "B", deps: t.deps }),
  ]);
  assert.equal([a, b].filter((r) => r.advanced).length, 1);
  assert.equal(t.exec.calls.length, 1);
});

test("9. the same failing call a third time is classed looped", async () => {
  const t = setup([{ goal: "keep trying", tool: null, args: null }], {
    mockFixture: { steps: { "*": [{ tool: "web_search", args: { query: "q" }, why: "x" }] } },
    table: { web_search: [fail("web_search", "HTTP 404")] },
  });
  await t.drive();
  assert.equal(t.steps()[0].errorClass, "looped");
  assert.equal(t.exec.calls.length, 2);
});

test("10. negative control: a run waiting for the user does not advance", async () => {
  const t = setup([ws(1)], { table: { web_search: [ok("web_search")] } });
  store.updateRun(t.db, t.run.id, { status: "awaiting_confirm" });
  const r = await tickRun({ db: t.db, runId: t.run.id, owner: "A", deps: t.deps });
  assert.equal(r.advanced, false);
  assert.equal(t.exec.calls.length, 0);
});

test("a rate limit pauses the run with a resume time", async () => {
  const t = setup([ws(1)], { table: { web_search: [fail("web_search", "rate_limited")] } });
  await t.drive();
  const run = t.get();
  assert.equal(run.status, "paused");
  assert.ok(run.resumeAt > Math.floor(Date.now() / 1000));
});

test("resolveRefs removes an unresolvable ref and runProgress counts", () => {
  const steps = [{ id: "s1", status: "done", result: { a: { b: 5 } }, resultSummary: { values: { k: "v" } } }, { id: "s2", status: "pending" }];
  assert.deepEqual(resolveRefs({ x: { $ref: "s1.result.a.b" }, y: { $ref: "s1.values.k" }, z: { $ref: "s2.values.k" }, n: 1 }, steps), { x: 5, y: "v", n: 1 });
  assert.deepEqual(runProgress(steps), { done: 1, total: 2, failed: 0, skipped: 0 });
});
