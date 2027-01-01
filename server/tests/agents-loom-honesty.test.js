// Agents Loom honesty pins (approved look 2026-12-22 17:30 ET).
// Warp threads = allowed tools only; unthreaded tool cannot run.
// Approvals before writes: shuttle stops, reject drops thread with
// reason pinned, order agrees (no later step runs past a waiting
// step). Budget is estimated tokens with user cap, no currency.
// Schedules paused/active words agree with enabled flag.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerAgentsActions from "../domains/agents.js";

const ACTIONS = new Map();
function registerLensAction(domain, name, fn) { ACTIONS.set(name, fn); }
async function call(name, ctx, input = {}) {
  const fn = ACTIONS.get(name);
  if (!fn) throw new Error(`agents.${name} not registered`);
  return await fn(ctx, { id: null, domain: "agents", type: "domain_action", data: input, meta: {} }, input);
}
before(() => { registerAgentsActions(registerLensAction); });
beforeEach(() => { globalThis._concordSTATE = {}; delete globalThis.__concordLensActions; });
const A = { actor: { userId: "loom-a" }, userId: "loom-a" };
const B = { actor: { userId: "loom-b" }, userId: "loom-b" };

describe("agents loom honesty", () => {
  it("empty board: no invented agents/runs/budget currency, tools honest live flags", async () => {
    const b = (await call("loom-board", A, {})).result;
    assert.equal(b.totalAgents, 0); assert.equal(b.totalRuns, 0);
    assert.equal(b.selected, null);
    assert.ok(b.tools.some((t) => t.name === "dtu_read" && t.live));
    assert.ok(b.tools.some((t) => t.name === "dtu_update" && !t.live));
    assert.doesNotMatch(JSON.stringify(b), /Keller|Run #184|All systems woven|\$\d/i);
    assert.match(b.note, /estimated tokens|no.*currency|self-hosted/i);
  });

  it("agent warp threads: only allowed tools run; unthreaded refused before start", async () => {
    const agent = (await call("loom-agent-save", A, {
      name: "Sorter TEST", character: "careful filer", goal: "Find my notes",
      tools: ["dtu_read"], budgetTokens: 5000,
    })).result.agent;
    assert.deepEqual(agent.tools, ["dtu_read"]);
    const bad = await call("loom-run-start", A, { agentId: agent.id, goal: "Write something", steps: [{ tool: "dtu_create", input: "x" }] });
    assert.equal(bad.ok, false);
    assert.match(bad.message || bad.error, /not threaded|not allowed/i);
    const run = (await call("loom-run-start", A, { agentId: agent.id, goal: "Find notes about crates", steps: [{ tool: "dtu_read", input: "crates" }] })).result.run;
    assert.equal(run.status, "completed");
    assert.equal(run.steps[0].status, "ok");
    const b = (await call("loom-board", A, { agentId: agent.id })).result;
    assert.equal(b.totalAgents, 1); assert.equal(b.totalRuns, 1);
    assert.equal(b.selected.budget.capTokens, 5000);
    assert.ok(b.selected.budget.usedTokens >= 0);
    assert.equal((await call("loom-board", B, {})).result.totalAgents, 0);
  });

  it("approval before write: shuttle stops in order, reject drops thread with reason", async () => {
    const agent = (await call("loom-agent-save", A, {
      name: "Writer TEST", goal: "Draft a note", tools: ["dtu_read", "dtu_create"], budgetTokens: 5000,
    })).result.agent;
    const started = await call("loom-run-start", A, { agentId: agent.id, goal: "Draft", steps: [
      { tool: "dtu_create", input: "Draft title" },
      { tool: "dtu_read", input: "draft" },
    ] });
    const run = started.result.run;
    assert.equal(run.status, "waiting_approval");
    assert.equal(run.steps[0].status, "waiting_approval");
    assert.equal(run.steps[1].status, "pending", "later step must not run past waiting step");
    const rejected = await call("loom-step-decide", A, { runId: run.id, decision: "reject", reason: "Not yet — check sources first" });
    assert.equal(rejected.result.run.status, "halted");
    assert.equal(rejected.result.run.steps[0].status, "dropped");
    assert.match(rejected.result.run.steps[0].reason, /check sources/);
    assert.equal(rejected.result.run.steps[1].status, "pending");
    const again = await call("loom-step-decide", A, { runId: run.id, decision: "approve" });
    assert.equal(again.ok, false, "halted run cannot be approved after drop");
  });

  it("budget cap halts before spending past it; schedule words agree; export/import dedupe", async () => {
    const agent = (await call("loom-agent-save", A, {
      name: "Capped TEST", goal: "Read", tools: ["dtu_read"], budgetTokens: 1,
    })).result.agent;
    // Bobbin reservation: cap 1 cannot fit the step estimate, so
    // the first run already halts before running/spending.
    const first = await call("loom-run-start", A, { agentId: agent.id, goal: "crates crates crates", steps: [{ tool: "dtu_read", input: "crates" }] });
    assert.equal(first.result.run.status, "halted");
    assert.equal(first.result.board.selected.budget.usedTokens, 0);
    const second = await call("loom-run-start", A, { agentId: agent.id, goal: "again", steps: [{ tool: "dtu_read", input: "crates" }] });
    assert.equal(second.result.run.status, "halted");
    assert.match(second.result.run.stoppedReason, /budget/i);
    const sch = (await call("createSchedule", A, { agentId: agent.id, agentName: agent.name, kind: "interval", spec: "3600000", goal: "Hourly read", enabled: false })).result.schedule;
    let b = (await call("loom-board", A, { agentId: agent.id })).result;
    assert.equal(b.schedules.find((s) => s.id === sch.id).stateWord, "Paused");
    await call("toggleSchedule", A, { id: sch.id });
    b = (await call("loom-board", A, { agentId: agent.id })).result;
    assert.equal(b.schedules.find((s) => s.id === sch.id).stateWord, "Active");
    const ex = await call("loom-export", A, {});
    assert.equal(JSON.parse(ex.result.content).kind, "concord-loom-export");
    const imp1 = await call("loom-import", B, { content: ex.result.content });
    assert.equal(imp1.result.deduped, false);
    const imp2 = await call("loom-import", B, { content: ex.result.content });
    assert.equal(imp2.result.deduped, true);
    assert.equal((await call("loom-import", B, { content: "{no" })).ok, false);
  });

  it("calendar loom reminder confirmed once, deduped, impossible date refused", async () => {
    const agent = (await call("loom-agent-save", A, { name: "Cal TEST", tools: ["dtu_read"] })).result.agent;
    let created = 0;
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async () => { created++; return { ok: true, result: { id: "ev1" } }; }],
      ["calendar.events-search", async () => ({ ok: true, result: { events: [{ id: "ev1", description: "x" }], total: 1 } })],
    ]);
    assert.equal((await call("loom-calendar", A, { agentId: agent.id, date: "2026-02-30" })).ok, false);
    const r1 = await call("loom-calendar", A, { agentId: agent.id, date: "2026-12-28" });
    assert.equal(r1.result.confirmed, true); assert.equal(created, 1);
    const r2 = await call("loom-calendar", A, { agentId: agent.id, date: "2026-12-28" });
    assert.equal(r2.result.deduped, true); assert.equal(created, 1);
  });

  it("schedule fire and team run respect warp threads and approvals; legacy bypass not used", async () => {
    const agent = (await call("loom-agent-save", A, {
      name: "Fire TEST", goal: "Draft scheduled note", tools: ["dtu_create", "dtu_read"], budgetTokens: 5000,
    })).result.agent;
    const sch = (await call("createSchedule", A, { agentId: agent.id, agentName: agent.name, kind: "interval", spec: "3600000", goal: "Scheduled draft", enabled: false })).result.schedule;
    const paused = await call("loom-schedule-fire", A, { id: sch.id });
    assert.equal(paused.ok, false);
    assert.match(paused.message || paused.error, /Paused/);
    assert.equal((await call("loom-board", A, {})).result.totalRuns, 0, "paused fire must not create a run");
    await call("toggleSchedule", A, { id: sch.id });
    const fired = await call("loom-schedule-fire", A, { id: sch.id });
    assert.equal(fired.ok, true);
    assert.equal(fired.result.run.status, "waiting_approval", "write step stops at shuttle");
    assert.equal(fired.result.run.steps[0].tool, "dtu_create");
    assert.equal(fired.result.run.steps[1].status, "pending");
    assert.equal(fired.result.schedule.fireCount, 1);
    assert.ok(fired.result.schedule.lastFiredAt);
    const graph = (await call("saveGraph", A, {
      name: "Fire team TEST",
      nodes: [
        { id: "orch", agentId: agent.id, label: agent.name, role: "orchestrator" },
        { id: "ghost", agentId: "missing-agent", label: "Ghost", role: "worker" },
      ],
      edges: [{ from: "orch", to: "ghost", label: "delegates" }],
    })).result.graph;
    const before = (await call("loom-board", A, {})).result.totalRuns;
    const refused = await call("loom-team-run", A, { graphId: graph.id, goal: "Team draft" });
    assert.equal(refused.ok, false);
    assert.match(refused.message || refused.error, /not a threaded loom agent/);
    assert.equal((await call("loom-board", A, {})).result.totalRuns, before, "unmapped team member refuses whole run, no partial dispatch");
    const graph2 = (await call("saveGraph", A, {
      name: "Real team TEST",
      nodes: [{ id: "orch", agentId: agent.id, label: agent.name, role: "orchestrator" }],
      edges: [],
    })).result.graph;
    const team = await call("loom-team-run", A, { graphId: graph2.id, goal: "Team draft" });
    assert.equal(team.ok, true);
    assert.equal(team.result.runs.length, 1);
    assert.equal(team.result.runs[0].status, "waiting_approval");
  });

  it("import carries schedules paused, teams, and bobbin cap; second import dedupes all", async () => {
    const agent = (await call("loom-agent-save", A, {
      name: "Export TEST", goal: "Read crates", tools: ["dtu_read"], budgetTokens: 1234,
    })).result.agent;
    await call("createSchedule", A, { agentId: agent.id, agentName: agent.name, kind: "cron", spec: "0 9 * * *", goal: "Morning read", enabled: true });
    await call("saveGraph", A, {
      name: "Export team TEST",
      nodes: [{ id: "orch", agentId: agent.id, label: agent.name, role: "orchestrator" }],
      edges: [],
    });
    const ex = await call("loom-export", A, {});
    const imp = await call("loom-import", B, { content: ex.result.content });
    assert.equal(imp.result.imported, 1);
    assert.equal(imp.result.schedulesImported, 1);
    assert.equal(imp.result.graphsImported, 1);
    const b = imp.result.board;
    assert.equal(b.schedules[0].stateWord, "Paused", "imported schedule never arrives Active");
    assert.equal(b.schedules[0].agentName, "Export TEST");
    assert.equal(b.graphs[0].name, "Export team TEST");
    assert.equal(b.graphs[0].nodes[0].agentId, b.agents[0].id, "team node remapped to imported agent");
    assert.equal(b.selected.budget.capTokens, 1234, "bobbin cap travels and is recorded");
    const imp2 = await call("loom-import", B, { content: ex.result.content });
    assert.equal(imp2.result.deduped, true);
    assert.equal(imp2.result.schedulesImported, 0);
    assert.equal(imp2.result.graphsImported, 0);
    assert.equal(imp2.result.board.totalAgents, 1);
    assert.equal(imp2.result.board.schedules.length, 1);
    assert.equal(imp2.result.board.graphs.length, 1);
  });
});

describe("agents loom figma50 standing hardening", () => {
  it("strict/atomic agent-save: junk types, unknown tool, coerced budget refuse whole; identical dedupes", async () => {
    for (const bad of [
      { name: { x: 1 }, tools: ["dtu_read"] },
      { name: "Junk TEST", character: 7, tools: ["dtu_read"] },
      { name: "Junk TEST", goal: ["g"], tools: ["dtu_read"] },
      { name: "Junk TEST", tools: "dtu_read" },
      { name: "Junk TEST", tools: ["dtu_read", "nope_tool"] },
      { name: "Junk TEST", tools: ["__proto__"] },
      { name: "Junk TEST", tools: ["dtu_read"], budgetTokens: "5000" },
      { name: "Junk TEST", tools: ["dtu_read"], budgetTokens: 1.5 },
      { name: "Junk TEST", tools: ["dtu_read"], budgetTokens: true },
      { name: "Junk TEST", tools: ["dtu_read"], importedFrom: "__proto__" },
      { name: "x".repeat(121), tools: ["dtu_read"] },
    ]) assert.equal((await call("loom-agent-save", A, bad)).ok, false, JSON.stringify(bad));
    assert.equal((await call("loom-board", A, {})).result.totalAgents, 0);
    const one = await call("loom-agent-save", A, { name: "Same TEST", goal: "g", tools: ["dtu_read", "dtu_read"], budgetTokens: 5000 });
    assert.equal(one.ok, true); assert.deepEqual(one.result.agent.tools, ["dtu_read"]);
    const two = await call("loom-agent-save", A, { name: "Same TEST", goal: "g", tools: ["dtu_read"], budgetTokens: 5000 });
    assert.equal(two.result.deduped, true); assert.equal(two.result.agent.id, one.result.agent.id);
    assert.equal((await call("loom-board", A, {})).result.totalAgents, 1);
  });

  it("strict run/decide/stop/schedule/team + UI legacy writes refuse junk atomically", async () => {
    const agent = (await call("loom-agent-save", A, { name: "Strict TEST", tools: ["dtu_read", "dtu_create"], budgetTokens: 5000 })).result.agent;
    for (const [name, input] of [
      ["loom-run-start", { agentId: agent.id, goal: { x: 1 }, steps: [{ tool: "dtu_read", input: "x" }] }],
      ["loom-run-start", { agentId: agent.id, steps: "dtu_read" }],
      ["loom-run-start", { agentId: agent.id, steps: [{ tool: "dtu_read", input: { x: 1 } }] }],
      ["loom-run-start", { agentId: agent.id, steps: Array.from({length:21},()=>({tool:"dtu_read",input:"x"})) }],
      ["loom-step-decide", { runId: 7, decision: "approve" }],
      ["loom-run-stop", { runId: { x: 1 } }],
      ["loom-schedule-fire", { id: ["x"] }],
      ["loom-team-run", { graphId: "g", goal: 9 }],
      ["createSchedule", { agentId: agent.id, kind: "bogus", spec: "1" }],
      ["createSchedule", { agentId: agent.id, kind: "interval", spec: 3600000 }],
      ["createSchedule", { agentId: agent.id, kind: "interval", spec: "3600000", enabled: "yes" }],
      ["saveGraph", { name: "T", nodes: [{ id: "__proto__", label: "X" }], edges: [] }],
      ["saveGraph", { name: "T", nodes: [{ id: "n1", label: { x: 1 } }], edges: [] }],
      ["saveGraph", { name: "T", nodes: [{ id: "n1", label: "X" }], edges: [{ from: "n1", to: "ghost" }] }],
      ["postMessage", { agentId: agent.id, text: { x: 1 } }],
      ["importTemplate", { templateId: { x: 1 } }],
      ["toggleSchedule", { id: 3 }], ["deleteSchedule", { id: null }], ["deleteGraph", { id: [] }],
    ]) assert.equal((await call(name, A, input)).ok, false, name + JSON.stringify(input));
    const b = (await call("loom-board", A, {})).result;
    assert.equal(b.totalRuns, 0); assert.equal(b.schedules.length, 0); assert.equal(b.graphs.length, 0);
  });

  it("import nested strict caps reconcile reserved whole-refuse atomic; rich roundtrip", async () => {
    const agent = (await call("loom-agent-save", A, { name: "Rich TEST", character: "c", goal: "g", tools: ["dtu_read"], budgetTokens: 1234 })).result.agent;
    await call("createSchedule", A, { agentId: agent.id, agentName: agent.name, kind: "cron", spec: "0 9 * * *", goal: "Morning", enabled: true });
    await call("saveGraph", A, { name: "Rich team", nodes: [{ id: "orch", agentId: agent.id, label: agent.name, role: "orchestrator" }], edges: [] });
    const ex = JSON.parse((await call("loom-export", A, {})).result.content);
    const junk = (mut) => { const c = JSON.parse(JSON.stringify(ex)); mut(c); return JSON.stringify(c); };
    for (const content of [
      junk(c => { c.agents[0].name = { x: 1 }; }),
      junk(c => { c.agents[0].tools = ["ghost_tool"]; }),
      junk(c => { c.agents[0].budgetTokens = "1234"; }),
      junk(c => { c.agents[0].id = "__proto__"; }),
      junk(c => { c.agents[0].id = "constructor"; }),
      junk(c => { c.schedules[0].kind = "bogus"; }),
      junk(c => { c.schedules[0].spec = 9; }),
      junk(c => { c.schedules[0].agentId = "ghost-agent"; }),
      junk(c => { c.graphs[0].nodes[0].agentId = "ghost-agent"; }),
      junk(c => { c.graphs[0].nodes[0].id = "toString"; }),
      junk(c => { c.graphs[0].edges = [{ from: "orch", to: "ghost", label: "x" }]; }),
      junk(c => { c.agents = Array.from({length:101},(_,i)=>({id:"a"+i,name:"A"+i,tools:[]})); }),
      junk(c => { c.version = 99; }),
      "x".repeat(2_000_001),
    ]) assert.equal((await call("loom-import", B, { content })).ok, false, content.slice(0,80));
    assert.equal((await call("loom-board", B, {})).result.totalAgents, 0, "atomic: nothing imported");
    const imp = await call("loom-import", B, { content: JSON.stringify(ex) });
    assert.equal(imp.ok, true); assert.equal(imp.result.imported, 1);
    const ex2 = JSON.parse((await call("loom-export", B, {})).result.content);
    assert.equal(ex2.agents[0].budgetTokens, 1234); assert.deepEqual(ex2.agents[0].tools, ["dtu_read"]);
    assert.equal({}.polluted, undefined);
  });

  it("delete cleanup budgets/threads/schedules/graph nodes/receipts; runs stay", async () => {
    const agent = (await call("loom-agent-save", A, { name: "Del TEST", tools: ["dtu_read"], budgetTokens: 5000 })).result.agent;
    await call("loom-run-start", A, { agentId: agent.id, goal: "g", steps: [{ tool: "dtu_read", input: "x" }] });
    await call("postMessage", A, { agentId: agent.id, agentName: agent.name, text: "guide" });
    await call("createSchedule", A, { agentId: agent.id, agentName: agent.name, kind: "interval", spec: "1000", goal: "g", enabled: false });
    await call("saveGraph", A, { name: "Del team", nodes: [{ id: "orch", agentId: agent.id, label: agent.name, role: "orchestrator" }], edges: [] });
    globalThis.__concordLensActions = new Map([["calendar.events-create", async () => ({ ok: true, result: { id: "ev1" } })]]);
    await call("loom-calendar", A, { agentId: agent.id, date: "2026-12-28" });
    const del = await call("loom-agent-delete", A, { id: agent.id });
    assert.equal(del.ok, true);
    const b = del.result.board;
    assert.equal(b.totalAgents, 0); assert.equal(b.schedules.length, 0); assert.equal(b.graphs.length, 0);
    assert.equal(b.totalRuns, 1, "recorded runs stay");
    assert.equal((await call("getBudget", A, { agentId: agent.id })).result.budget, null);
    assert.equal((await call("getThread", A, { agentId: agent.id })).ok, false);
  });

  it("calendar heal exactly-one, title-independent dedupe, unverifiable not confirmed, midnight roll", async () => {
    const agent = (await call("loom-agent-save", A, { name: "Heal TEST", tools: ["dtu_read"] })).result.agent;
    let created = 0; const starts = [];
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c,_a,p) => { created++; starts.push(p); return { ok: true, result: { id: "ev"+created } }; }],
      ["calendar.events-search", async () => ({ ok: true, result: { events: [], total: 0 } })],
    ]);
    assert.equal((await call("loom-calendar", A, { agentId: agent.id, date: "2026-12-28", time: "25:00" })).ok, false);
    const r1 = await call("loom-calendar", A, { agentId: agent.id, date: "2026-12-28", time: "23:45", title: "One" });
    assert.equal(r1.result.confirmed, true); assert.equal(starts[0].end, "2026-12-29T00:15:00.000Z");
    // event deleted in Calendar: search conclusive-empty heals exactly one
    const r2 = await call("loom-calendar", A, { agentId: agent.id, date: "2026-12-28", time: "23:45", title: "Different title" });
    assert.equal(r2.result.confirmed, true); assert.equal(created, 2, "healed once, title-independent slot");
    // now search finds it alive -> deduped, no third
    globalThis.__concordLensActions.set("calendar.events-search", async () => ({ ok: true, result: { events: [{ id: "ev2", description: starts[1].description }], total: 1 } }));
    const r3 = await call("loom-calendar", A, { agentId: agent.id, date: "2026-12-28", time: "23:45", title: "Third" });
    assert.equal(r3.result.deduped, true); assert.equal(created, 2);
    // unverifiable search -> not confirmed, no duplicate
    globalThis.__concordLensActions.set("calendar.events-search", async () => { throw new Error("down"); });
    const r4 = await call("loom-calendar", A, { agentId: agent.id, date: "2026-12-28", time: "23:45" });
    assert.equal(r4.result.confirmed, false); assert.equal(created, 2);
  });

  it("legacy board junk reconciles named, reserved tool counts null-proto, stored byte-preserved", async () => {
    const legacyAgent = { id: "legacy1", name: "Legacy TEST", character: null, goal: "g", tools: ["__proto__", "constructor", "toString", "__proto__", 7], budgetTokens: "02" };
    const legacyRun = { id: "run1", agentId: "legacy1", agentName: "Legacy TEST", goal: "g", status: "completed", stepCount: "02", totalTokens: "9", steps: [{ index: 1, tool: "__proto__", status: "ok", tokens: "3", latencyMs: "x" }, null, { tool: 7 }] };
    globalThis._concordSTATE = { agentsLens: {
      loomAgents: new Map([["loom-a", [legacyAgent, null, { id: 7 }]]]),
      runs: new Map([["loom-a", [legacyRun]]]),
      schedules: new Map([["loom-a", [{ id: "s1", agentId: "legacy1", agentName: "Legacy TEST", kind: "interval", spec: "1000", goal: "g", enabled: "yes", fireCount: "02" }]]]),
      graphs: new Map([["loom-a", [{ id: "g1", name: "T", nodes: "junk", edges: null }]]]),
      budgets: new Map([["loom-a", new Map([["legacy1", { agentId: "legacy1", tokenLimit: "5000", tokensUsed: "02" }]])]]),
      threads: new Map(), taskDefinitions: new Map(),
    }};
    const before = JSON.stringify(legacyAgent) + JSON.stringify(legacyRun);
    const b = (await call("loom-board", A, {})).result;
    assert.equal(b.totalAgents, 1);
    assert.equal(Object.getOwnPropertyDescriptor(b.toolCounts, "__proto__")?.value, 2); assert.equal(b.toolCounts["constructor"], 1); assert.equal(b.toolCounts["toString"], 1);
    assert.equal(Object.getPrototypeOf(b.toolCounts), null);
    assert.ok(Array.isArray(b.legacyIssues) && b.legacyIssues.length >= 3, JSON.stringify(b.legacyIssues));
    assert.equal(b.schedules[0].stateWord, "Paused", "non-true enabled is not Active");
    assert.equal(b.selected.budget.capTokens, null); assert.equal(b.selected.budget.usedTokens, 0);
    assert.equal(JSON.stringify(legacyAgent) + JSON.stringify(legacyRun), before, "read does not mutate stored legacy");
    assert.equal({}.polluted, undefined);
  });
});

describe("agents loom audit-17 pass2", () => {
  const fileCtx = (counter) => ({ ...A, concordLocalTier1: { execute: async () => { counter.n++; return { ok: true, text: "written TEST" }; } } });
  it("P1 warp rechecked at approve: unthreaded while waiting never executes file_write", async () => {
    const counter = { n: 0 }; const ctx = fileCtx(counter);
    const agent = (await call("loom-agent-save", ctx, { name: "Unthread TEST", tools: ["file_write", "dtu_read"], budgetTokens: 5000 })).result.agent;
    const run = (await call("loom-run-start", ctx, { agentId: agent.id, goal: "Write", steps: [{ tool: "file_write", input: "note" }, { tool: "dtu_read", input: "note" }] })).result.run;
    assert.equal(run.status, "waiting_approval");
    await call("loom-agent-save", ctx, { id: agent.id, name: "Unthread TEST", tools: ["dtu_read"], budgetTokens: 5000 });
    const decided = await call("loom-step-decide", ctx, { runId: run.id, decision: "approve" });
    assert.equal(counter.n, 0, "executor must not be called for unthreaded tool");
    assert.equal(decided.result.run.status, "halted");
    assert.equal(decided.result.run.steps[0].status, "dropped");
    assert.match(decided.result.run.steps[0].reason, /not allowed/i);
    assert.equal(decided.result.run.steps[1].status, "pending");
  });
  it("P1 warp rechecked at approve: deleted while waiting, no fallback synthesis", async () => {
    const counter = { n: 0 }; const ctx = fileCtx(counter);
    const agent = (await call("loom-agent-save", ctx, { name: "DeleteWait TEST", tools: ["file_write"], budgetTokens: 5000 })).result.agent;
    const run = (await call("loom-run-start", ctx, { agentId: agent.id, goal: "Write", steps: [{ tool: "file_write", input: "note" }] })).result.run;
    assert.equal(run.status, "waiting_approval");
    await call("loom-agent-delete", ctx, { id: agent.id });
    const decided = await call("loom-step-decide", ctx, { runId: run.id, decision: "approve" });
    assert.equal(counter.n, 0);
    assert.equal(decided.result.run.status, "halted");
    assert.equal(decided.result.run.steps[0].status, "dropped");
    assert.match(decided.result.run.steps[0].reason, /deleted|no longer|not on the loom/i);
  });
  it("P1 legacy waiting run whose tool was never threaded never executes", async () => {
    const counter = { n: 0 }; const ctx = fileCtx(counter);
    globalThis._concordSTATE = { agentsLens: {
      loomAgents: new Map([["loom-a", [{ id: "legacy-a", name: "LegacyWait TEST", tools: ["dtu_read"], budgetTokens: 5000 }]]]),
      runs: new Map([["loom-a", [{ id: "legacy-run", agentId: "legacy-a", agentName: "LegacyWait TEST", goal: "Write", status: "waiting_approval",
        steps: [{ index: 1, tool: "file_write", status: "waiting_approval", input: "note", tokens: 0 }, { index: 2, tool: "dtu_read", status: "pending", input: "note", tokens: 0 }] }]]]),
    }};
    const decided = await call("loom-step-decide", ctx, { runId: "legacy-run", decision: "approve" });
    assert.equal(counter.n, 0);
    assert.equal(decided.result.run.status, "halted");
    assert.equal(decided.result.run.steps[0].status, "dropped");
    assert.match(decided.result.run.steps[0].reason, /not allowed/i);
    assert.equal(decided.result.run.steps[1].status, "pending");
  });
  it("P2 identical schedule and team dedupe; changed ones do not", async () => {
    const agent = (await call("loom-agent-save", A, { name: "Dedupe TEST", tools: ["dtu_read"] })).result.agent;
    const schedInput = { agentId: agent.id, agentName: agent.name, kind: "interval", spec: "3600000", goal: "Hourly", enabled: false };
    const s1 = await call("createSchedule", A, schedInput);
    const s2 = await call("createSchedule", A, schedInput);
    assert.equal(s2.result.deduped, true); assert.equal(s2.result.schedule.id, s1.result.schedule.id);
    const teamInput = { name: "Dedupe team", nodes: [
      { id: "orch", agentId: agent.id, label: agent.name, role: "orchestrator" },
      { id: "work", agentId: agent.id, label: "Worker", role: "worker" }],
      edges: [{ from: "orch", to: "work", label: "delegates" }] };
    const g1 = await call("saveGraph", A, teamInput);
    const g2 = await call("saveGraph", A, teamInput);
    assert.equal(g2.result.deduped, true); assert.equal(g2.result.graph.id, g1.result.graph.id);
    let b = (await call("loom-board", A, {})).result;
    assert.equal(b.schedules.length, 1); assert.equal(b.graphs.length, 1);
    await call("createSchedule", A, { ...schedInput, spec: "7200000" });
    await call("saveGraph", A, { ...teamInput, edges: [] });
    b = (await call("loom-board", A, {})).result;
    assert.equal(b.schedules.length, 2, "changed schedule is new");
    assert.equal(b.graphs.length, 2, "changed edges team is new");
  });
  it("P2 bobbin cap halts before overshoot; boundary cap exactly fits", async () => {
    const capped = (await call("loom-agent-save", A, { name: "CapOne TEST", tools: ["dtu_read"], budgetTokens: 1 })).result.agent;
    const halted = await call("loom-run-start", A, { agentId: capped.id, goal: "crates", steps: [{ tool: "dtu_read", input: "crates" }] });
    assert.equal(halted.result.run.status, "halted");
    assert.match(halted.result.run.stoppedReason, /budget|bobbin/i);
    assert.equal(halted.result.board.selected.budget.usedTokens, 0, "nothing spent past cap");
    const exact = (await call("loom-agent-save", A, { name: "CapExact TEST", tools: ["dtu_read"], budgetTokens: 2 })).result.agent;
    const ran = await call("loom-run-start", A, { agentId: exact.id, goal: "crates", steps: [{ tool: "dtu_read", input: "crates" }] });
    assert.equal(ran.result.run.status, "completed");
    assert.ok(ran.result.board.selected.budget.usedTokens <= 2, "used never passes cap");
    const again = await call("loom-run-start", A, { agentId: exact.id, goal: "crates", steps: [{ tool: "dtu_read", input: "crates" }] });
    assert.equal(again.result.run.status, "halted");
    assert.ok(again.result.board.selected.budget.usedTokens <= 2);
  });
  it("P2 export skips legacy reserved/kind records named, own export reimports", async () => {
    globalThis._concordSTATE = { agentsLens: {
      loomAgents: new Map([["loom-a", [
        { id: "good-a", name: "Good TEST", character: null, goal: "g", tools: ["dtu_read"], budgetTokens: 1234 },
        { id: "__proto__", name: "Reserved TEST", tools: ["dtu_read"], budgetTokens: null },
        { id: "frac-a", name: "Frac TEST", tools: ["dtu_read"], budgetTokens: 1.5 },
      ]]]),
      schedules: new Map([["loom-a", [
        { id: "constructor", agentId: "good-a", agentName: "Good TEST", kind: "bogus", spec: "1000", goal: "g", enabled: true },
        { id: "good-s", agentId: "good-a", agentName: "Good TEST", kind: "interval", spec: "3600000", goal: "g", enabled: true },
        { id: "zero-s", agentId: "good-a", agentName: "Good TEST", kind: "interval", spec: "0", goal: "g", enabled: true },
      ]]]),
      graphs: new Map([["loom-a", [
        { id: "toString", name: "Reserved team", nodes: [{ id: "orch", agentId: "good-a", label: "Good", role: "orchestrator" }], edges: [] },
        { id: "bad-node-team", name: "Bad node team", nodes: [{ id: "__proto__", agentId: "good-a", label: "Good", role: "orchestrator" }], edges: [] },
        { id: "good-g", name: "Good team", nodes: [{ id: "orch", agentId: "good-a", label: "Good", role: "orchestrator" }], edges: [] },
      ]]]),
    }};
    const ex = await call("loom-export", A, {});
    const payload = JSON.parse(ex.result.content);
    const ids = [...payload.agents.map((x) => x.id), ...payload.schedules.map((x) => x.id), ...payload.graphs.map((x) => x.id),
      ...payload.graphs.flatMap((g) => g.nodes.map((n) => n.id))];
    for (const reserved of ["__proto__", "constructor", "toString"]) assert.ok(!ids.includes(reserved), reserved);
    assert.ok(payload.schedules.every((x) => ["interval", "cron", "webhook", "event"].includes(x.kind)));
    assert.ok(payload.schedules.every((x) => x.spec !== "0"));
    assert.ok((ex.result.skipped || 0) >= 4, "skipped legacy records counted/named: " + JSON.stringify(ex.result));
    assert.match(ex.result.note, /skip/i);
    const imp = await call("loom-import", B, { content: ex.result.content });
    assert.equal(imp.ok, true, JSON.stringify(imp));
    assert.equal({}.polluted, undefined);
  });
  it("P2 import graph dedupe includes edges: changed edges import, identical dedupes", async () => {
    const payload = { kind: "concord-loom-export", version: 1,
      agents: [{ id: "src-a", name: "Edge TEST", tools: ["dtu_read"], budgetTokens: null }],
      schedules: [],
      graphs: [{ id: "src-g", name: "Edge team", nodes: [
        { id: "orch", agentId: "src-a", label: "Edge TEST", role: "orchestrator" },
        { id: "work", agentId: "src-a", label: "Worker", role: "worker" }],
        edges: [{ from: "orch", to: "work", label: "delegates" }] }] };
    const imp1 = await call("loom-import", A, { content: JSON.stringify(payload) });
    assert.equal(imp1.result.graphsImported, 1);
    const changed = JSON.parse(JSON.stringify(payload)); changed.graphs[0].edges = [];
    const imp2 = await call("loom-import", A, { content: JSON.stringify(changed) });
    assert.equal(imp2.result.graphsImported, 1, "edges removed is a changed team, not deduped away");
    assert.equal(imp2.result.board.graphs.length, 2);
    const imp3 = await call("loom-import", A, { content: JSON.stringify(changed) });
    assert.equal(imp3.result.graphsImported, 0);
    assert.equal(imp3.result.board.graphs.length, 2);
  });
  it("P2 calendar legacy receipt honoured only at its 09:00 slot", async () => {
    const agent = (await call("loom-agent-save", A, { name: "CalLegacy TEST", tools: ["dtu_read"] })).result.agent;
    const s = globalThis._concordSTATE.agentsLens;
    if (!(s.loomReceipts instanceof Map)) s.loomReceipts = new Map();
    s.loomReceipts.set(`calendar:loom-a:${agent.id}:review loom run: callegacy test:2026-12-28`, { at: "2026-12-27T00:00:00.000Z" });
    let created = 0; const starts = [];
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, p) => { created++; starts.push(p.start); return { ok: true, result: { id: "ev" + created } }; }],
    ]);
    const evening = await call("loom-calendar", A, { agentId: agent.id, date: "2026-12-28", time: "17:00" });
    assert.equal(evening.result.confirmed, true, JSON.stringify(evening.result));
    assert.equal(created, 1); assert.match(starts[0], /T17:00/);
    const morning = await call("loom-calendar", A, { agentId: agent.id, date: "2026-12-28", time: "09:00" });
    assert.equal(created, 1, "legacy 09:00 receipt still honoured at its slot");
    assert.equal(morning.result.confirmed, false, "legacy receipt unverifiable, not falsely confirmed");
  });
  it("P3 interval spec 0 refused create and import; cap clear does not resurrect", async () => {
    const agent = (await call("loom-agent-save", A, { name: "P3 TEST", tools: ["dtu_read"], budgetTokens: 5000 })).result.agent;
    assert.equal((await call("createSchedule", A, { agentId: agent.id, kind: "interval", spec: "0" })).ok, false);
    assert.equal((await call("createSchedule", A, { agentId: agent.id, kind: "interval", spec: "00" })).ok, false);
    const payload = { kind: "concord-loom-export", version: 1,
      agents: [{ id: "src-a", name: "Zero TEST", tools: [] }],
      schedules: [{ id: "src-s", agentId: "src-a", kind: "interval", spec: "0", goal: "g" }], graphs: [] };
    assert.equal((await call("loom-import", B, { content: JSON.stringify(payload) })).ok, false);
    const cleared = await call("loom-agent-save", A, { id: agent.id, name: "P3 TEST", tools: ["dtu_read"], budgetTokens: null });
    assert.equal(cleared.result.board.selected.budget.capTokens, null, "cleared cap stays cleared");
    assert.equal((await call("getBudget", A, { agentId: agent.id })).result.budget, null);
    // Legacy stale budget-map cap behind explicit null must not resurrect on board.
    globalThis._concordSTATE = { agentsLens: {
      loomAgents: new Map([["loom-a", [{ id: "stale-a", name: "Stale TEST", tools: ["dtu_read"], budgetTokens: null }]]]),
      budgets: new Map([["loom-a", new Map([["stale-a", { agentId: "stale-a", tokenLimit: 5000, tokensUsed: 3 }]])]]),
    }};
    assert.equal((await call("loom-board", A, {})).result.selected.budget.capTokens, null);
  });
});

describe("agents loom audit-17 pass3", () => {
  it("P2 calendar legacy marker honoured only at its exact slot; 09:00 fallback only with no marker", async () => {
    const agent = (await call("loom-agent-save", A, { name: "CalMarker TEST", tools: ["dtu_read"] })).result.agent;
    const s = globalThis._concordSTATE.agentsLens;
    if (!(s.loomReceipts instanceof Map)) s.loomReceipts = new Map();
    const marker17 = `agents-loom:${agent.id}:2026-12-28:17:00`;
    s.loomReceipts.set(`calendar:loom-a:${agent.id}:review loom run: calmarker test:2026-12-28`,
      { eventId: "evLegacy17", marker: marker17, at: "2026-12-27T00:00:00.000Z" });
    let created = 0; const starts = [];
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, p) => { created++; starts.push(p.start); return { ok: true, result: { id: "ev" + created } }; }],
      ["calendar.events-search", async () => ({ ok: true, result: { events: [{ id: "evLegacy17", description: `x [${marker17}]` }], total: 1 } })],
    ]);
    const morning = await call("loom-calendar", A, { agentId: agent.id, date: "2026-12-28", time: "09:00" });
    assert.equal(morning.result.confirmed, true, "marker=17:00 receipt must not block the 09:00 slot: " + JSON.stringify(morning.result));
    assert.equal(created, 1, "09:00 request creates its own reminder");
    assert.match(starts[0], /T09:00/);
    const evening = await call("loom-calendar", A, { agentId: agent.id, date: "2026-12-28", time: "17:00" });
    assert.equal(evening.result.deduped, true, "marker receipt still honoured at its exact 17:00 slot");
    assert.equal(created, 1, "no duplicate at the marker slot");
  });
  it("P2 bobbin concurrent runs: cap fits one, reservation held before await", async () => {
    let execCalls = 0;
    const ctx = { ...A, concordLocalTier1: { execute: async () => {
      execCalls++; await new Promise((r) => setTimeout(r, 25));
      return { ok: true, text: "read TEST" };
    } } };
    const agent = (await call("loom-agent-save", ctx, { name: "ConcCap TEST", tools: ["file_read"], budgetTokens: 10 })).result.agent;
    // 40-char input, no context: reservation = ceil(40/4) = 10 = cap.
    const input = "x".repeat(40);
    const [r1, r2] = await Promise.all([
      call("loom-run-start", ctx, { agentId: agent.id, goal: "one", steps: [{ tool: "file_read", input }] }),
      call("loom-run-start", ctx, { agentId: agent.id, goal: "two", steps: [{ tool: "file_read", input }] }),
    ]);
    assert.equal(execCalls, 1, "only the run that fits the cap may execute");
    assert.deepEqual([r1.result.run.status, r2.result.run.status].sort(), ["completed", "halted"]);
    const halted = [r1, r2].find((r) => r.result.run.status === "halted");
    assert.match(halted.result.run.stoppedReason, /budget|bobbin/i);
    const b = (await call("loom-board", ctx, { agentId: agent.id })).result;
    assert.equal(b.selected.budget.usedTokens, 10, "used equals the one reservation, never past cap");
  });
  it("P2 bobbin reservation refunded on failed step; cap reusable after", async () => {
    let fail = true;
    const ctx = { ...A, concordLocalTier1: { execute: async () =>
      fail ? { ok: false, error: "read failed TEST" } : { ok: true, text: "read TEST" } } };
    const agent = (await call("loom-agent-save", ctx, { name: "Refund TEST", tools: ["file_read"], budgetTokens: 10 })).result.agent;
    const input = "x".repeat(40);
    const failed = await call("loom-run-start", ctx, { agentId: agent.id, goal: "one", steps: [{ tool: "file_read", input }] });
    assert.notEqual(failed.result.run.status, "completed");
    assert.equal(failed.result.board.selected.budget.usedTokens, 0, "failed step reservation refunded");
    fail = false;
    const ran = await call("loom-run-start", ctx, { agentId: agent.id, goal: "two", steps: [{ tool: "file_read", input }] });
    assert.equal(ran.result.run.status, "completed", "refunded cap fits the retry");
    assert.equal(ran.result.board.selected.budget.usedTokens, 10);
  });
  it("P2 calendar concurrent calls create exactly one reminder", async () => {
    const agent = (await call("loom-agent-save", A, { name: "CalConc TEST", tools: ["dtu_read"] })).result.agent;
    let created = 0; const events = [];
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, p) => {
        created++; await new Promise((r) => setTimeout(r, 25));
        const ev = { id: "ev" + created, description: p.description };
        events.push(ev); return { ok: true, result: { id: ev.id } };
      }],
      ["calendar.events-search", async () => ({ ok: true, result: { events: [...events], total: events.length } })],
    ]);
    const [r1, r2] = await Promise.all([
      call("loom-calendar", A, { agentId: agent.id, date: "2026-12-28", time: "09:00", title: "One" }),
      call("loom-calendar", A, { agentId: agent.id, date: "2026-12-28", time: "09:00", title: "Two" }),
    ]);
    assert.equal(created, 1, "concurrent same-slot calls dispatch exactly once");
    assert.equal([r1, r2].filter((r) => r.result.confirmed && !r.result.deduped).length, 1);
    assert.equal([r1, r2].filter((r) => r.result.confirmed && r.result.deduped).length, 1,
      "second call dedupes against the verified-alive reminder: " + JSON.stringify([r1.result, r2.result]));
  });
});

describe("agents loom audit-17 pass4", () => {
  it("P2 bobbin refund survives agent re-save mid-step; failed step not charged", async () => {
    let fail = true; let entered; const enteredP = new Promise((r) => { entered = r; });
    const ctx = { ...A, concordLocalTier1: { execute: async () => {
      entered(); await new Promise((r) => setTimeout(r, 25));
      return fail ? { ok: false, error: "read failed TEST" } : { ok: true, text: "read TEST" };
    } } };
    const agent = (await call("loom-agent-save", ctx, { name: "Resave TEST", tools: ["file_read"], budgetTokens: 10 })).result.agent;
    const input = "x".repeat(40); // reservation 10 = cap
    const runP = call("loom-run-start", ctx, { agentId: agent.id, goal: "one", steps: [{ tool: "file_read", input }] });
    await enteredP; // reservation held, step in flight
    const renamed = await call("loom-agent-save", ctx, { id: agent.id, name: "Resave Renamed TEST", tools: ["file_read"], budgetTokens: 10 });
    assert.equal(renamed.ok, true, JSON.stringify(renamed));
    const failed = await runP;
    assert.notEqual(failed.result.run.status, "completed");
    const b = (await call("loom-board", ctx, { agentId: agent.id })).result;
    assert.equal(b.selected.budget.usedTokens, 0, "re-save mid-step must not orphan the refund: failed step charged");
    fail = false;
    const ran = await call("loom-run-start", ctx, { agentId: agent.id, goal: "two", steps: [{ tool: "file_read", input }] });
    assert.equal(ran.result.run.status, "completed", "refunded cap fits the retry after re-save");
    assert.equal(ran.result.board.selected.budget.usedTokens, 10, "success after re-save charges exactly once");
  });
  it("P2 calendar call queued on slot lock creates nothing for agent deleted while queued", async () => {
    const agent = (await call("loom-agent-save", A, { name: "CalQueue TEST", tools: ["dtu_read"] })).result.agent;
    let attempts = 0; let entered; const enteredP = new Promise((r) => { entered = r; });
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async () => {
        attempts++; entered(); await new Promise((r) => setTimeout(r, 25));
        if (attempts === 1) return { ok: false, error: "calendar refused TEST" };
        return { ok: true, result: { id: "ev" + attempts } };
      }],
      ["calendar.events-search", async () => ({ ok: true, result: { events: [], total: 0 } })],
    ]);
    const firstP = call("loom-calendar", A, { agentId: agent.id, date: "2026-12-28", time: "09:00", title: "One" });
    await enteredP; // first holds the slot lock, dispatch in flight
    const secondP = call("loom-calendar", A, { agentId: agent.id, date: "2026-12-28", time: "09:00", title: "Two" });
    await new Promise((r) => setTimeout(r, 5)); // second queued on the lock
    const del = await call("loom-agent-delete", A, { id: agent.id });
    assert.equal(del.ok, true, JSON.stringify(del));
    const [first, second] = await Promise.all([firstP, secondP]);
    assert.equal(first.result.confirmed, false, "first dispatch failed, not confirmed");
    assert.equal(attempts, 1, "queued call must not dispatch for a deleted agent");
    assert.equal(second.ok, false, "queued call refused after delete: " + JSON.stringify(second));
    assert.match(second.error || "", /agent not found/i);
    const s = globalThis._concordSTATE.agentsLens;
    assert.equal([...(s.loomReceipts?.keys() || [])].filter((k) => k.includes(agent.id)).length, 0, "no receipt resurrected");
    assert.equal((await call("loom-board", A, {})).result.totalAgents, 0);
  });
  it("P2 calendar in-flight dispatch finishing after delete writes no receipt, not confirmed", async () => {
    const agent = (await call("loom-agent-save", A, { name: "CalFlight TEST", tools: ["dtu_read"] })).result.agent;
    let created = 0; let entered; const enteredP = new Promise((r) => { entered = r; });
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async () => {
        created++; entered(); await new Promise((r) => setTimeout(r, 25));
        return { ok: true, result: { id: "evFlight" } };
      }],
      ["calendar.events-search", async () => ({ ok: true, result: { events: [], total: 0 } })],
    ]);
    const callP = call("loom-calendar", A, { agentId: agent.id, date: "2026-12-28", time: "09:00" });
    await enteredP;
    await call("loom-agent-delete", A, { id: agent.id });
    const res = await callP;
    assert.equal(created, 1, "dispatch was already in flight");
    assert.equal(res.result.confirmed, false, "deleted agent reminder never confirmed: " + JSON.stringify(res.result));
    const s = globalThis._concordSTATE.agentsLens;
    assert.equal([...(s.loomReceipts?.keys() || [])].filter((k) => k.includes(agent.id)).length, 0, "no receipt written after delete");
  });
});

describe("agents loom: approvals show what they approve", () => {
  it("a waiting write shows the exact card it will save, and approving saves that card", async () => {
    const created = [];
    globalThis.__concordLensActions = new Map();
    const ctx = { ...A, runMacro: async (domain, name, input) => {
      if (domain === "dtu" && name === "create") { created.push(input); return { ok: true, dtu: { id: "dtu_preview_1", title: input.title } }; }
      return { ok: false, error: "not in this test" };
    } };
    const agent = (await call("loom-agent-save", A, {
      name: "Previewer TEST", goal: "Save a note", tools: ["dtu_create"], budgetTokens: 5000,
    })).result.agent;
    const started = (await call("loom-run-start", ctx, { agentId: agent.id, goal: "Save a note", steps: [{ tool: "dtu_create", input: "Pallet sizes" }] })).result;
    assert.equal(started.run.status, "waiting_approval");
    const step = started.board.runs[0].steps[0];
    assert.equal(step.label, "Save a new card");
    assert.equal(step.preview.action, "Save this card to your Binder");
    assert.deepEqual(step.preview.fields.map((f) => [f.label, f.value]), [["Title", "Pallet sizes"], ["Text", "Pallet sizes"]]);
    const board = (await call("loom-board", A, {})).result;
    assert.equal(board.runs[0].steps[0].preview.fields[0].value, "Pallet sizes", "the board shows the same preview");
    assert.ok(board.tools.every((t) => typeof t.label === "string" && !/_/.test(t.label)), "every tool has a plain name");
    assert.doesNotMatch(board.note, /warp|bobbin|shuttle/i);
    await call("loom-step-decide", ctx, { runId: started.run.id, decision: "approve" });
    assert.equal(created.length, 1, "approving runs the previewed save once");
    assert.equal(created[0].title, "Pallet sizes");
    assert.equal(created[0].human.summary, "Pallet sizes");
  });

  it("a web search waits with the search words shown; a read step shows its output", async () => {
    const agent = (await call("loom-agent-save", A, {
      name: "Reader TEST", goal: "Look up crates", tools: ["dtu_read", "web_search"], budgetTokens: 5000,
    })).result.agent;
    const r = (await call("loom-run-start", A, { agentId: agent.id, goal: "crates", steps: [
      { tool: "dtu_read", input: "crates" }, { tool: "web_search", input: "standard pallet size" },
    ] })).result;
    const [read, search] = r.board.runs[0].steps;
    assert.equal(read.status, "ok");
    assert.deepEqual(read.output, { cards: [] }, "a read with no matches says so instead of nothing");
    assert.equal(search.status, "waiting_approval");
    assert.equal(search.preview.fields[0].value, "standard pallet size");
    assert.match(search.preview.note, /leave Concord/);
  });
});
