import { triggersEnabled, MIN_AUTO_INTERVAL_MS, MAX_AUTO_RUNS_PER_USER_PER_DAY } from "../lib/agent-trigger-runner.js";
import { guardAnonWrites } from "../lib/lens-authz.js";
import { TASK_PROMPTS } from "../lib/prompt-registry.js";
import { executeToolCall } from "../lib/chat-agent.js";
import { handlerFailure } from "../lib/lens-action-dispatch.js";
import { requireList } from "../lib/lens-inputs.js";
import { executorForUser, tier1ConnectedForUser } from "../lib/concord-local/tier1-relay.js";
import { executorForUserTier2, tier2StatusForUser } from "../lib/concord-local/tier2-registry.js";
import { registerLensExportProvider } from "../lib/lens-export.js";
// server/domains/agents.js
// Domain actions for autonomous agents: capability scoring, task routing,
// swarm coordination, performance benchmarking — plus a real agent runtime:
// autonomous multi-step run loop, tool-call inspection, agent-to-agent
// orchestration graphs, scheduled/triggered runs, conversation threads,
// cost/token budgets with enforcement, and template marketplace import.

export default function registerAgentsActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  // NOTE (Wave 3 audit fix): these four diagnostic handlers used to read ONLY
  // `artifact.data` and ignore `params` entirely (`_params` was a discarded
  // arg). The frontend Agent Control Center never persists `skills` /
  // `taskHistory` / `metrics` / `task` / `agents` onto its artifacts — those
  // fields belong to live, derived state (tool list, run history, roster
  // snapshot), not to what the UI stores for a single agent record. With the
  // old signature every call therefore read empty defaults and produced a
  // constant, near-meaningless result (0% success, "No agents available for
  // routing.", etc.) regardless of real agent activity. Merging `params` over
  // `artifact.data` lets a caller pass live-computed values (see
  // app/lenses/agents/page.tsx#buildActionParams) without requiring a
  // persisted-artifact round trip first; when no params are given, behavior
  // is unchanged (data === artifact.data), so existing callers are unaffected.
  registerLensAction("agents", "evaluateCapability", (ctx, artifact, params) => {
    const data = { ...(artifact.data || {}), ...(params || {}) };
    const skills = data.skills || [];
    const taskHistory = data.taskHistory || [];
    const successRate = taskHistory.length > 0
      ? taskHistory.filter(t => t.success || t.status === "completed").length / taskHistory.length : 0;
    const avgLatency = taskHistory.length > 0
      ? taskHistory.reduce((s, t) => s + (parseFloat(t.latencyMs) || 0), 0) / taskHistory.length : 0;
    const skillCoverage = skills.length;
    const capabilityScore = Math.round((successRate * 40 + Math.min(skillCoverage / 10, 1) * 30 + Math.max(0, 1 - avgLatency / 5000) * 30) * 100) / 100;
    return {
      ok: true, result: {
        agentName: data.name || artifact.title,
        capabilityScore,
        successRate: Math.round(successRate * 100),
        avgLatencyMs: Math.round(avgLatency),
        skillCount: skillCoverage,
        tasksCompleted: taskHistory.filter(t => t.success || t.status === "completed").length,
        totalTasks: taskHistory.length,
        tier: capabilityScore >= 80 ? "Elite" : capabilityScore >= 60 ? "Proficient" : capabilityScore >= 40 ? "Developing" : "Novice",
        recommendations: [
          successRate < 0.7 ? "Improve task completion reliability" : null,
          avgLatency > 3000 ? "Optimize response latency" : null,
          skillCoverage < 5 ? "Expand skill repertoire" : null,
        ].filter(Boolean),
      },
    };
  });

  registerLensAction("agents", "routeTask", (ctx, artifact, params) => {
  try {
    const data = { ...(artifact.data || {}), ...(params || {}) };
    const task = data.task || {};
    const agents = requireList(data.agents, "agents");
    if (!Array.isArray(agents)) return agents;
    if (agents.length === 0) return { ok: true, result: { message: "No agents available for routing." } };

    // Wave 4 fix (docs/WAVE4_INVENTORY.md line 87 / agents-capability-map.md):
    // `task.requiredSkills` had no UI to author a task definition, so every
    // real caller sent an empty array and the skill-match term below always
    // fell back to the neutral 0.5 default — ranking never actually reflected
    // a skill filter. A caller can now instead pass `taskDefinitionId`
    // pointing at a saved definition (see createTaskDefinition/
    // listTaskDefinitions below); when it resolves, its `requiredSkills`
    // WIN over an inline `task.requiredSkills` array so a saved definition is
    // the source of truth once one is picked. The inline-array shape is kept
    // working unchanged for back-compat with existing callers that never
    // adopt task definitions.
    let taskSkills = Array.isArray(task.requiredSkills) ? task.requiredSkills : [];
    let taskName = task.name || "Unnamed task";
    let taskDefinition = null;
    const taskDefinitionId = aClean(data.taskDefinitionId, 80);
    if (taskDefinitionId) {
      const s = getAgentState();
      if (s) {
        const defs = arr(s.taskDefinitions, aActor(ctx));
        taskDefinition = defs.find(d => d.id === taskDefinitionId) || null;
      }
      if (taskDefinition) {
        taskSkills = Array.isArray(taskDefinition.requiredSkills) ? taskDefinition.requiredSkills : [];
        taskName = taskDefinition.name;
      }
    }

    const scored = agents.map(a => {
      const agentSkills = (a.skills || []).map(s => s.toLowerCase());
      const skillMatch = taskSkills.filter(s => agentSkills.includes(s.toLowerCase())).length;
      const skillScore = taskSkills.length > 0 ? skillMatch / taskSkills.length : 0.5;
      const loadScore = Math.max(0, 1 - (parseInt(a.currentLoad) || 0) / 10);
      const reliabilityScore = parseFloat(a.reliability) || 0.5;
      const total = Math.round((skillScore * 0.5 + loadScore * 0.25 + reliabilityScore * 0.25) * 100);
      return { name: a.name, score: total, skillMatch, currentLoad: a.currentLoad || 0, reliability: reliabilityScore };
    }).sort((a, b) => b.score - a.score);
    return {
      ok: true,
      result: {
        task: taskName,
        taskDefinitionId: taskDefinition ? taskDefinition.id : null,
        requiredSkills: taskSkills,
        bestAgent: scored[0]?.name,
        rankings: scored.slice(0, 5),
        totalAgents: agents.length,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("agents", "swarmStatus", (ctx, artifact, params) => {
    const agents = params?.agents || artifact.data?.agents || [];
    const active = agents.filter(a => a.status === "active" || a.status === "running");
    const idle = agents.filter(a => a.status === "idle");
    const errored = agents.filter(a => a.status === "error" || a.status === "failed");
    const totalTasks = agents.reduce((s, a) => s + (parseInt(a.tasksCompleted) || 0), 0);
    const avgLoad = agents.length > 0 ? agents.reduce((s, a) => s + (parseInt(a.currentLoad) || 0), 0) / agents.length : 0;
    return {
      ok: true, result: {
        totalAgents: agents.length, active: active.length, idle: idle.length, errored: errored.length,
        totalTasksCompleted: totalTasks, avgLoad: Math.round(avgLoad * 10) / 10,
        healthScore: agents.length > 0 ? Math.round(((active.length + idle.length) / agents.length) * 100) : 0,
        alerts: errored.length > 0 ? [`${errored.length} agent(s) in error state`] : [],
      },
    };
  });

  registerLensAction("agents", "benchmarkAgent", (ctx, artifact, params) => {
    const data = { ...(artifact.data || {}), ...(params || {}) };
    const metrics = data.metrics || {};
    const throughput = parseFloat(metrics.tasksPerMinute) || 0;
    const accuracy = parseFloat(metrics.accuracy) || 0;
    const uptime = parseFloat(metrics.uptimePercent) || 99;
    const memoryMB = parseFloat(metrics.memoryMB) || 0;
    const score = Math.round((throughput / 10 * 25 + accuracy * 25 + uptime / 100 * 25 + Math.max(0, 1 - memoryMB / 1024) * 25) * 100) / 100;
    return {
      ok: true, result: {
        agentName: data.name || artifact.title, benchmarkScore: Math.min(100, score),
        metrics: { throughput, accuracy: Math.round(accuracy * 100), uptimePercent: uptime, memoryMB },
        grade: score >= 90 ? "A" : score >= 75 ? "B" : score >= 60 ? "C" : score >= 40 ? "D" : "F",
      },
    };
  });

  // ─────────────────────────────────────────────────────────────────────
  // Agent runtime — per-user persistent state in globalThis._concordSTATE.
  // ─────────────────────────────────────────────────────────────────────

  function getAgentState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.agentsLens) STATE.agentsLens = {};
    const a = STATE.agentsLens;
    if (!(a.runs instanceof Map)) a.runs = new Map();          // userId -> Array<run>
    if (!(a.threads instanceof Map)) a.threads = new Map();    // userId -> Map<agentId, thread>
    if (!(a.schedules instanceof Map)) a.schedules = new Map();// userId -> Array<schedule>
    if (!(a.budgets instanceof Map)) a.budgets = new Map();    // userId -> Map<agentId, budget>
    if (!(a.graphs instanceof Map)) a.graphs = new Map();      // userId -> Array<graph>
    if (!(a.taskDefinitions instanceof Map)) a.taskDefinitions = new Map(); // userId -> Array<taskDefinition>
    return a;
  }
  function saveAgents() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const aId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const aActor = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const aClean = (v, max = 400) => String(v == null ? "" : v).trim().slice(0, max);
  const aNum = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  const arr = (m, k) => { if (!m.has(k)) m.set(k, []); return m.get(k); };
  const submap = (m, k) => { if (!(m.get(k) instanceof Map)) m.set(k, new Map()); return m.get(k); };
  // Figma50 standing strict helpers: no coercion on UI writes.
  const RESERVED_IDS = new Set(["__proto__", "constructor", "toString"]);
  const isObj = (v) => v != null && typeof v === "object" && !Array.isArray(v);
  function sStr(v, max, label, required = false) {
    if (v == null) return required ? { error: `${label} required` } : { value: "" };
    if (typeof v !== "string") return { error: `${label} must be text` };
    const value = v.trim();
    if (required && !value) return { error: `${label} required` };
    if (value.length > max) return { error: `${label} is too long (max ${max})` };
    return { value };
  }
  function sId(v, label, required = true) {
    const r = sStr(v, 80, label, required); if (r.error) return r;
    if (r.value && RESERVED_IDS.has(r.value)) return { error: `${label} is a reserved name` };
    return r;
  }
  function sInt(v, label, min, max) {
    if (v == null) return { value: null };
    if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max)
      {return { error: `${label} must be a whole number between ${min} and ${max}` };}
    return { value: v };
  }
  const sErr = (error) => ({ ok: false, error, message: error });

  // ── Tool catalog ──────────────────────────────────────────────────────
  // Every step executes for real or fails honestly. `live` tools run against
  // Concord's real runtime (web search via expert_mode, the user's own DTUs,
  // the local LLM). The rest have no backing a goal string can drive and
  // return a "not_connected" step instead of invented output.
  const TOOL_CATALOG = {
    web_search:   { kind: "io",      live: true },
    dtu_create:   { kind: "write",   live: true },
    dtu_read:     { kind: "read",    live: true },
    summarize:    { kind: "compute", live: true },
    // ConKay verified solvers, headless (lib/conkay/nextgen/agent-tool.js):
    // step input is a JSON params object {mode: catalogue|compose|direct, ...};
    // a non-JSON step input runs mode=catalogue. Dynamic import keeps the
    // solver registry out of domain-registration load.
    conkay_solver:{ kind: "compute", live: true },
    classify:     { kind: "compute", live: true },
    text_generate:{ kind: "compute", live: true },
    dtu_update:   { kind: "write",   live: false },
    db_query:     { kind: "read",    live: false },
    graph_check:  { kind: "read",    live: false },
    metric_read:  { kind: "read",    live: false },
    alert_send:   { kind: "io",      live: false },
    // Concord Local Tier 2 (paired companion daemon): exec runs only on
    // the user's paired device, only inside a workspace grant with exec
    // enabled, under the daemon's own approval gates. Live in catalog;
    // `connected` is honest per session (see toolCatalog).
    code_execute: { kind: "io",      live: true, tier: 2, requires: "paired-device-exec", scope: "Runs only on your paired Concord Local device, inside a workspace grant with exec enabled. Without a paired device online with an exec grant: not connected." },
    // Concord Local Tier 1: live ONLY inside a browser session holding a
    // folder grant (Settings → Local files). The server alone cannot touch
    // a user's disk; runTool routes these to ctx.concordLocalTier1 (the
    // client-relayed grant executor) and otherwise reports not_connected
    // with the grant instruction instead of inventing file contents.
    file_read:    { kind: "read",    live: true, tier: 1, requires: "browser-folder-grant", scope: "Reads only inside folders the user granted in this browser session (Settings → Local files), or on a paired Concord Local device (Tier 2 fallback). Without either: not connected." },
    file_write:   { kind: "write",   live: true, tier: 1, requires: "browser-folder-grant", scope: "read+propose folders get diffs only; a write applies only in read+write mode after the user approves the diff. Falls back to a paired Concord Local device (Tier 2) when no browser grant exists. Without either: not connected." },
  };
  function toolMeta(name) {
    return TOOL_CATALOG[name] || { kind: "compute", live: false };
  }
  // Plain names for each tool, shown to people instead of the ids.
  const TOOL_LABELS = {
    web_search: "Search the web", dtu_create: "Save a new card", dtu_read: "Look in your cards",
    summarize: "Summarize", conkay_solver: "Run a Concord solver", classify: "Sort into groups",
    text_generate: "Write text", dtu_update: "Change a card", db_query: "Query a database",
    graph_check: "Check the knowledge map", metric_read: "Read a metric", alert_send: "Send an alert",
    code_execute: "Run a command on your computer", file_read: "Read a file on your computer",
    file_write: "Write a file on your computer",
  };
  const toolLabel = (name) => TOOL_LABELS[name] || String(name || "Step").replace(/_/g, " ");
  // The exact call a write/io step will make once approved. Built from
  // the same inputs runTool uses, so what is shown is what runs.
  const dtuCreateParams = (stepInput, context) => ({
    title: String(stepInput || "").slice(0, 120),
    summary: String(context || "").slice(0, 1500) || String(stepInput || ""),
  });
  function writePreview(toolName, stepInput, context) {
    const input = String(stepInput || "");
    if (toolName === "dtu_create") {
      const p = dtuCreateParams(input, context);
      return { action: "Save this card to your Binder", fields: [
        { label: "Title", value: p.title },
        { label: "Text", value: p.summary },
      ] };
    }
    if (toolName === "web_search") {
      return { action: "Send this search to the web search service", fields: [
        { label: "Search for", value: input },
      ], note: "The search words leave Concord. Nothing is saved." };
    }
    if (toolName === "code_execute") {
      return { action: "Run this on your paired computer", fields: [{ label: "Command", value: input }] };
    }
    if (toolName === "file_write") {
      return { action: "Write this file on your computer", fields: [{ label: "File and contents", value: input }] };
    }
    return { action: toolLabel(toolName), fields: [{ label: "Input", value: input }] };
  }
  // What a finished step produced, readable without the raw record.
  function stepOutputView(output) {
    if (!isObj(output)) return null;
    const view = {};
    if (typeof output.text === "string" && output.text) view.text = output.text.slice(0, 6000);
    if (Array.isArray(output.results)) {
      view.results = output.results.filter(isObj).slice(0, 8).map((x) => ({
        title: String(x.title || x.url || "Result").slice(0, 200),
        url: typeof x.url === "string" && /^https:\/\//.test(x.url) ? x.url : null,
        snippet: String(x.snippet || "").slice(0, 400),
      }));
    }
    if (Array.isArray(output.dtus)) {
      view.cards = output.dtus.filter(isObj).slice(0, 8).map((x) => ({ id: x.id, title: String(x.title || "(untitled)").slice(0, 200), summary: String(x.summary || "").slice(0, 300) }));
    }
    if (typeof output.dtuId === "string" && output.dtuId) view.saved = { id: output.dtuId, title: String(output.title || "").slice(0, 200) };
    if (output.mode) view.solver = { mode: String(output.mode) };
    return Object.keys(view).length ? view : null;
  }
  // Rough token estimate (chars / 4) for budget accounting; always labelled
  // as an estimate in run records.
  const estTokens = (...parts) => Math.ceil(parts.map((p) => (typeof p === "string" ? p : JSON.stringify(p ?? ""))).join("").length / 4);
  const llmText = (res) => String(res?.text || res?.content || res?.message?.content || "").trim();

  function searchOwnDtus(userId, query) {
    const dtus = globalThis._concordSTATE?.dtus;
    if (!dtus || typeof dtus.values !== "function") return [];
    const terms = String(query).toLowerCase().split(/\W+/).filter((t) => t.length > 3).slice(0, 8);
    const hits = [];
    for (const d of dtus.values()) {
      const owner = d?.ownerId || d?.author || d?.userId || d?.createdBy || d?.meta?.createdBy;
      if (owner !== userId) continue;
      const hay = `${d?.title || ""} ${d?.human?.summary || ""}`.toLowerCase();
      const score = terms.reduce((n, t) => n + (hay.includes(t) ? 1 : 0), 0);
      if (score > 0) hits.push({ id: d.id, title: d.title || "(untitled)", summary: String(d?.human?.summary || "").slice(0, 300), score });
    }
    return hits.sort((x, y) => y.score - x.score).slice(0, 5);
  }

  // Execute one step for real. Returns { ok, status, output|error, latencyMs, tokens, kind }.
  async function runTool(ctx, userId, toolName, stepInput, agent = {}, context = "") {
    const meta = toolMeta(toolName);
    const t0 = Date.now();
    const done = (ok, payload, extraTokens = "") => ({
      ok,
      status: ok ? "ok" : (payload.notConnected ? "not_connected" : "error"),
      ...(ok ? { output: payload } : { error: payload.error }),
      latencyMs: Date.now() - t0,
      tokens: ok ? estTokens(stepInput, context, payload, extraTokens) : 0,
      kind: meta.kind,
    });
    if (!meta.live) {
      return done(false, { notConnected: true, error: `${toolName} is not connected in Concord; no output was produced` });
    }
    // Concord Local Tier 1 file tools execute in the user's browser, under
    // their folder grant — never on this server. The client-relayed
    // executor arrives on ctx.concordLocalTier1 (core-lib seam); without
    // it there is no grant in this session and the honest answer is
    // not_connected with the way to grant, not fabricated contents.
    if (toolName === "file_read" || toolName === "file_write" || toolName === "code_execute") {
      // ctx executor wins (tests / in-process); otherwise the live
      // browser relay for this user (socket grant announcement), then
      // the paired-device registry (Tier 2). code_execute is Tier 2
      // only — a browser folder grant can never run commands.
      const tier1 = toolName === "code_execute"
        ? null
        : (ctx?.concordLocalTier1 || executorForUser(userId));
      const tier2 = (!tier1 || typeof tier1.execute !== "function")
        ? (ctx?.concordLocalTier2 || executorForUserTier2(userId, { tool: toolName }))
        : null;
      const executor = (tier1 && typeof tier1.execute === "function") ? tier1 : tier2;
      if (!executor || typeof executor.execute !== "function") {
        return done(false, {
          notConnected: true,
          error: toolName === "code_execute"
            ? "code_execute needs a paired Concord Local device online with an exec-enabled workspace grant: pair your computer in Settings → Local files and enable exec for a workspace. Nothing was run."
            : `${toolName} needs a folder grant in this browser session (Settings → Local files, Chrome/Edge desktop) or a paired Concord Local device online. No file was read or written.`,
        });
      }
      try {
        const r = await executor.execute(toolName, stepInput, context);
        if (!r?.ok) {
          const notConnected = ["not_connected", "exec_not_granted", "device_revoked"].includes(r?.code);
          return done(false, { notConnected, error: r?.error || `${toolName} failed on the local device` });
        }
        const { ok: _ok, ...rest } = r;
        return done(true, rest);
      } catch (e) {
        return done(false, { error: String(e?.message || e) });
      }
    }
    try {
      if (toolName === "web_search" || toolName === "dtu_create") {
        const runMacro = ctx?.runMacro || globalThis.__concordRunMacro;
        const lensActions = ctx?.lensActions || globalThis.__concordLensActions || new Map();
        if (typeof runMacro !== "function") return done(false, { error: "tool runtime unavailable" });
        const call = toolName === "web_search"
          ? { tool: "web_search", params: { query: stepInput, limit: 5 } }
          : { tool: "create_dtu", params: dtuCreateParams(stepInput, context) };
        const r = await executeToolCall(ctx, runMacro, lensActions, call);
        if (!r?.ok) return done(false, { error: r?.error || `${toolName} failed` });
        const { tool: _t, ok: _o, ...rest } = r;
        return done(true, rest);
      }
      if (toolName === "conkay_solver") {
        const { runAgentSolverTool } = await import("../lib/conkay/nextgen/agent-tool.js");
        let params = { mode: "catalogue" };
        const text = String(stepInput || "").trim();
        if (text.startsWith("{")) {
          try { params = JSON.parse(text); }
          catch { return done(false, { error: "conkay_solver step input must be a JSON params object {mode: catalogue|compose|direct, ...}" }); }
        }
        const r = await runAgentSolverTool(params);
        return r.ok
          ? done(true, { mode: r.mode, result: r.result, receipt: r.receipt })
          : done(false, { error: r.result?.message || r.result?.error || "conkay_solver refused" });
      }
      if (toolName === "dtu_read") {
        const hits = searchOwnDtus(userId, stepInput);
        return done(true, { query: stepInput, found: hits.length, dtus: hits });
      }
      // summarize / classify / text_generate → local LLM
      if (!ctx?.llm?.chat) return done(false, { error: "llm_unavailable" });
      const res = await ctx.llm.chat({
        system: TASK_PROMPTS.agentLensStep({ agentName: agent.name, goal: agent.goal, tool: toolName, guidance: agent.guidance || [] }),
        messages: [{ role: "user", content: `${stepInput}${context ? `\n\nMaterial:\n${context.slice(0, 6000)}` : ""}` }],
        temperature: 0.3,
        maxTokens: 600,
        slot: "utility",
      });
      const text = llmText(res);
      if (!text) return done(false, { error: "llm_empty_response" });
      // Name the model that answered, so a run shows what really did the work.
      return done(true, { text, model: res?.model || null, brain: res?.brain || "utility" }, text);
    } catch (e) {
      return done(false, { error: String(e?.message || e) });
    }
  }

  // Material a later step can work from: the text of earlier successful steps.
  const stepMaterial = (steps) => steps
    .filter((st) => st.status === "ok")
    .map((st) => {
      const o = st.output || {};
      if (o.text) return o.text;
      if (Array.isArray(o.results)) return o.results.map((x) => `${x.title}: ${x.snippet}`).join("\n");
      if (Array.isArray(o.dtus)) return o.dtus.map((x) => `${x.title}: ${x.summary}`).join("\n");
      return "";
    })
    .filter(Boolean)
    .join("\n\n");

  const recentGuidance = (s, userId, agentId) => {
    const thread = submap(s.threads, userId).get(agentId);
    return thread ? thread.messages.filter((m) => m.role === "user").slice(-3).map((m) => m.text.slice(0, 300)) : [];
  };

  const runStatus = (steps) => {
    if (!steps.length) return "failed";
    const okCount = steps.filter((st) => st.status === "ok").length;
    return okCount === steps.length ? "completed" : okCount === 0 ? "failed" : "partial";
  };

  // The tool catalog, with honest live/scope per tool. Chat/agent UIs read
  // this so "live" is never claimed wider than the backing: Tier 1 file
  // tools are live only under a browser folder grant (see scope).
  registerLensAction("agents", "toolCatalog", (ctx, _a, _params = {}) => {
    const tier1Connected = typeof ctx?.concordLocalTier1?.execute === "function" || tier1ConnectedForUser(aActor(ctx));
    const tier2 = tier2StatusForUser(aActor(ctx));
    const tier2Connected = typeof ctx?.concordLocalTier2?.execute === "function" || tier2.connected;
    const tier2ExecConnected = typeof ctx?.concordLocalTier2?.execute === "function" || tier2.execConnected;
    return {
      ok: true,
      result: {
        tools: Object.entries(TOOL_CATALOG).map(([name, meta]) => ({
          name,
          kind: meta.kind,
          live: meta.live,
          ...(meta.tier ? { tier: meta.tier } : {}),
          ...(meta.requires ? { requires: meta.requires } : {}),
          ...(meta.scope ? { scope: meta.scope } : {}),
          // Live-in-catalog ≠ connected in this session for grant tools.
          // File tools connect via a Tier 1 grant OR a paired device;
          // code_execute only via a paired device with an exec grant.
          ...(meta.requires === "browser-folder-grant" ? { connected: tier1Connected || tier2Connected } : {}),
          ...(meta.requires === "paired-device-exec" ? { connected: tier2ExecConnected } : {}),
        })),
      },
    };
  });

  registerLensAction("agents", "executeRun", async (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = aActor(ctx);
      const agentId = aClean(params.agentId, 80);
      if (!agentId) return { ok: false, error: "agentId required" };
      const agentName = aClean(params.agentName, 120) || agentId;
      const goal = aClean(params.goal, 500) || "Complete assigned objective";
      const toolless = Array.isArray(params.tools) && params.tools.length === 0;
      const tools = Array.isArray(params.tools) && params.tools.length
        ? params.tools.map(t => aClean(t, 60)).filter(Boolean)
        : ["dtu_read", "summarize", "classify"];
      const maxSteps = Math.min(Math.max(aNum(params.maxSteps, 5), 1), 20);

      // CKPT-19: with CONCORD_COCKPIT_RUNS on, the run is a cockpit run (goal-shaped steps, receipts,
      // confirm cards). A tool-less agent (tools: [] on purpose) gets a written answer and no tool call.
      try {
        const { cockpitFlag } = await import("../lib/cockpit/flags.js");
        if (cockpitFlag("RUNS") && ctx?.db) {
          const { runAgentOnCore } = await import("../lib/cockpit/agents-run.js");
          const core = await runAgentOnCore({
            db: ctx.db, userId, goal, allowTools: toolless ? [] : tools, maxSteps,
            runMacro: ctx.runMacro || globalThis.__concordRunMacro, lensActions: ctx.lensActions || globalThis.__concordLensActions,
          });
          if (core) {
            const tokens = Number(core.usage?.tokensIn || 0) + Number(core.usage?.tokensOut || 0);
            const run = {
              id: aId("run"), agentId, agentName, goal, status: core.status, stoppedReason: null,
              steps: core.steps, stepCount: core.steps.length,
              totalLatencyMs: core.steps.reduce((x, st) => x + st.latencyMs, 0), totalTokens: tokens, tokensEstimated: true,
              cockpitRunId: core.cockpitRunId, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(),
            };
            const coreRuns = arr(s.runs, userId);
            coreRuns.unshift(run);
            if (coreRuns.length > 200) coreRuns.length = 200;
            const b = submap(s.budgets, userId).get(agentId);
            if (b) { b.tokensUsed = (b.tokensUsed || 0) + tokens; submap(s.budgets, userId).set(agentId, b); }
            saveAgents();
            return { ok: true, result: { run, budgetRemaining: b ? Math.max(0, b.tokenLimit - b.tokensUsed) : null } };
          }
        }
      } catch { /* fall through to the existing loop */ }

      // Budget enforcement
      const budgetMap = submap(s.budgets, userId);
      const budget = budgetMap.get(agentId) || null;
      let tokensSpent = 0;

      const steps = [];
      let status = "completed";
      let stoppedReason = null;
      const startedAt = new Date().toISOString();

      const agent = { name: agentName, goal, guidance: recentGuidance(s, userId, agentId) };
      for (let i = 0; i < maxSteps; i++) {
        const tool = tools[i % tools.length];
        // Budget check before spending: halt once the enforced limit is reached.
        if (budget && budget.enforce && budget.tokenLimit - (budget.tokensUsed || 0) - tokensSpent <= 0) {
          status = "halted";
          stoppedReason = "token_budget_exceeded";
          break;
        }
        // File tools accept structured params.toolInput {op,path,query,
        // content}; every other tool keeps the goal-string step input.
        const stepInput = (tool === "file_read" || tool === "file_write" || tool === "code_execute") && params.toolInput && typeof params.toolInput === "object"
          ? params.toolInput : goal;
        const exec = await runTool(ctx, userId, tool, stepInput, agent, stepMaterial(steps));
        tokensSpent += exec.tokens;

        steps.push({
          index: i + 1,
          tool,
          toolKind: exec.kind,
          input: stepInput,
          ...(exec.ok ? { output: exec.output } : { error: exec.error }),
          latencyMs: exec.latencyMs,
          tokens: exec.tokens,
          tokensEstimated: true,
          status: exec.status,
          ts: new Date().toISOString(),
        });

        if (budget && budget.enforce && budget.tokenLimit - (budget.tokensUsed || 0) - tokensSpent < 0) {
          status = "halted";
          stoppedReason = "token_budget_exceeded";
          break;
        }
        // Convergence: once a summary exists the task is done.
        if (tool === "summarize" && exec.ok && i >= Math.min(2, maxSteps - 1)) {
          break;
        }
      }
      if (status !== "halted") status = runStatus(steps);

      const totalLatency = steps.reduce((x, st) => x + st.latencyMs, 0);
      const run = {
        id: aId("run"),
        agentId,
        agentName,
        goal,
        status,
        stoppedReason,
        steps,
        stepCount: steps.length,
        totalLatencyMs: totalLatency,
        totalTokens: tokensSpent,
        tokensEstimated: true,
        startedAt,
        finishedAt: new Date().toISOString(),
      };

      const runs = arr(s.runs, userId);
      runs.unshift(run);
      if (runs.length > 200) runs.length = 200;

      // Commit token spend against budget
      if (budget) {
        budget.tokensUsed = (budget.tokensUsed || 0) + tokensSpent;
        budgetMap.set(agentId, budget);
      }
      saveAgents();
      return { ok: true, result: { run, budgetRemaining: budget ? Math.max(0, budget.tokenLimit - budget.tokensUsed) : null } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // List runs for the user (optionally filtered by agent).
  registerLensAction("agents", "listRuns", (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = aActor(ctx);
      const agentId = aClean(params.agentId, 80);
      let runs = arr(s.runs, userId);
      if (agentId) runs = runs.filter(r => r.agentId === agentId);
      const limit = Math.min(Math.max(aNum(params.limit, 50), 1), 200);
      return { ok: true, result: { runs: runs.slice(0, limit), total: runs.length } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // Full step trace for one run — powers the tool-call inspector.
  registerLensAction("agents", "getRunTrace", (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = aActor(ctx);
      const runId = aClean(params.runId, 80);
      if (!runId) return { ok: false, error: "runId required" };
      const run = arr(s.runs, userId).find(r => r.id === runId);
      if (!run) return { ok: false, error: "run not found" };
      // Tree-friendly shape: a root with one child per step.
      const tree = {
        id: run.id,
        label: run.goal,
        meta: { status: run.status, tokens: run.totalTokens },
        children: run.steps.map(st => ({
          id: `step-${st.index}`,
          label: `${st.index}. ${st.tool}`,
          meta: { kind: st.toolKind, latencyMs: st.latencyMs, tokens: st.tokens },
        })),
      };
      return { ok: true, result: { run, tree } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // Delete one run from the calling user's run history — the run-history
  // leg (agents-014): run history had no delete after a completed run,
  // while agent / task-definition / trigger deletes all arm "Confirm
  // delete?". Any finished run may be deleted (completed / halted /
  // failed / partial); only a run still in flight is refused, so the
  // run loop is never cut mid-flight.
  registerLensAction("agents", "deleteRun", (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const runs = arr(s.runs, aActor(ctx));
      const runId = aClean(params.runId, 80);
      if (!runId) return { ok: false, error: "runId required" };
      const idx = runs.findIndex(r => r.id === runId);
      if (idx < 0) return { ok: false, error: "run not found" };
      const run = runs[idx];
      if (run.status === "running") return { ok: false, error: "run not terminal" };
      runs.splice(idx, 1);
      saveAgents();
      return { ok: true, result: { deleted: true } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // Identical team key: members + delegation edges (by member
  // position, so generated member ids do not defeat dedupe and
  // changed edges are a changed team, never deduped away).
  function graphDedupeKey(name, nodes, edges) {
    const idx = (id) => { const i = nodes.findIndex((n) => isObj(n) && n.id === id); return i >= 0 ? i : `id:${id}`; };
    return JSON.stringify([name,
      nodes.map((n) => [n?.agentId ?? null, n?.label ?? null, n?.role ?? null]),
      (Array.isArray(edges) ? edges : []).map((e) => [idx(e?.from), idx(e?.to), e?.label || "delegates"])]);
  }
  // ── Feature 3: agent-to-agent orchestration graph ────────────────────
  // Save a directed orchestration graph (orchestrator -> worker agents).
  registerLensAction("agents", "saveGraph", (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = aActor(ctx);
      const nameR = sStr(params.name, 120, "graph name", true); if (nameR.error) return sErr(nameR.error);
      const name = nameR.value;
      if (!Array.isArray(params.nodes) || params.nodes.length === 0) return { ok: false, error: "graph needs at least one node" };
      if (params.nodes.length > 50) return sErr("A team can have at most 50 members");
      const nodes = [];
      for (const n of params.nodes) {
        if (!isObj(n)) return sErr("Each team member must be an object");
        const idR = sId(n.id, "Member id", false); if (idR.error) return sErr(idR.error);
        const agR = sId(n.agentId, "Member agent", false); if (agR.error) return sErr(agR.error);
        const lbR = sStr(n.label, 120, "Member label"); if (lbR.error) return sErr(lbR.error);
        const roR = sStr(n.role, 40, "Member role"); if (roR.error) return sErr(roR.error);
        nodes.push({ id: idR.value || aId("node"), agentId: agR.value || null, label: lbR.value || "Agent", role: roR.value || "worker" });
      }
      if (new Set(nodes.map(n => n.id)).size !== nodes.length) return sErr("Team member ids must be unique");
      const nodeIds = new Set(nodes.map(n => n.id));
      if (params.edges != null && !Array.isArray(params.edges)) return sErr("Team edges must be a list");
      if ((params.edges || []).length > 200) return sErr("A team can have at most 200 delegation edges");
      const edges = [];
      for (const e of params.edges || []) {
        if (!isObj(e)) return sErr("Each delegation edge must be an object");
        const fR = sId(e.from, "Edge from"); if (fR.error) return sErr(fR.error);
        const toR = sId(e.to, "Edge to"); if (toR.error) return sErr(toR.error);
        const lbR = sStr(e.label, 60, "Edge label"); if (lbR.error) return sErr(lbR.error);
        if (!nodeIds.has(fR.value) || !nodeIds.has(toR.value)) return sErr("A delegation edge points at a member who is not in this team — nothing was saved");
        edges.push({ from: fR.value, to: toR.value, label: lbR.value || "delegates" });
      }
      const graphs = arr(s.graphs, userId);
      const reqR = sId(params.id, "Team id", false); if (reqR.error) return sErr(reqR.error);
      const requestedId = reqR.value;
      // INC-SWEEP agents F12 — unknown id is a refuse, not create-on-miss.
      if (requestedId) {
        const existing = graphs.find(g => g.id === requestedId);
        if (!existing) return { ok: false, error: "graph not found" };
        const graph = {
          id: existing.id,
          name, nodes, edges,
          createdAt: existing.createdAt,
          updatedAt: new Date().toISOString(),
        };
        graphs[graphs.indexOf(existing)] = graph;
        saveAgents();
        return { ok: true, result: { graph, created: false } };
      }
      const identicalGraph = graphs.find((g) => isObj(g) && Array.isArray(g.nodes)
        && graphDedupeKey(g.name, g.nodes, g.edges) === graphDedupeKey(name, nodes, edges));
      if (identicalGraph) return { ok: true, result: { graph: identicalGraph, created: false, deduped: true } };
      const graph = {
        id: aId("graph"),
        name, nodes, edges,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      graphs.unshift(graph);
      if (graphs.length > 50) graphs.length = 50;
      saveAgents();
      return { ok: true, result: { graph, created: true } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  registerLensAction("agents", "listGraphs", (ctx, _a, _params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const graphs = arr(s.graphs, aActor(ctx));
      return { ok: true, result: { graphs, total: graphs.length } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  registerLensAction("agents", "deleteGraph", (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const graphs = arr(s.graphs, aActor(ctx));
      const idR = sId(params.id, "Team id"); if (idR.error) return sErr(idR.error);
      const idx = graphs.findIndex(g => g.id === idR.value);
      if (idx < 0) return { ok: false, error: "graph not found" };
      graphs.splice(idx, 1);
      saveAgents();
      return { ok: true, result: { deleted: true } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // Run a whole orchestration graph: orchestrator node delegates a sub-run
  // to every downstream worker, then aggregates.
  registerLensAction("agents", "runGraph", async (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = aActor(ctx);
      const graphId = aClean(params.graphId, 80);
      const graph = arr(s.graphs, userId).find(g => g.id === graphId);
      if (!graph) return { ok: false, error: "graph not found" };
      const goal = aClean(params.goal, 500) || "Coordinated objective";
      // Worker nodes = nodes that are an edge target.
      const targets = new Set(graph.edges.map(e => e.to));
      const workers = graph.nodes.filter(n => targets.has(n.id) || n.role === "worker");
      const dispatched = [];
      for (const w of (workers.length ? workers : graph.nodes)) {
        const tools = ["dtu_read", "summarize"];
        const sub = [];
        let toks = 0;
        const agent = { name: w.label, goal };
        for (let st = 0; st < tools.length; st++) {
          const exec = await runTool(ctx, userId, tools[st], `${goal} (${w.label})`, agent, stepMaterial(sub));
          toks += exec.tokens;
          sub.push({ index: st + 1, tool: tools[st], status: exec.status, ...(exec.ok ? { output: exec.output } : { error: exec.error }), latencyMs: exec.latencyMs, tokens: exec.tokens });
        }
        dispatched.push({ node: w.id, agentLabel: w.label, role: w.role, steps: sub, tokens: toks, status: runStatus(sub) });
      }
      const totalTokens = dispatched.reduce((x, d) => x + d.tokens, 0);
      const orchestration = {
        id: aId("orch"),
        graphId: graph.id,
        graphName: graph.name,
        goal,
        dispatched,
        totalTokens,
        tokensEstimated: true,
        workerCount: dispatched.length,
        ranAt: new Date().toISOString(),
      };
      // INC-SWEEP agents F5 — a completed graph run is a run: append to s.runs
      // so listRuns / runtimeOverview count the same tokens the response reports.
      const run = {
        id: orchestration.id,
        agentId: graph.id,
        agentName: graph.name,
        goal,
        status: dispatched.every((d) => d.status === "completed") ? "completed"
          : dispatched.some((d) => d.status === "completed" || d.status === "partial") ? "partial" : "failed",
        stoppedReason: null,
        trigger: "graph",
        tokensEstimated: true,
        steps: dispatched.flatMap((d) => d.steps || []),
        stepCount: dispatched.reduce((n, d) => n + (d.steps?.length || 0), 0),
        totalLatencyMs: 0,
        totalTokens,
        startedAt: orchestration.ranAt,
        finishedAt: orchestration.ranAt,
      };
      const runs = arr(s.runs, userId);
      runs.unshift(run);
      if (runs.length > 200) runs.length = 200;
      saveAgents();
      return { ok: true, result: { orchestration, run } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ── Feature 4: scheduled / triggered runs ────────────────────────────
  /** Whether the server fires triggers on their own, and the limits it keeps. */
  const runnerStatus = () => ({
    on: triggersEnabled(),
    minIntervalMinutes: MIN_AUTO_INTERVAL_MS / 60_000,
    maxRunsPerDay: MAX_AUTO_RUNS_PER_USER_PER_DAY,
  });
  const SCHEDULE_KINDS = ["interval", "cron", "webhook", "event"];
  registerLensAction("agents", "createSchedule", (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = aActor(ctx);
      const agR = sId(params.agentId, "agentId"); if (agR.error) return sErr(agR.error);
      const agentId = agR.value;
      if (params.kind != null && !SCHEDULE_KINDS.includes(params.kind)) return sErr(`Schedule kind must be one of: ${SCHEDULE_KINDS.join(", ")}`);
      const kind = params.kind || "interval";
      const specR = sStr(params.spec, 200, "spec", true); if (specR.error) return sErr(specR.error);
      const spec = specR.value;
      if (kind === "interval" && (!/^\d+$/.test(spec) || Number(spec) < 1)) {
        return { ok: false, error: "invalid_input", message: "Interval must be a whole number of milliseconds that is 1 or greater." };
      }
      if (params.enabled != null && typeof params.enabled !== "boolean") return sErr("Enabled must be true or false");
      const anR = sStr(params.agentName, 120, "Agent name"); if (anR.error) return sErr(anR.error);
      const goalR = sStr(params.goal, 500, "Schedule goal"); if (goalR.error) return sErr(goalR.error);
      const schedule = {
        id: aId("sched"),
        agentId,
        agentName: anR.value || agentId,
        kind,
        spec,
        goal: goalR.value || "Scheduled objective",
        enabled: params.enabled !== false,
        createdAt: new Date().toISOString(),
        lastFiredAt: null,
        fireCount: 0,
        // Off until the owner switches "Run on its own" on (setScheduleAuto).
        auto: false,
      };
      const schedules = arr(s.schedules, userId);
      const identicalSchedule = schedules.find((x) => isObj(x) && x.agentId === schedule.agentId
        && x.kind === schedule.kind && x.spec === schedule.spec && (x.goal || null) === schedule.goal
        && (x.agentName || null) === schedule.agentName && (x.enabled === true) === schedule.enabled);
      if (identicalSchedule) return { ok: true, result: { schedule: identicalSchedule, deduped: true } };
      schedules.unshift(schedule);
      if (schedules.length > 100) schedules.length = 100;
      saveAgents();
      return { ok: true, result: { schedule } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  registerLensAction("agents", "listSchedules", (ctx, _a, _params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const schedules = arr(s.schedules, aActor(ctx));
      return { ok: true, result: { schedules, total: schedules.length, runner: runnerStatus() } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  registerLensAction("agents", "toggleSchedule", (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const schedules = arr(s.schedules, aActor(ctx));
      const idR = sId(params.id, "Schedule id"); if (idR.error) return sErr(idR.error);
      const sch = schedules.find(x => x.id === idR.value);
      if (!sch) return { ok: false, error: "schedule not found" };
      sch.enabled = sch.enabled !== true;
      saveAgents();
      return { ok: true, result: { schedule: sch } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // "Run on its own": the background runner (lib/agent-trigger-runner.js)
  // fires an interval trigger only while this is on, and only when the
  // server has the runner switched on too.
  registerLensAction("agents", "setScheduleAuto", (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const schedules = arr(s.schedules, aActor(ctx));
      const sch = schedules.find(x => x.id === aClean(params.id, 80));
      if (!sch) return { ok: false, error: "schedule not found" };
      if (sch.kind !== "interval") return { ok: false, error: "only_interval", message: "Only an interval trigger can run on its own." };
      const on = params.auto === true;
      if (on && !sch.auto) sch.autoSince = new Date().toISOString(); // first run one interval from now
      sch.auto = on;
      saveAgents();
      return { ok: true, result: { schedule: sch, runner: runnerStatus() } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  registerLensAction("agents", "deleteSchedule", (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const schedules = arr(s.schedules, aActor(ctx));
      const idR = sId(params.id, "Schedule id"); if (idR.error) return sErr(idR.error);
      const idx = schedules.findIndex(x => x.id === idR.value);
      if (idx < 0) return { ok: false, error: "schedule not found" };
      schedules.splice(idx, 1);
      saveAgents();
      return { ok: true, result: { deleted: true } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // Edit a schedule in place — same fields and validation as
  // createSchedule; enabled / fire history are not editable here
  // (toggleSchedule owns enabled).
  registerLensAction("agents", "updateSchedule", (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const schedules = arr(s.schedules, aActor(ctx));
      const sch = schedules.find(x => x.id === aClean(params.id, 80));
      if (!sch) return { ok: false, error: "schedule not found" };
      const kind = params.kind != null
        ? (SCHEDULE_KINDS.includes(params.kind) ? params.kind : sch.kind)
        : sch.kind;
      const spec = params.spec != null ? aClean(params.spec, 200) : sch.spec;
      if (!spec) return { ok: false, error: "spec required (interval ms / cron / webhook path / event name)" };
      if (kind === "interval" && !(Number.isInteger(Number(spec)) && Number(spec) >= 1)) {
        return { ok: false, error: "invalid_input", message: "Interval must be a whole number of milliseconds that is 1 or greater." };
      }
      sch.kind = kind;
      sch.spec = spec;
      if (kind !== "interval") sch.auto = false;
      if (params.agentName != null) sch.agentName = aClean(params.agentName, 120) || sch.agentName;
      if (params.goal != null) sch.goal = aClean(params.goal, 500) || sch.goal;
      saveAgents();
      return { ok: true, result: { schedule: sch } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // Manually fire a schedule (also models the webhook/event arriving):
  // executes a real run and records the firing.
  registerLensAction("agents", "fireSchedule", async (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = aActor(ctx);
      const schedules = arr(s.schedules, userId);
      const sch = schedules.find(x => x.id === aClean(params.id, 80));
      if (!sch) return { ok: false, error: "schedule not found" };
      if (!sch.enabled) return { ok: false, error: "schedule is disabled" };

      // Execute a 3-step run for the scheduled agent.
      const tools = ["dtu_read", "classify", "summarize"];
      const steps = [];
      let toks = 0;
      const agent = { name: sch.agentName, goal: sch.goal, guidance: recentGuidance(s, userId, sch.agentId) };
      for (let i = 0; i < tools.length; i++) {
        const exec = await runTool(ctx, userId, tools[i], sch.goal, agent, stepMaterial(steps));
        toks += exec.tokens;
        steps.push({ index: i + 1, tool: tools[i], toolKind: exec.kind, ...(exec.ok ? { output: exec.output } : { error: exec.error }), latencyMs: exec.latencyMs, tokens: exec.tokens, tokensEstimated: true, status: exec.status, ts: new Date().toISOString() });
      }
      const run = {
        id: aId("run"),
        agentId: sch.agentId,
        agentName: sch.agentName,
        goal: sch.goal,
        status: runStatus(steps),
        stoppedReason: null,
        trigger: params.auto === true ? "schedule:auto" : `schedule:${sch.kind}`,
        tokensEstimated: true,
        steps, stepCount: steps.length,
        totalLatencyMs: steps.reduce((x, st) => x + st.latencyMs, 0),
        totalTokens: toks,
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
      };
      const runs = arr(s.runs, userId);
      runs.unshift(run);
      if (runs.length > 200) runs.length = 200;
      // INC-SWEEP agents F7 — schedule spend must move the same budget counter
      // executeRun updates, so getBudget.tokensUsed reconciles with overview.
      const budgetMap = submap(s.budgets, userId);
      const budget = budgetMap.get(sch.agentId) || null;
      if (budget) {
        budget.tokensUsed = (budget.tokensUsed || 0) + toks;
        budgetMap.set(sch.agentId, budget);
      }
      sch.lastFiredAt = new Date().toISOString();
      sch.fireCount = (sch.fireCount || 0) + 1;
      saveAgents();
      return { ok: true, result: { run, schedule: sch, budgetRemaining: budget ? Math.max(0, budget.tokenLimit - budget.tokensUsed) : null } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ── Feature 5: conversation thread per agent ─────────────────────────
  registerLensAction("agents", "postMessage", async (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = aActor(ctx);
      const agR = sId(params.agentId, "agentId"); if (agR.error) return sErr(agR.error);
      const agentId = agR.value;
      const textR = sStr(params.text, 2000, "message text", true); if (textR.error) return sErr(textR.error);
      const text = textR.value;
      const anR = sStr(params.agentName, 120, "Agent name"); if (anR.error) return sErr(anR.error);
      const goalR = sStr(params.goal, 300, "Goal"); if (goalR.error) return sErr(goalR.error);
      if (params.tools != null && (!Array.isArray(params.tools) || params.tools.some((x) => typeof x !== "string" || x.length > 60))) return sErr("Tools must be a list of tool names");
      const threadMap = submap(s.threads, userId);
      let thread = threadMap.get(agentId);
      if (!thread) {
        thread = { agentId, agentName: anR.value || agentId, messages: [], createdAt: new Date().toISOString() };
        threadMap.set(agentId, thread);
      }
      const userMsg = { id: aId("msg"), role: "user", text, ts: new Date().toISOString() };
      thread.messages.push(userMsg);
      // Operator messages are fed into this agent's next runs (recentGuidance).
      // The reply comes from the local LLM; with no LLM there is no reply.
      const tools = Array.isArray(params.tools) ? params.tools.map((t) => aClean(t, 60)).slice(0, 8) : [];
      let reply = null;
      if (ctx?.llm?.chat) {
        try {
          const res = await ctx.llm.chat({
            system: TASK_PROMPTS.agentLensChatReply({ agentName: thread.agentName, goal: goalR.value, tools }),
            messages: thread.messages.slice(-10).map((m) => ({ role: m.role === "agent" ? "assistant" : "user", content: m.text })),
            temperature: 0.4,
            maxTokens: 200,
            slot: "utility",
          });
          const t = llmText(res);
          if (t) reply = { id: aId("msg"), role: "agent", text: t.slice(0, 2000), ts: new Date().toISOString() };
        } catch { reply = null; }
      }
      if (reply) thread.messages.push(reply);
      if (thread.messages.length > 400) thread.messages = thread.messages.slice(-400);
      saveAgents();
      return {
        ok: true,
        result: {
          thread,
          replied: !!reply,
          ...(reply ? {} : { note: "Saved. The agent model is unavailable, so there is no reply; the message still guides this agent's next runs." }),
        },
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  registerLensAction("agents", "getThread", (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = aActor(ctx);
      const agentId = aClean(params.agentId, 80);
      if (!agentId) return { ok: false, error: "agentId required" };
      // INC-SWEEP agents F15 — never fabricate an empty thread (or echo the raw
      // id as agentName) for a missing / other-account agentId.
      const thread = submap(s.threads, userId).get(agentId);
      if (!thread) return { ok: false, error: "thread not found" };
      return { ok: true, result: { thread } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  registerLensAction("agents", "clearThread", (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const threadMap = submap(s.threads, aActor(ctx));
      const agentId = aClean(params.agentId, 80);
      if (threadMap.has(agentId)) threadMap.delete(agentId);
      saveAgents();
      return { ok: true, result: { cleared: true } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ── Feature 6: cost / token budget per agent with enforcement ────────
  registerLensAction("agents", "setBudget", (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = aActor(ctx);
      const agentId = aClean(params.agentId, 80);
      if (!agentId) return { ok: false, error: "agentId required" };
      const tokenLimit = Number(params.tokenLimit);
      const costPer1k = Number(params.costPer1k);
      if (!Number.isFinite(tokenLimit) || tokenLimit <= 0) {
        return { ok: false, error: "tokenLimit must be positive", message: "Token limit must be a number greater than 0." };
      }
      if (params.costPer1k != null && params.costPer1k !== "" && !(costPer1k >= 0)) {
        return { ok: false, error: "invalid_input", message: "Cost per 1k tokens must be a number that is 0 or greater." };
      }
      const budgetMap = submap(s.budgets, userId);
      const prev = budgetMap.get(agentId);
      // Same identity rule as loom-agent-save: mutate the live
      // entry in place so an in-flight reservation refund still
      // lands on the current entry.
      const budget = isObj(prev) ? prev : {};
      Object.assign(budget, {
        agentId,
        tokenLimit,
        // $ per 1k tokens — used for the cost projection.
        costPer1k: params.costPer1k == null || params.costPer1k === "" ? 3 : costPer1k,
        enforce: params.enforce !== false,
        tokensUsed: prev ? (prev.tokensUsed || 0) : 0,
        updatedAt: new Date().toISOString(),
      });
      budgetMap.set(agentId, budget);
      saveAgents();
      return { ok: true, result: { budget } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  registerLensAction("agents", "getBudget", (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = aActor(ctx);
      const agentId = aClean(params.agentId, 80);
      if (!agentId) return { ok: false, error: "agentId required" };
      const budget = submap(s.budgets, userId).get(agentId) || null;
      if (!budget) return { ok: true, result: { budget: null } };
      const remaining = Math.max(0, budget.tokenLimit - (budget.tokensUsed || 0));
      const pctUsed = budget.tokenLimit > 0 ? Math.round((budget.tokensUsed || 0) / budget.tokenLimit * 100) : 0;
      return {
        ok: true,
        result: {
          budget,
          remaining,
          pctUsed,
          estCostUsed: Math.round((budget.tokensUsed || 0) / 1000 * budget.costPer1k * 100) / 100,
          estCostLimit: Math.round(budget.tokenLimit / 1000 * budget.costPer1k * 100) / 100,
          exceeded: budget.enforce && remaining === 0,
        },
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  registerLensAction("agents", "resetBudget", (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const budgetMap = submap(s.budgets, aActor(ctx));
      const agentId = aClean(params.agentId, 80);
      const budget = budgetMap.get(agentId);
      if (!budget) return { ok: false, error: "no budget set for agent" };
      budget.tokensUsed = 0;
      budget.updatedAt = new Date().toISOString();
      saveAgents();
      return { ok: true, result: { budget } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  registerLensAction("agents", "clearBudget", (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const budgetMap = submap(s.budgets, aActor(ctx));
      const agentId = aClean(params.agentId, 80);
      if (!agentId || !budgetMap.has(agentId)) return { ok: false, error: "no budget set for agent" };
      budgetMap.delete(agentId);
      saveAgents();
      return { ok: true, result: { agentId, cleared: true } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ── Feature 7: agent templates / marketplace import ──────────────────
  const AGENT_TEMPLATES = [
    {
      id: "tpl_research_sentinel",
      name: "Research Sentinel",
      type: "research",
      description: "Monitors a topic, gathers sources and synthesizes findings into DTUs.",
      goals: ["Track new sources on the assigned topic", "Summarize the most relevant findings", "Create DTUs from confirmed discoveries"],
      tools: ["web_search", "summarize", "classify", "dtu_create"],
      model: "claude-sonnet-4-5-20250929",
      temperature: 0.3,
      maxTokens: 4096,
      author: "Concord",
      installs: 0,
    },
    {
      id: "tpl_quality_critic",
      name: "Quality Critic",
      type: "critic",
      description: "Reviews artifacts for quality, completeness and consistency.",
      goals: ["Identify weak claims and gaps", "Score artifact quality", "Suggest concrete improvements"],
      tools: ["dtu_read", "classify", "summarize"],
      model: "claude-sonnet-4-5-20250929",
      temperature: 0.2,
      maxTokens: 4096,
      author: "Concord",
      installs: 0,
    },
    {
      id: "tpl_ops_monitor",
      name: "Ops Monitor",
      type: "monitor",
      description: "Watches system metrics and raises alerts when thresholds break.",
      goals: ["Poll key metrics on a schedule", "Detect anomalies", "Send alerts to the ops channel"],
      tools: ["metric_read", "graph_check", "alert_send"],
      model: "claude-haiku-4-5-20251001",
      temperature: 0.1,
      maxTokens: 2048,
      author: "Concord",
      installs: 0,
    },
    {
      id: "tpl_content_synth",
      name: "Content Synthesizer",
      type: "synthesizer",
      description: "Generates and refines written content from briefs.",
      goals: ["Draft content from a brief", "Refine tone and structure", "Persist final pieces as DTUs"],
      tools: ["text_generate", "summarize", "dtu_create", "dtu_update"],
      model: "claude-sonnet-4-5-20250929",
      temperature: 0.7,
      maxTokens: 8192,
      author: "Concord",
      installs: 0,
    },
    {
      id: "tpl_swarm_orchestrator",
      name: "Swarm Orchestrator",
      type: "orchestrator",
      description: "Decomposes a goal and delegates sub-tasks to worker agents.",
      goals: ["Break the goal into sub-tasks", "Delegate to the best-matched worker", "Aggregate and verify results"],
      tools: ["classify", "db_query", "summarize"],
      model: "claude-opus-4-6",
      temperature: 0.3,
      maxTokens: 8192,
      author: "Concord",
      installs: 0,
    },
  ];

  // INC-SWEEP agents F13 — install counts are per-account, not process-global.
  function templateInstallsFor(userId) {
    const s = getAgentState();
    if (!s) return new Map();
    if (!(s.templateInstalls instanceof Map)) s.templateInstalls = new Map();
    return submap(s.templateInstalls, userId);
  }

  registerLensAction("agents", "listTemplates", (ctx, _a, _params = {}) => {
    const installs = templateInstallsFor(aActor(ctx));
    const templates = AGENT_TEMPLATES.map((t) => ({
      ...t,
      installs: installs.get(t.id) || 0,
    }));
    return { ok: true, result: { templates, total: templates.length } };
  });

  // Import a template — returns a fully-formed agent definition object the
  // frontend persists via the generic artifact store, and bumps install count.
  registerLensAction("agents", "importTemplate", (ctx, _a, params = {}) => {
    try {
      const tidR = sId(params.templateId ?? params.id, "Template"); if (tidR.error) return sErr(tidR.error);
      const nameR = sStr(params.name, 120, "Agent name"); if (nameR.error) return sErr(nameR.error);
      const tpl = AGENT_TEMPLATES.find(t => t.id === tidR.value);
      if (!tpl) return { ok: false, error: "template not found" };
      const userId = aActor(ctx);
      const installs = templateInstallsFor(userId);
      const prevInstalls = installs.get(tpl.id);
      const next = (Number.isInteger(prevInstalls) && prevInstalls > 0 ? prevInstalls : 0) + 1;
      installs.set(tpl.id, next);
      saveAgents();
      const template = { ...tpl, installs: next };
      const agentDefinition = {
        name: nameR.value || tpl.name,
        type: tpl.type,
        description: tpl.description,
        goals: [...tpl.goals],
        tools: [...tpl.tools],
        model: tpl.model,
        temperature: tpl.temperature,
        maxTokens: tpl.maxTokens,
        enabled: false,
        status: "dormant",
        tickCount: 0,
        successRate: 0,
        avgLatency: 0,
        createdAt: new Date().toISOString(),
        memory: [],
        logs: [],
        importedFrom: tpl.id,
      };
      return { ok: true, result: { agentDefinition, template } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // Undo an import (FIX-agents-013) — drops the caller's install count
  // back down so the import is reversible. The created agent artifact
  // itself is removed by the frontend through the generic store, the
  // same delete the Fleet view uses.
  registerLensAction("agents", "uninstallTemplate", (ctx, _a, params = {}) => {
    try {
      const templateId = aClean(params.templateId || params.id, 80);
      const tpl = AGENT_TEMPLATES.find(t => t.id === templateId);
      if (!tpl) return { ok: false, error: "template not found" };
      const userId = aActor(ctx);
      const installs = templateInstallsFor(userId);
      const next = Math.max(0, (installs.get(tpl.id) || 0) - 1);
      if (next === 0) installs.delete(tpl.id);
      else installs.set(tpl.id, next);
      saveAgents();
      return { ok: true, result: { template: { ...tpl, installs: next } } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ── Feature 8: task definitions (skill-based routing input) ──────────
  // Structurally cloned from the createSchedule/listSchedules/toggleSchedule/
  // deleteSchedule per-user CRUD family above. Lets a user author a reusable
  // task definition (name + required skills + priority + description) that
  // routeTask can resolve by id and use as its real skill filter (see the
  // `taskDefinitionId` handling in routeTask above) instead of always
  // receiving an empty `requiredSkills` array.
  const MAX_TASK_DEFINITIONS = 200;
  registerLensAction("agents", "createTaskDefinition", (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = aActor(ctx);
      const name = aClean(params.name, 120);
      if (!name) return { ok: false, error: "name required" };
      // An empty requiredSkills array is a valid task definition (no skill
      // requirement) — only non-array input is coerced to [].
      const requiredSkills = Array.isArray(params.requiredSkills)
        ? params.requiredSkills.map(sk => aClean(sk, 60)).filter(Boolean)
        : [];
      // FIX-agents-005: priority was any cleaned string, so a junk
      // value ('not-a-number') stored and rendered as a priority.
      // The vocabulary is the one the surface offers: low / normal /
      // high / urgent; absent still defaults to "normal".
      const priorityRaw = aClean(params.priority, 20);
      if (priorityRaw && !["low", "normal", "high", "urgent"].includes(priorityRaw.toLowerCase())) {
        return { ok: false, error: "priority must be one of: low, normal, high, urgent" };
      }
      const taskDefinition = {
        id: aId("taskdef"),
        name,
        requiredSkills,
        priority: priorityRaw ? priorityRaw.toLowerCase() : "normal",
        description: aClean(params.description, 500),
        createdAt: new Date().toISOString(),
      };
      const taskDefinitions = arr(s.taskDefinitions, userId);
      taskDefinitions.unshift(taskDefinition);
      if (taskDefinitions.length > MAX_TASK_DEFINITIONS) taskDefinitions.length = MAX_TASK_DEFINITIONS;
      saveAgents();
      return { ok: true, result: { taskDefinition } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  registerLensAction("agents", "listTaskDefinitions", (ctx, _a, _params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const taskDefinitions = arr(s.taskDefinitions, aActor(ctx));
      return { ok: true, result: { taskDefinitions, total: taskDefinitions.length } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  registerLensAction("agents", "deleteTaskDefinition", (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const taskDefinitions = arr(s.taskDefinitions, aActor(ctx));
      const idx = taskDefinitions.findIndex(t => t.id === aClean(params.id, 80));
      if (idx < 0) return { ok: false, error: "task definition not found" };
      taskDefinitions.splice(idx, 1);
      saveAgents();
      return { ok: true, result: { deleted: true } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // Aggregate runtime overview — powers the dashboard's runtime panel.
  registerLensAction("agents", "runtimeOverview", (ctx, _a, _params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = aActor(ctx);
      const runs = arr(s.runs, userId);
      const schedules = arr(s.schedules, userId);
      const graphs = arr(s.graphs, userId);
      const budgetMap = submap(s.budgets, userId);
      const threadMap = submap(s.threads, userId);
      const totalTokens = runs.reduce((x, r) => x + (r.totalTokens || 0), 0);
      const completed = runs.filter(r => r.status === "completed").length;
      const halted = runs.filter(r => r.status === "halted").length;
      return {
        ok: true,
        result: {
          totalRuns: runs.length,
          completed,
          halted,
          totalTokensSpent: totalTokens,
          activeSchedules: schedules.filter(x => x.enabled).length,
          totalSchedules: schedules.length,
          graphCount: graphs.length,
          budgetedAgents: budgetMap.size,
          threadCount: threadMap.size,
          recentRuns: runs.slice(0, 5).map(r => ({ id: r.id, agentName: r.agentName, status: r.status, stepCount: r.stepCount, totalTokens: r.totalTokens, finishedAt: r.finishedAt })),
        },
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
  // ─── The Loom board (approved look 2026-12-22 17:30 ET) ──────────
  // Woven-cloth runs: one row per confirmed step. Warp threads are
  // the agent's allowed tools — an unthreaded tool cannot be used
  // and is refused before a run starts. Write/io steps stop the
  // shuttle for approval; rejecting drops the thread with the
  // reason pinned and later steps never run past a waiting step.
  // Bobbin budget is estimated tokens against a user cap — no
  // currency is invented (self-hosted/BYOK framing).
  function loomAgents(s, userId) {
    if (!(s.loomAgents instanceof Map)) s.loomAgents = new Map();
    return arr(s.loomAgents, userId);
  }
  const validCount = (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
  function loomBudget(s, userId, agent, issues) {
    const b = submap(s.budgets, userId).get(agent.id) || null;
    // Explicit null cap (cleared on edit) wins over any stale
    // budget-map entry — a cleared cap never resurrects.
    const capRaw = ("budgetTokens" in agent ? agent.budgetTokens : b?.tokenLimit) ?? null;
    const cap = validCount(capRaw) != null && capRaw > 0 ? capRaw : null;
    if (capRaw != null && cap == null) issues?.push(`Bobbin cap for “${agent.name}” is not a usable number — shown as no cap, stored record unchanged.`);
    const usedRaw = b?.tokensUsed ?? 0;
    const used = validCount(usedRaw) ?? 0;
    if (validCount(usedRaw) == null) issues?.push(`Bobbin spend for “${agent.name}” is not a usable number — shown as 0, stored record unchanged.`);
    return {
      capTokens: cap, usedTokens: used,
      remainingTokens: cap != null ? Math.max(0, cap - used) : null,
      pctUsed: cap ? Math.min(100, Math.round((used / cap) * 100)) : null,
      enforce: true, unit: "estimated tokens",
      wording: cap != null
        ? `${used} of ${cap} estimated tokens used. A step that would go past the limit stops before it runs. No money is charged here.`
        : "No token limit set. Set one and a step that would go past it stops before it runs. No money is charged here.",
    };
  }
  // Board reads never mutate stored records: legacy junk is
  // reconciled on a clone and named in legacyIssues. Tool counts
  // use a null-prototype map so reserved names (__proto__ /
  // constructor / toString) count as data, never pollute.
  function loomBoard(ctx, s, userId, agentId) {
    const issues = [];
    const rawAgents = loomAgents(s, userId);
    const agents = rawAgents.filter((a) => isObj(a) && typeof a.id === "string" && typeof a.name === "string");
    if (agents.length !== rawAgents.length) issues.push(`${rawAgents.length - agents.length} stored agent record(s) are not readable — excluded from the board, stored records unchanged.`);
    const rawRuns = arr(s.runs, userId);
    const runs = rawRuns.filter((r) => isObj(r) && typeof r.id === "string");
    if (runs.length !== rawRuns.length) issues.push(`${rawRuns.length - runs.length} stored run record(s) are not readable — excluded, stored records unchanged.`);
    const toolCounts = Object.create(null);
    for (const a of agents) {
      const tools = Array.isArray(a.tools) ? a.tools : [];
      if (!Array.isArray(a.tools) && a.tools != null) issues.push(`Warp threads for “${a.name}” are not a list — shown as none, stored record unchanged.`);
      for (const tool of tools) {
        if (typeof tool !== "string") { issues.push(`A tool on “${a.name}” is not a known tool name — excluded from counts, stored record unchanged.`); continue; }
        toolCounts[tool] = (toolCounts[tool] || 0) + 1;
      }
    }
    const schedules = arr(s.schedules, userId).filter(isObj).map((x) => ({
      ...x, enabled: x.enabled === true, stateWord: x.enabled === true ? "Active" : "Paused",
      fireCount: validCount(x.fireCount) ?? 0,
    }));
    const graphs = arr(s.graphs, userId).filter(isObj).map((g) => {
      const nodes = Array.isArray(g.nodes) ? g.nodes.filter(isObj) : [];
      if (!Array.isArray(g.nodes)) issues.push(`Team “${typeof g.name === "string" ? g.name : g.id}” members are not a list — shown empty, stored record unchanged.`);
      return { ...g, nodes, edges: Array.isArray(g.edges) ? g.edges.filter(isObj) : [] };
    });
    const installs = templateInstallsFor(userId);
    const summaries = agents.map((a) => ({
      id: a.id, name: a.name,
      character: typeof a.character === "string" ? a.character : null,
      goal: typeof a.goal === "string" ? a.goal : null,
      tools: (Array.isArray(a.tools) ? a.tools : []).filter((x) => typeof x === "string"),
      budgetTokens: validCount(a.budgetTokens) != null && a.budgetTokens > 0 ? a.budgetTokens : null,
      runCount: runs.filter((r) => r.agentId === a.id).length,
      waitingCount: runs.filter((r) => r.agentId === a.id && r.status === "waiting_approval").length,
      stateWord: runs.some((r) => r.agentId === a.id && r.status === "waiting_approval") ? "Waiting for approval"
        : runs.some((r) => r.agentId === a.id) ? "Woven before" : "Not run yet",
    }));
    const agent = (agentId && agents.find((a) => a.id === agentId)) || agents[0] || null;
    const tier1Connected = typeof ctx?.concordLocalTier1?.execute === "function" || tier1ConnectedForUser(userId);
    const tier2 = tier2StatusForUser(userId);
    const boardRuns = runs.slice(0, 30).map((r) => {
      const steps = (Array.isArray(r.steps) ? r.steps : []).filter(isObj);
      if (Array.isArray(r.steps) && steps.length !== r.steps.length) issues.push(`Run ${r.id} has unreadable step rows — excluded from the cloth, stored record unchanged.`);
      return {
        id: r.id, agentId: r.agentId, agentName: typeof r.agentName === "string" ? r.agentName : "Agent",
        goal: typeof r.goal === "string" ? r.goal : "",
        status: typeof r.status === "string" ? r.status : "unknown",
        stoppedReason: typeof r.stoppedReason === "string" ? r.stoppedReason : null,
        stepCount: steps.length,
        totalTokens: steps.reduce((x, st) => x + (validCount(st.tokens) ?? 0), 0),
        tokensEstimated: true, startedAt: r.startedAt, finishedAt: r.finishedAt,
        steps: steps.map((st, i) => ({
          index: Number.isInteger(st.index) ? st.index : i + 1,
          tool: typeof st.tool === "string" ? st.tool : "unknown tool",
          toolKind: st.toolKind, status: typeof st.status === "string" ? st.status : "unknown",
          tokens: validCount(st.tokens) ?? 0, latencyMs: validCount(st.latencyMs) ?? 0,
          ...(typeof st.error === "string" ? { error: st.error } : {}),
          ...(typeof st.reason === "string" ? { reason: st.reason } : {}),
          label: toolLabel(st.tool),
          ...(st.status === "waiting_approval" && isObj(st.preview) ? { preview: st.preview } : {}),
          ...(st.status === "waiting_approval" && !isObj(st.preview) ? { preview: writePreview(st.tool, st.input, stepMaterial(steps.slice(0, i))) } : {}),
          output: st.status === "ok" ? stepOutputView(st.output) : null,
          outputSummary: isObj(st.output) ? aClean(
            typeof st.output.text === "string" ? st.output.text
            : (Array.isArray(st.output.dtus) ? `${validCount(st.output.found) ?? st.output.dtus.length} of your cards matched` : "")
            || (Array.isArray(st.output.results) ? `${st.output.results.length} web results` : "")
            || (typeof st.output.dtuId === "string" ? `Saved the card “${String(st.output.title || "").slice(0, 120)}”` : "")
            || (st.output.mode ? `solver mode ${st.output.mode}` : "step output recorded"), 240) : null,
        })),
      };
    });
    const selected = agent ? {
        ...summaries.find((x) => x.id === agent.id),
        budget: loomBudget(s, userId, agent, issues),
        thread: (submap(s.threads, userId).get(agent.id)?.messages || []).filter(isObj).slice(-12),
      } : null;
    return {
      agents: summaries, totalAgents: summaries.length, toolCounts,
      totalRuns: runs.length,
      waitingRuns: runs.filter((r) => r.status === "waiting_approval").length,
      schedules, graphs, legacyIssues: [...new Set(issues)],
      templates: AGENT_TEMPLATES.map((tpl) => ({ ...tpl, installs: validCount(installs.get(tpl.id)) ?? 0 })),
      taskDefinitions: arr(s.taskDefinitions, userId).filter(isObj),
      tools: Object.entries(TOOL_CATALOG).map(([name, meta]) => ({
        name, label: toolLabel(name), kind: meta.kind, live: meta.live,
        ...(meta.requires ? { requires: meta.requires, scope: meta.scope,
          connected: meta.requires === "browser-folder-grant" ? tier1Connected || tier2.connected : tier2.execConnected } : {}),
      })),
      runs: boardRuns,
      selected,
      note: "Each agent uses only the tools you allow. Anything that saves or sends stops for your approval and shows exactly what it will do. Token counts are estimates against the limit you set, with no currency.",
    };
  }
  registerLensAction("agents", "loom-board", (ctx, _a, params = {}) => {
    const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const idR = sId(params?.agentId, "Agent", false); if (idR.error) return sErr(idR.error);
    return { ok: true, result: loomBoard(ctx, s, aActor(ctx), idR.value) };
  });
  function validateTools(v) {
    if (v == null) return { value: [] };
    if (!Array.isArray(v)) return { error: "Warp threads must be a list of tool names" };
    if (v.length > 20) return { error: "An agent can thread at most 20 tools" };
    const out = [];
    for (const tool of v) {
      if (typeof tool !== "string" || !Object.prototype.hasOwnProperty.call(TOOL_CATALOG, tool))
        {return { error: `“${typeof tool === "string" ? tool : "that tool"}” is not a tool on the loom — nothing was saved` };}
      if (!out.includes(tool)) out.push(tool);
    }
    return { value: out };
  }
  registerLensAction("agents", "loom-agent-save", (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = aActor(ctx);
      const nameR = sStr(params.name, 120, "Agent name", true); if (nameR.error) return sErr(nameR.error);
      const charR = sStr(params.character, 80, "Character label"); if (charR.error) return sErr(charR.error);
      const goalR = sStr(params.goal, 500, "Agent goal"); if (goalR.error) return sErr(goalR.error);
      const toolsR = validateTools(params.tools); if (toolsR.error) return sErr(toolsR.error);
      const budgetR = sInt(params.budgetTokens, "Bobbin cap", 1, 10_000_000); if (budgetR.error) return sErr(budgetR.error);
      const idR = sId(params.id, "Agent id", false); if (idR.error) return sErr(idR.error);
      const impR = sId(params.importedFrom, "Imported-from", false); if (impR.error) return sErr(impR.error);
      const agents = loomAgents(s, userId);
      let agent = idR.value ? agents.find((a) => isObj(a) && a.id === idR.value) : null;
      if (idR.value && !agent) return { ok: false, error: "agent not found" };
      const fields = { name: nameR.value, character: charR.value || null, goal: goalR.value || null,
        tools: toolsR.value, budgetTokens: budgetR.value };
      if (!agent) {
        const identical = agents.find((a) => isObj(a) && a.name === fields.name
          && (a.character || null) === fields.character && (a.goal || null) === fields.goal
          && JSON.stringify(Array.isArray(a.tools) ? a.tools : []) === JSON.stringify(fields.tools)
          && (a.budgetTokens ?? null) === fields.budgetTokens
          && (a.importedFrom || null) === (impR.value || null));
        if (identical) {return { ok: true, result: { agent: identical, deduped: true, board: loomBoard(ctx, s, userId, identical.id),
          note: `“${identical.name}” is already set up exactly like that, so nothing new was made.` } };}
        agent = { id: aId("loom"), createdAt: new Date().toISOString() };
        agents.unshift(agent);
      }
      Object.assign(agent, { ...fields,
        importedFrom: impR.value || agent.importedFrom || null,
        updatedAt: new Date().toISOString(),
      });
      if (fields.budgetTokens == null) {
        submap(s.budgets, userId).delete(agent.id); // cleared cap: no stale entry to resurrect
      } else {
        const budgetMap = submap(s.budgets, userId);
        const prev = budgetMap.get(agent.id);
        // Preserve budget-entry identity on re-save: an in-flight
        // step reserved into this exact entry and refunds it on
        // failure. Replacing the object (even preserving
        // tokensUsed) orphans that refund and charges a failed
        // step. Mutate the cap in place instead.
        const entry = isObj(prev) ? prev : {};
        Object.assign(entry, {
          agentId: agent.id, tokenLimit: fields.budgetTokens, costPer1k: 0,
          enforce: true, tokensUsed: validCount(prev?.tokensUsed) ?? 0,
          updatedAt: new Date().toISOString(),
        });
        budgetMap.set(agent.id, entry);
      }
      saveAgents();
      return { ok: true, result: { agent, board: loomBoard(ctx, s, userId, agent.id),
        note: `“${agent.name}” saved with ${fields.tools.length} allowed tool${fields.tools.length === 1 ? "" : "s"}: ${fields.tools.map(toolLabel).join(", ") || "none, so it can only answer in writing"}.` } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });
  registerLensAction("agents", "loom-agent-delete", (ctx, _a, params = {}) => {
    const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aActor(ctx);
    const idR = sId(params.id, "Agent id"); if (idR.error) return sErr(idR.error);
    const agents = loomAgents(s, userId);
    const idx = agents.findIndex((a) => isObj(a) && a.id === idR.value);
    if (idx < 0) return { ok: false, error: "agent not found" };
    const [removed] = agents.splice(idx, 1);
    // Cleanup every bucket that pointed at this agent; recorded
    // runs stay as history (named in the note).
    submap(s.budgets, userId).delete(removed.id);
    submap(s.threads, userId).delete(removed.id);
    const schedules = arr(s.schedules, userId);
    const schedBefore = schedules.length;
    s.schedules.set(userId, schedules.filter((x) => !isObj(x) || x.agentId !== removed.id));
    const graphs = arr(s.graphs, userId);
    let nodesRemoved = 0;
    const keptGraphs = [];
    for (const g of graphs) {
      if (!isObj(g) || !Array.isArray(g.nodes)) { keptGraphs.push(g); continue; }
      const nodes = g.nodes.filter((n) => !(isObj(n) && n.agentId === removed.id));
      nodesRemoved += g.nodes.length - nodes.length;
      if (nodes.length === 0) continue;
      const nodeIds = new Set(nodes.map((n) => n.id));
      keptGraphs.push({ ...g, nodes, edges: (Array.isArray(g.edges) ? g.edges : []).filter((e) => isObj(e) && nodeIds.has(e.from) && nodeIds.has(e.to)) });
    }
    s.graphs.set(userId, keptGraphs);
    if (s.loomReceipts instanceof Map) {
      for (const key of [...s.loomReceipts.keys()])
        {if (key.startsWith(`calendar:${userId}:${removed.id}:`)) s.loomReceipts.delete(key);}
    }
    saveAgents();
    return { ok: true, result: { deleted: removed.id, board: loomBoard(ctx, s, userId),
      note: `Removed “${removed.name}” with its token limit, notes, ${schedBefore - s.schedules.get(userId).length} schedule(s) and ${nodesRemoved} team seat(s). Its recorded runs stay in Runs.` } };
  });
  // Advance a loom run until it completes, halts, or stops at a
  // write/io step waiting for approval. Steps run strictly in order.
  async function loomAdvance(ctx, s, userId, run, agent) {
    const budgetMap = submap(s.budgets, userId);
    while (true) {
      const step = run.steps.find((st) => st.status === "pending");
      if (!step) {
        run.status = runStatus(run.steps.map((st) => ({ status: st.status === "dropped" ? "error" : st.status })));
        run.finishedAt = new Date().toISOString();
        break;
      }
      // Warp rechecked against the LIVE agent before every step,
      // approval included: unthreaded, deleted, or legacy
      // never-threaded tools drop here and never execute. No
      // fallback agent is ever synthesised from run steps.
      const liveAgent = loomAgents(s, userId).find((a) => isObj(a) && a.id === run.agentId) || null;
      const liveTools = liveAgent
        ? (Array.isArray(liveAgent.tools) ? liveAgent.tools : []).filter((x) => typeof x === "string" && Object.prototype.hasOwnProperty.call(TOOL_CATALOG, x))
        : [];
      if (!liveAgent || !liveTools.includes(step.tool)) {
        step.status = "dropped";
        step.reason = !liveAgent
          ? `${toolLabel(step.tool)} did not run because its agent was deleted while this run waited`
          : `${toolLabel(step.tool)} is not allowed for “${liveAgent.name}”, so it did not run. Approving a step does not allow a tool`;
        run.status = "halted";
        run.stoppedReason = `step ${step.index} (${step.tool}) dropped: ${step.reason}`;
        run.finishedAt = new Date().toISOString();
        break;
      }
      agent = liveAgent;
      const budget = budgetMap.get(agent.id) || null;
      const capRaw = ("budgetTokens" in agent ? agent.budgetTokens : budget?.tokenLimit) ?? null;
      const cap = validCount(capRaw) != null && capRaw > 0 ? capRaw : null;
      const context = stepMaterial(run.steps);
      // Bobbin reservation: estimated input/context tokens are
      // known before the step runs; a step that would take the
      // bobbin past cap halts BEFORE running/spending.
      const reservedTokens = estTokens(step.input, context);
      const usedTokens = validCount(budget?.tokensUsed) ?? 0;
      if (cap != null && usedTokens + reservedTokens > cap) {
        run.status = "halted";
        run.stoppedReason = `Token budget reached: this step would pass the limit of ${cap} (${usedTokens} used + about ${reservedTokens} more), so it stopped before running`;
        run.finishedAt = new Date().toISOString();
        break;
      }
      const meta = toolMeta(step.tool);
      if ((meta.kind === "write" || meta.kind === "io") && !step.approved) {
        step.status = "waiting_approval";
        step.preview = writePreview(step.tool, step.input, context);
        run.status = "waiting_approval";
        break;
      }
      // Reserve synchronously BEFORE the await: check-and-charge
      // is one atomic step on this thread, so a concurrent run
      // on the same agent sees the held reservation and halts
      // instead of both passing the cap check and overspending.
      // The reservation (not the fuller output estimate) is the
      // spend basis, so bobbin spend can never pass cap; it is
      // refunded if the step fails. Waiting steps hold nothing —
      // approval rechecks the live bobbin then.
      let reservedEntry = null;
      if (budget) {
        budget.tokensUsed = usedTokens + reservedTokens;
        budgetMap.set(agent.id, budget);
        reservedEntry = budget;
      } else if (cap != null) {
        reservedEntry = { agentId: agent.id, tokenLimit: cap, costPer1k: 0, enforce: true, tokensUsed: reservedTokens, updatedAt: new Date().toISOString() };
        budgetMap.set(agent.id, reservedEntry);
      }
      const refundReservation = () => {
        // Refund the exact entry reserved into — re-saves mutate
        // that entry in place (identity preserved), so it is
        // still the current entry. A cap cleared or agent
        // deleted mid-step removes it: refund no-ops, nothing
        // resurrects, no fresh entry is decremented.
        if (reservedEntry && budgetMap.get(agent.id) === reservedEntry) {
          reservedEntry.tokensUsed = Math.max(0, (validCount(reservedEntry.tokensUsed) ?? 0) - reservedTokens);
        }
      };
      let exec;
      try {
        exec = await runTool(ctx, userId, step.tool, step.input, { name: agent.name, goal: run.goal, guidance: recentGuidance(s, userId, agent.id) }, context);
      } catch (e) { refundReservation(); throw e; }
      Object.assign(step, {
        toolKind: exec.kind, status: exec.status, tokens: exec.tokens,
        latencyMs: exec.latencyMs, tokensEstimated: true, ts: new Date().toISOString(),
        ...(exec.ok ? { output: exec.output } : { error: exec.error }),
      });
      run.totalTokens = run.steps.reduce((x, st) => x + (st.tokens || 0), 0);
      if (exec.ok) step.budgetTokens = reservedTokens;
      else refundReservation();
      if (!exec.ok) {
        // Dropped thread: pin the reason, stop the row here.
        step.reason = exec.error;
        run.status = run.steps.some((st) => st.status === "ok") ? "partial" : "failed";
        run.stoppedReason = `step ${step.index} (${step.tool}) dropped: ${exec.error}`;
        run.finishedAt = new Date().toISOString();
        break;
      }
    }
    run.stepCount = run.steps.length;
    run.totalTokens = run.steps.reduce((x, st) => x + (validCount(st.tokens) ?? 0), 0);
    run.totalLatencyMs = run.steps.reduce((x, st) => x + (validCount(st.latencyMs) ?? 0), 0);
    saveAgents();
    return run;
  }
  /**
   * Plan a run from its goal. The local LLM picks steps from this agent's
   * allowed, working tools only and writes each step's input; nothing runs
   * here. The plan comes back for the person to look over and start. With
   * no LLM there is no plan, and the reply says so.
   */
  registerLensAction("agents", "loom-plan", async (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = aActor(ctx);
      const agR = sId(params.agentId, "Agent"); if (agR.error) return sErr(agR.error);
      const agent = loomAgents(s, userId).find((a) => isObj(a) && a.id === agR.value);
      if (!agent) return { ok: false, error: "agent not found" };
      const goalR = sStr(params.goal, 500, "Run goal"); if (goalR.error) return sErr(goalR.error);
      const goal = goalR.value || (typeof agent.goal === "string" ? agent.goal : "");
      if (!goal) return { ok: false, error: "goal_required", message: "Give the run a goal to plan from." };
      const usable = (Array.isArray(agent.tools) ? agent.tools : []).filter((t) => typeof t === "string" && toolMeta(t).live);
      if (!usable.length) return { ok: false, error: "no_usable_tools", message: "This agent has no working tools to plan with. Allow one in Agents first." };
      if (!ctx?.llm?.chat) return { ok: false, error: "llm_unavailable", message: "Planning needs the language model, which is not available right now. You can still pick steps by hand." };
      const menu = usable.map((t) => `- ${t}: ${toolLabel(t)} (${toolMeta(t).kind === "write" || toolMeta(t).kind === "io" ? "saves or sends; waits for approval" : "reads or works things out"})`).join("\n");
      const res = await ctx.llm.chat({
        system: [
          `You plan a run for the agent "${agent.name}". Choose 1 to 8 steps, in order, using only these tools:`,
          menu,
          "Reply with JSON only: an array of objects {\"tool\": <tool id from the list>, \"input\": <what that step should do or look for, one or two sentences>}.",
          "Use a saving or sending tool only when the goal asks for something to be saved or sent.",
        ].join("\n"),
        messages: [{ role: "user", content: `Goal: ${goal}` }],
        temperature: 0.2,
        maxTokens: 600,
        slot: "utility",
      });
      const steps = parseLoomPlan(llmText(res), usable);
      if (!steps.length) return { ok: false, error: "plan_unreadable", message: "The planner's answer could not be read as steps. Try again, or pick steps by hand." };
      return { ok: true, result: { goal, steps: steps.map((st) => ({ ...st, label: toolLabel(st.tool), waits: ["write", "io"].includes(toolMeta(st.tool).kind) })),
        model: res?.model || null,
        note: `Planned ${steps.length} ${steps.length === 1 ? "step" : "steps"} from the goal. Nothing has run; look it over, then start the run.` } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  registerLensAction("agents", "loom-run-start", async (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = aActor(ctx);
      const agR = sId(params.agentId, "Agent"); if (agR.error) return sErr(agR.error);
      const agent = loomAgents(s, userId).find((a) => isObj(a) && a.id === agR.value);
      if (!agent) return { ok: false, error: "agent not found" };
      const goalR = sStr(params.goal, 500, "Run goal"); if (goalR.error) return sErr(goalR.error);
      const goal = goalR.value || (typeof agent.goal === "string" ? agent.goal : "") || "Complete assigned objective";
      const agentTools = (Array.isArray(agent.tools) ? agent.tools : []).filter((x) => typeof x === "string");
      if (params.steps != null && !Array.isArray(params.steps)) return sErr("Run steps must be a list");
      if (Array.isArray(params.steps) && params.steps.length > 20) return sErr("A run can have at most 20 steps — nothing started");
      const requested = Array.isArray(params.steps) && params.steps.length
        ? params.steps : agentTools.map((tool) => ({ tool, input: goal }));
      if (!requested.length) return { ok: false, error: "no_steps", message: "Allow at least one tool or give the run a step." };
      for (const st of requested) {
        if (!isObj(st) || typeof st.tool !== "string") return sErr("Each run step needs a tool name — nothing started");
        if (st.input != null && (typeof st.input !== "string" || st.input.length > 2000)) return sErr("Step input must be text up to 2000 characters — nothing started");
        if (!agentTools.includes(st.tool)) {
          return { ok: false, error: "tool_not_threaded",
            message: `${toolLabel(st.tool)} is not allowed for “${agent.name}”. Allow it in Agents first.` };
        }
      }
      // Identical double-submit while the shuttle waits dedupes.
      const waitingTwin = arr(s.runs, userId).find((r) => isObj(r) && r.agentId === agent.id
        && r.status === "waiting_approval" && r.goal === goal
        && JSON.stringify((r.steps || []).map((x) => [x.tool, x.input])) === JSON.stringify(requested.map((x) => [x.tool, x.input || goal])));
      if (waitingTwin) {return { ok: true, result: { run: waitingTwin, deduped: true, board: loomBoard(ctx, s, userId, agent.id),
        note: "That exact run is already waiting for your approval, so no second one started." } };}
      const run = {
        id: aId("run"), agentId: agent.id, agentName: agent.name, goal,
        status: "running", stoppedReason: null, trigger: "loom",
        steps: requested.map((st, i) => ({
          index: i + 1, tool: st.tool, toolKind: toolMeta(st.tool).kind,
          input: typeof st.input === "string" && st.input ? st.input : goal,
          status: "pending", tokens: 0, latencyMs: 0,
        })),
        stepCount: requested.length, totalTokens: 0, totalLatencyMs: 0,
        tokensEstimated: true, startedAt: new Date().toISOString(), finishedAt: null,
      };
      const runs = arr(s.runs, userId);
      runs.unshift(run);
      if (runs.length > 200) runs.length = 200;
      await loomAdvance(ctx, s, userId, run, agent);
      return { ok: true, result: { run, board: loomBoard(ctx, s, userId, agent.id),
        note: run.status === "waiting_approval"
          ? "The next step saves or sends, so it waits for your approval. Later steps have not run."
          : run.status === "halted" ? `Run halted — ${run.stoppedReason}.`
          : `Run ${run.status}: ${run.steps.filter((st) => st.status === "ok").length} of ${run.steps.length} steps done.` } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });
  registerLensAction("agents", "loom-step-decide", async (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = aActor(ctx);
      const runR = sId(params.runId, "Run id"); if (runR.error) return sErr(runR.error);
      if (!["approve", "reject"].includes(params.decision)) return sErr("Decision must be approve or reject");
      const reasonR = sStr(params.reason, 400, "Reject reason"); if (reasonR.error) return sErr(reasonR.error);
      const run = arr(s.runs, userId).find((r) => isObj(r) && r.id === runR.value);
      if (!run) return { ok: false, error: "run not found" };
      if (run.status !== "waiting_approval") return { ok: false, error: "run is not waiting for approval" };
      if (!Array.isArray(run.steps)) return { ok: false, error: "run steps are not readable" };
      const step = run.steps.find((st) => isObj(st) && st.status === "waiting_approval");
      if (!step) return { ok: false, error: "no step is waiting" };
      // No fallback synthesis: a deleted agent stays deleted;
      // loomAdvance rechecks live warp and drops the thread.
      const agent = loomAgents(s, userId).find((a) => isObj(a) && a.id === run.agentId) || null;
      if (params.decision === "reject") {
        step.status = "dropped";
        step.reason = reasonR.value || "Rejected at the approval step";
        run.status = "halted";
        run.stoppedReason = `step ${step.index} (${step.tool}) dropped at approval: ${step.reason}`;
        run.finishedAt = new Date().toISOString();
        saveAgents();
        return { ok: true, result: { run, board: loomBoard(ctx, s, userId, agent?.id),
          note: `Thread dropped at step ${step.index} (${step.tool}) — reason pinned: ${step.reason}. Later steps did not run.` } };
      }
      step.approved = true;
      step.status = "pending";
      run.status = "running";
      await loomAdvance(ctx, s, userId, run, agent || { id: run.agentId, name: run.agentName, tools: [] });
      return { ok: true, result: { run, board: loomBoard(ctx, s, userId, agent?.id),
        note: step.status === "dropped"
          ? `Not done: ${step.reason}. Later steps did not run.`
          : run.status === "waiting_approval"
          ? "Approved and done. The next step that saves or sends is waiting for you."
          : `Approved — run ${run.status}.` } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });
  registerLensAction("agents", "loom-run-stop", (ctx, _a, params = {}) => {
    const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aActor(ctx);
    const runR = sId(params.runId, "Run id"); if (runR.error) return sErr(runR.error);
    const run = arr(s.runs, userId).find((r) => isObj(r) && r.id === runR.value);
    if (!run) return { ok: false, error: "run not found" };
    if (!["waiting_approval", "running"].includes(run.status)) return { ok: false, error: "run already finished" };
    for (const st of (Array.isArray(run.steps) ? run.steps : [])) {if (isObj(st) && (st.status === "waiting_approval" || st.status === "pending")) {
      st.status = "dropped"; st.reason = st.reason || "Stopped by you at the loom";
    }}
    run.status = "halted";
    run.stoppedReason = "stopped by you — remaining threads dropped, reason pinned";
    run.finishedAt = new Date().toISOString();
    saveAgents();
    return { ok: true, result: { run, board: loomBoard(ctx, s, userId, run.agentId),
      note: "Stopped. Finished steps stay as they are; the rest will not run." } };
  });
  /** Delete a finished run from the history. A run still going is stopped first. */
  registerLensAction("agents", "loom-run-delete", (ctx, _a, params = {}) => {
    const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aActor(ctx);
    const runR = sId(params.runId, "Run id"); if (runR.error) return sErr(runR.error);
    const runs = arr(s.runs, userId);
    const at = runs.findIndex((r) => isObj(r) && r.id === runR.value);
    if (at < 0) return { ok: false, error: "run not found" };
    const run = runs[at];
    if (["waiting_approval", "running"].includes(run.status)) {
      return { ok: false, error: "run_in_progress", message: "That run is still going. Stop it first, then delete it." };
    }
    runs.splice(at, 1);
    saveAgents();
    return { ok: true, result: { deleted: run.id, board: loomBoard(ctx, s, userId, run.agentId), note: "Run deleted from the history." } };
  });
  // Loom-respecting schedule fire: legacy fireSchedule runs fixed
  // tools bypassing warp threads/approvals/budget, so the Loom
  // never offers it. This starts a real loom run from the
  // schedule's agent and its threaded tools; writes stop at the
  // shuttle. Disabled schedules and unthreaded agents refuse.
  registerLensAction("agents", "loom-schedule-fire", async (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = aActor(ctx);
      const idR = sId(params.id, "Schedule id"); if (idR.error) return sErr(idR.error);
      const schedule = arr(s.schedules, userId).find((x) => isObj(x) && x.id === idR.value);
      if (!schedule) return { ok: false, error: "schedule not found" };
      if (schedule.enabled !== true) return { ok: false, error: "schedule_paused", message: "That schedule is Paused — activate it before firing. Nothing ran." };
      const agent = loomAgents(s, userId).find((a) => isObj(a) && a.id === schedule.agentId);
      if (!agent) return { ok: false, error: "agent_not_threaded", message: "That schedule's agent no longer exists. Nothing ran." };
      const agentTools = (Array.isArray(agent.tools) ? agent.tools : []).filter((x) => typeof x === "string" && Object.prototype.hasOwnProperty.call(TOOL_CATALOG, x));
      if (!agentTools.length) return { ok: false, error: "no_steps", message: `“${agent.name}” has no allowed tools. Nothing ran.` };
      const goal = (typeof schedule.goal === "string" ? schedule.goal.slice(0, 500) : "") || (typeof agent.goal === "string" ? agent.goal : "") || "Scheduled run";
      const run = {
        id: aId("run"), agentId: agent.id, agentName: agent.name, goal,
        status: "running", stoppedReason: null, trigger: "loom-schedule", scheduleId: schedule.id,
        steps: agentTools.slice(0, 20).map((tool, i) => ({
          index: i + 1, tool, toolKind: toolMeta(tool).kind, input: goal,
          status: "pending", tokens: 0, latencyMs: 0,
        })),
        stepCount: Math.min(agentTools.length, 20), totalTokens: 0, totalLatencyMs: 0,
        tokensEstimated: true, startedAt: new Date().toISOString(), finishedAt: null,
      };
      const runs = arr(s.runs, userId); runs.unshift(run); if (runs.length > 200) runs.length = 200;
      await loomAdvance(ctx, s, userId, run, agent);
      schedule.fireCount = (validCount(schedule.fireCount) ?? 0) + 1;
      schedule.lastFiredAt = new Date().toISOString();
      saveAgents();
      return { ok: true, result: { run, schedule, board: loomBoard(ctx, s, userId, agent.id),
        note: run.status === "waiting_approval"
          ? `Started. The run stopped at the first step that saves or sends, for your approval.`
          : `Started. The run is ${String(run.status).replace(/_/g, " ")}.` } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });
  // Loom-respecting team run: legacy runGraph dispatches fixed
  // tools bypassing warp/approval/budget, so the Loom never
  // offers it. Each node mapped to a loom agent gets its own
  // loom run from its threaded tools; unmapped nodes refuse the
  // whole team run before anything starts (no partial dispatch).
  registerLensAction("agents", "loom-team-run", async (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = aActor(ctx);
      const gR = sId(params.graphId, "Team id"); if (gR.error) return sErr(gR.error);
      const goalR = sStr(params.goal, 500, "Team goal"); if (goalR.error) return sErr(goalR.error);
      const graph = arr(s.graphs, userId).find((g) => isObj(g) && g.id === gR.value);
      if (!graph) return { ok: false, error: "team not found" };
      if (!Array.isArray(graph.nodes)) return { ok: false, error: "team members are not readable — nothing ran" };
      const agents = loomAgents(s, userId);
      const members = [];
      for (const node of graph.nodes) {
        if (!isObj(node)) return { ok: false, error: "a team member record is not readable — nothing ran" };
        const agent = agents.find((a) => isObj(a) && a.id === node.agentId);
        if (!agent) {return { ok: false, error: "agent_not_threaded",
          message: `“${typeof node.label === "string" ? node.label : "A member"}” is not a threaded loom agent any more (no such agent), so nothing ran. Create it in Agents and rebuild the team.` };}
        const agentTools = (Array.isArray(agent.tools) ? agent.tools : []).filter((x) => typeof x === "string" && Object.prototype.hasOwnProperty.call(TOOL_CATALOG, x));
        if (!agentTools.length) {return { ok: false, error: "no_steps",
          message: `“${agent.name}” has no allowed tools, so nothing ran.` };}
        members.push({ node, agent, agentTools });
      }
      if (!members.length) return { ok: false, error: "team has no members — nothing ran." };
      const goal = goalR.value || "Coordinated objective";
      const teamRuns = [];
      for (const { node, agent, agentTools } of members) {
        const run = {
          id: aId("run"), agentId: agent.id, agentName: agent.name,
          goal: `${goal} (${node.label}, ${node.role})`,
          status: "running", stoppedReason: null, trigger: "loom-team", graphId: graph.id,
          steps: agentTools.slice(0, 20).map((tool, i) => ({
            index: i + 1, tool, toolKind: toolMeta(tool).kind, input: goal,
            status: "pending", tokens: 0, latencyMs: 0,
          })),
          stepCount: Math.min(agentTools.length, 20), totalTokens: 0, totalLatencyMs: 0,
          tokensEstimated: true, startedAt: new Date().toISOString(), finishedAt: null,
        };
        const runs = arr(s.runs, userId); runs.unshift(run); if (runs.length > 200) runs.length = 200;
        await loomAdvance(ctx, s, userId, run, agent);
        teamRuns.push(run);
      }
      const waiting = teamRuns.filter((r) => r.status === "waiting_approval").length;
      return { ok: true, result: { runs: teamRuns, board: loomBoard(ctx, s, userId, members[0].agent.id),
        note: `Team run recorded: ${teamRuns.length} loom run${teamRuns.length === 1 ? "" : "s"} ${waiting ? `, ${waiting} waiting for your approval` : ""}. Each agent used only its allowed tools and token limit.` } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });
  // Export rebuilds validated fields only — legacy junk and any
  // extra stored fields never travel.
  registerLensAction("agents", "loom-export", (ctx, _a, _params = {}) => {
    const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aActor(ctx);
    // Every emitted record must pass loom-import validation, so
    // legacy reserved/invalid records are skipped and counted
    // (named in the note), never emitted verbatim or coerced —
    // own export always reimports. Stored records unchanged.
    let skipped = 0;
    const validId = (v) => typeof v === "string" && v === v.trim() && v.length >= 1 && v.length <= 80 && !RESERVED_IDS.has(v);
    const validText = (v, max, required = false) =>
      v == null ? (required ? null : "")
      : typeof v !== "string" || v.trim().length > max || (required && !v.trim()) ? null : v.trim();
    const agents = [], agentIds = new Set();
    for (const a of loomAgents(s, userId)) {
      const name = isObj(a) ? validText(a.name, 120, true) : null;
      const character = isObj(a) ? validText(a.character, 80) : null;
      const goal = isObj(a) ? validText(a.goal, 500) : null;
      if (!isObj(a) || !validId(a.id) || agentIds.has(a.id) || name == null || character == null || goal == null || agents.length >= 100) { skipped++; continue; }
      agentIds.add(a.id);
      agents.push({
        id: a.id, name,
        character: character || null, goal: goal || null,
        tools: [...new Set((Array.isArray(a.tools) ? a.tools : []).filter((x) => typeof x === "string" && Object.prototype.hasOwnProperty.call(TOOL_CATALOG, x)))].slice(0, 20),
        budgetTokens: Number.isInteger(a.budgetTokens) && a.budgetTokens >= 1 && a.budgetTokens <= 10_000_000 ? a.budgetTokens : null,
        importedFrom: validId(a.importedFrom) ? a.importedFrom : null,
      });
    }
    const schedules = [], scheduleIds = new Set();
    for (const x of arr(s.schedules, userId)) {
      const spec = isObj(x) ? validText(x.spec, 200, true) : null;
      const goal = isObj(x) ? validText(x.goal, 500) : null;
      const agentName = isObj(x) ? validText(x.agentName, 120) : null;
      if (!isObj(x) || !validId(x.id) || scheduleIds.has(x.id) || !agentIds.has(x.agentId)
        || !SCHEDULE_KINDS.includes(x.kind) || spec == null || goal == null || agentName == null
        || (x.kind === "interval" && (!/^\d+$/.test(spec) || Number(spec) < 1))
        || schedules.length >= 100) { skipped++; continue; }
      scheduleIds.add(x.id);
      schedules.push({ id: x.id, agentId: x.agentId, agentName: agentName || null, kind: x.kind, spec, goal: goal || null });
    }
    const graphs = [], graphIds = new Set();
    let nodeTotal = 0, edgeTotal = 0;
    for (const g of arr(s.graphs, userId)) {
      const name = isObj(g) ? validText(g.name, 120, true) : null;
      let nodes = null, edges = null;
      if (isObj(g) && Array.isArray(g.nodes) && g.nodes.length > 0 && (g.edges == null || Array.isArray(g.edges))) {
        nodes = []; const nodeIds = new Set();
        for (const n of g.nodes) {
          const label = isObj(n) ? validText(n.label, 120) : null;
          const role = isObj(n) ? validText(n.role, 40) : null;
          if (!isObj(n) || !validId(n.id) || nodeIds.has(n.id) || label == null || role == null
            || (n.agentId != null && !agentIds.has(n.agentId))) { nodes = null; break; }
          nodeIds.add(n.id);
          nodes.push({ id: n.id, agentId: n.agentId ?? null, label: label || "Worker", role: role || "worker" });
        }
        if (nodes) {
          edges = [];
          for (const e of g.edges || []) {
            const label = isObj(e) ? validText(e.label, 80) : null;
            if (!isObj(e) || !nodeIds.has(e.from) || !nodeIds.has(e.to) || label == null) { edges = null; break; }
            edges.push({ from: e.from, to: e.to, label: label || "delegates" });
          }
        }
      }
      if (!isObj(g) || !validId(g.id) || graphIds.has(g.id) || name == null || !nodes || !edges
        || graphs.length >= 100 || nodeTotal + nodes.length > 500 || edgeTotal + edges.length > 500) { skipped++; continue; }
      graphIds.add(g.id); nodeTotal += nodes.length; edgeTotal += edges.length;
      graphs.push({ id: g.id, name, nodes, edges });
    }
    const payload = {
      kind: "concord-loom-export", version: 1, exportedAt: new Date().toISOString(),
      provenance: "Exported from Agents The Loom. Agent definitions, schedules and teams only — run history and budget spend do not travel, and no approval travels with it.",
      agents, schedules, graphs,
    };
    return { ok: true, result: { filename: "loom-export.json", content: JSON.stringify(payload, null, 2), skipped,
      note: `Exported your agents with their tools, schedules and teams. Runs and approvals stay here.${skipped ? ` Skipped ${skipped} legacy record(s) that cannot travel (reserved name or invalid fields) — stored records unchanged, and this export reimports cleanly.` : ""}` } };
  });
  // Import: nested strict, caps, reserved ids refuse whole,
  // unknown references refuse whole — validated fully before any
  // mutation (atomic). Identical records dedupe.
  registerLensAction("agents", "loom-import", (ctx, _a, params = {}) => {
    try {
      const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = aActor(ctx);
      let payload = params?.content;
      if (typeof payload === "string") {
        if (payload.length > 2_000_000) return sErr("That loom file is too large (max 2MB) — nothing was imported");
        try { payload = JSON.parse(payload); } catch { return { ok: false, error: "invalid_import", message: "That file is not valid JSON — nothing was imported." }; }
      }
      if (!isObj(payload) || payload.kind !== "concord-loom-export" || payload.version !== 1 || !Array.isArray(payload.agents)) {
        return { ok: false, error: "invalid_import", message: "That is not a Loom export (version 1) — nothing was imported." };
      }
      if (payload.schedules != null && !Array.isArray(payload.schedules)) return sErr("Import schedules must be a list — nothing was imported");
      if (payload.graphs != null && !Array.isArray(payload.graphs)) return sErr("Import teams must be a list — nothing was imported");
      const srcAgents = payload.agents, srcSched = payload.schedules || [], srcGraphs = payload.graphs || [];
      if (srcAgents.length > 100 || srcSched.length > 100 || srcGraphs.length > 100)
        {return sErr("Import caps: at most 100 agents, 100 schedules and 100 teams — nothing was imported");}
      let nodeTotal = 0, edgeTotal = 0;
      const agents = loomAgents(s, userId);
      const cleanAgents = [], seenIds = new Set();
      for (const src of srcAgents) {
        if (!isObj(src)) return sErr("Each imported agent must be an object — nothing was imported");
        const idR = sId(src.id, "Imported agent id", false); if (idR.error) return sErr(idR.error + " — nothing was imported");
        if (idR.value && seenIds.has(idR.value)) return sErr("Duplicate agent id in the import file — nothing was imported");
        if (idR.value) seenIds.add(idR.value);
        const nameR = sStr(src.name, 120, "Imported agent name", true); if (nameR.error) return sErr(nameR.error + " — nothing was imported");
        const charR = sStr(src.character, 80, "Imported character"); if (charR.error) return sErr(charR.error);
        const goalR = sStr(src.goal, 500, "Imported goal"); if (goalR.error) return sErr(goalR.error);
        const toolsR = validateTools(src.tools); if (toolsR.error) return sErr(toolsR.error + " — nothing was imported");
        const budgetR = sInt(src.budgetTokens, "Imported token limit", 1, 10_000_000); if (budgetR.error) return sErr(budgetR.error);
        const impR = sId(src.importedFrom, "Imported-from", false); if (impR.error) return sErr(impR.error);
        cleanAgents.push({ srcId: idR.value || null, name: nameR.value, character: charR.value || null,
          goal: goalR.value || null, tools: toolsR.value, budgetTokens: budgetR.value, importedFrom: impR.value || null });
      }
      const resolveAgent = (ref) => {
        if (typeof ref !== "string" || RESERVED_IDS.has(ref)) return null;
        const bySrc = cleanAgents.find((a) => a.srcId === ref);
        if (bySrc) return bySrc;
        const own = agents.find((a) => isObj(a) && a.id === ref);
        return own ? { ownId: own.id, name: own.name } : null;
      };
      const cleanSched = [];
      for (const src of srcSched) {
        if (!isObj(src)) return sErr("Each imported schedule must be an object — nothing was imported");
        if (!SCHEDULE_KINDS.includes(src.kind)) return sErr("Imported schedule kind is not one of interval/cron/webhook/event — nothing was imported");
        const specR = sStr(src.spec, 200, "Imported schedule spec", true); if (specR.error) return sErr(specR.error);
        if (src.kind === "interval" && (!/^\d+$/.test(specR.value) || Number(specR.value) < 1)) return sErr("Imported interval spec must be whole milliseconds, 1 or greater — nothing was imported");
        const goalR = sStr(src.goal, 500, "Imported schedule goal"); if (goalR.error) return sErr(goalR.error);
        const anR = sStr(src.agentName, 120, "Imported schedule agent name"); if (anR.error) return sErr(anR.error);
        const target = resolveAgent(src.agentId);
        if (!target) return sErr("An imported schedule points at an agent who is not in the file or on your loom — nothing was imported");
        cleanSched.push({ target, kind: src.kind, spec: specR.value, goal: goalR.value || null, agentName: anR.value || null });
      }
      const cleanGraphs = [];
      for (const src of srcGraphs) {
        if (!isObj(src)) return sErr("Each imported team must be an object — nothing was imported");
        const nameR = sStr(src.name, 120, "Imported team name", true); if (nameR.error) return sErr(nameR.error);
        if (!Array.isArray(src.nodes) || src.nodes.length === 0) return sErr("Each imported team needs members — nothing was imported");
        if (src.edges != null && !Array.isArray(src.edges)) return sErr("Imported team edges must be a list — nothing was imported");
        nodeTotal += src.nodes.length; edgeTotal += (src.edges || []).length;
        if (nodeTotal > 500 || edgeTotal > 500) return sErr("Import caps: at most 500 team members and 500 edges in total — nothing was imported");
        const nodes = [], nodeIds = new Set();
        for (const n of src.nodes) {
          if (!isObj(n)) return sErr("Each imported team member must be an object — nothing was imported");
          const idR = sId(n.id, "Imported member id", false); if (idR.error) return sErr(idR.error + " — nothing was imported");
          const lbR = sStr(n.label, 120, "Imported member label"); if (lbR.error) return sErr(lbR.error);
          const roR = sStr(n.role, 40, "Imported member role"); if (roR.error) return sErr(roR.error);
          const target = n.agentId == null ? null : resolveAgent(n.agentId);
          if (n.agentId != null && !target) return sErr("An imported team member points at an agent who is not in the file or on your loom — nothing was imported");
          const nodeId = idR.value || aId("node");
          if (nodeIds.has(nodeId)) return sErr("Duplicate member id in an imported team — nothing was imported");
          nodeIds.add(nodeId);
          nodes.push({ id: nodeId, target, label: lbR.value || "Worker", role: roR.value || "worker" });
        }
        const edges = [];
        for (const e of src.edges || []) {
          if (!isObj(e)) return sErr("Each imported edge must be an object — nothing was imported");
          const fR = sId(e.from, "Imported edge from"); if (fR.error) return sErr(fR.error);
          const toR = sId(e.to, "Imported edge to"); if (toR.error) return sErr(toR.error);
          const lbR = sStr(e.label, 80, "Imported edge label"); if (lbR.error) return sErr(lbR.error);
          if (!nodeIds.has(fR.value) || !nodeIds.has(toR.value)) return sErr("An imported delegation edge points outside its team — nothing was imported");
          edges.push({ from: fR.value, to: toR.value, label: lbR.value || "delegates" });
        }
        cleanGraphs.push({ name: nameR.value, nodes, edges });
      }
      // All validated — now mutate, deduping identical records.
      let imported = 0, deduped = 0;
      const idMap = new Map();
      for (const src of cleanAgents) {
        const existing = agents.find((a) => isObj(a) && ((src.srcId && (a.importedFrom === src.srcId || a.id === src.srcId))
          || (a.name === src.name && (a.character || null) === src.character && (a.goal || null) === src.goal
            && JSON.stringify(Array.isArray(a.tools) ? a.tools : []) === JSON.stringify(src.tools)
            && (a.budgetTokens ?? null) === src.budgetTokens)));
        if (existing) { deduped++; src.resolvedId = existing.id; if (src.srcId) idMap.set(src.srcId, existing.id); continue; }
        const agent = { id: aId("loom"), name: src.name, character: src.character, goal: src.goal,
          tools: src.tools, budgetTokens: src.budgetTokens, importedFrom: src.srcId || src.importedFrom,
          createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        agents.unshift(agent); imported++; src.resolvedId = agent.id;
        if (src.srcId) idMap.set(src.srcId, agent.id);
        if (src.budgetTokens != null) {submap(s.budgets, userId).set(agent.id, {
          agentId: agent.id, tokenLimit: src.budgetTokens, costPer1k: 0, enforce: true,
          tokensUsed: 0, updatedAt: new Date().toISOString(),
        });}
      }
      const targetId = (target) => target.ownId || target.resolvedId;
      let schedulesImported = 0, graphsImported = 0, schedulesDeduped = 0, graphsDeduped = 0;
      const schedules = arr(s.schedules, userId);
      for (const src of cleanSched) {
        const agentId = targetId(src.target);
        const agent = agents.find((a) => isObj(a) && a.id === agentId);
        const goal = src.goal || (typeof agent?.goal === "string" ? agent.goal : null);
        if (schedules.some((x) => isObj(x) && x.agentId === agentId && x.kind === src.kind && x.spec === src.spec && (x.goal || null) === goal)) { schedulesDeduped++; continue; }
        schedules.unshift({ id: aId("sched"), agentId, agentName: agent?.name || src.agentName,
          kind: src.kind, spec: src.spec, goal, enabled: false, fireCount: 0, lastFiredAt: null, auto: false,
          createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
        schedulesImported++;
      }
      const graphs = arr(s.graphs, userId);
      for (const src of cleanGraphs) {
        const nodes = src.nodes.map((n) => ({ id: n.id, agentId: n.target ? targetId(n.target) : null, label: n.label, role: n.role }));
        if (graphs.some((g) => isObj(g) && Array.isArray(g.nodes)
          && graphDedupeKey(g.name, g.nodes, g.edges) === graphDedupeKey(src.name, nodes, src.edges))) { graphsDeduped++; continue; }
        graphs.unshift({ id: aId("graph"), name: src.name, nodes, edges: src.edges,
          createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
        graphsImported++;
      }
      saveAgents();
      const anything = imported + schedulesImported + graphsImported;
      return { ok: true, result: { deduped: anything === 0 && (deduped + schedulesDeduped + graphsDeduped) > 0,
        imported, skipped: deduped, schedulesImported, graphsImported,
        board: loomBoard(ctx, s, userId, agents.find(isObj)?.id),
        note: anything ? `Imported ${imported} agent${imported === 1 ? "" : "s"} with their tools, ${schedulesImported} schedule${schedulesImported === 1 ? "" : "s"} (Paused — activate when you mean it) and ${graphsImported} team${graphsImported === 1 ? "" : "s"}; ${deduped} agent${deduped === 1 ? "" : "s"} already here. Runs, budget spend and approvals did not travel.`
          : "Already imported — no duplicates made." } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });
  // Per-slot calendar lock: concurrent same-slot calls (two
  // tabs/API) serialise receipt-check → heal → dispatch →
  // receipt-write, so exactly one reminder is created and the
  // next call dedupes against its verified receipt. In-memory
  // only, never persisted; a failed dispatch releases the slot
  // so the next call can heal-create.
  const loomCalendarLocks = new Map();
  async function withLoomCalendarLock(slotKey, fn) {
    const prev = loomCalendarLocks.get(slotKey) || Promise.resolve();
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    const chained = prev.then(() => held);
    loomCalendarLocks.set(slotKey, chained);
    await prev;
    try { return await fn(); }
    finally {
      release();
      if (loomCalendarLocks.get(slotKey) === chained) loomCalendarLocks.delete(slotKey);
    }
  }
  registerLensAction("agents", "loom-calendar", async (ctx, _a, params = {}) => {
    const s = getAgentState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aActor(ctx);
    const agR = sId(params?.agentId, "Agent"); if (agR.error) return sErr(agR.error);
    const agent = loomAgents(s, userId).find((a) => isObj(a) && a.id === agR.value);
    if (!agent) return { ok: false, error: "agent not found" };
    const date = typeof params?.date === "string" ? params.date : "";
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    const d = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
    if (!d || d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) {
      return { ok: false, error: "invalid_date", message: "Give a real date (YYYY-MM-DD) for the reminder." };
    }
    const time = params?.time == null ? "09:00" : params.time;
    if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
      {return { ok: false, error: "invalid_time", message: "Give a real time (HH:MM) for the reminder." };}
    const titleR = sStr(params?.title, 160, "Reminder title"); if (titleR.error) return sErr(titleR.error);
    return withLoomCalendarLock(`calendar:${userId}:${agent.id}:${date}:${time}`, async () => {
      // Live recheck inside the lock: this call may have queued
      // behind another same-slot call while the agent was
      // deleted. Never dispatch, dedupe-confirm, or write a
      // receipt for an agent no longer on the loom.
      const liveAgent = () => loomAgents(s, userId).find((a) => isObj(a) && a.id === agR.value) || null;
      if (!liveAgent()) return { ok: false, error: "agent not found" };
      const title = titleR.value || `Review loom run: ${liveAgent().name}`;
      if (!(s.loomReceipts instanceof Map)) s.loomReceipts = new Map();
      // Dedupe scope: one reminder per agent + date + time, whatever
      // the title. Legacy title-keyed receipts are honoured.
      const marker = `agents-loom:${agent.id}:${date}:${time}`;
      let key = `calendar:${userId}:${agent.id}:${date}:${time}`;
      if (!s.loomReceipts.has(key)) {
        // Legacy title-keyed receipts: a stored marker names the
        // exact slot it belongs to and is honoured only there —
        // a marker for 17:00 never blocks or dedupes a 09:00
        // request. The archive 09:00 fallback applies only when
        // the receipt carries no marker at all. A different time
        // gets its own reminder, never a false dedupe.
        const legacy = [...s.loomReceipts.keys()].find((k) => {
          if (!k.startsWith(`calendar:${userId}:${agent.id}:`) || !k.endsWith(`:${date}`)) return false;
          const storedMarker = s.loomReceipts.get(k)?.marker;
          return storedMarker != null && storedMarker !== ""
            ? storedMarker === marker
            : time === "09:00";
        });
        if (legacy) key = legacy;
      }
      if (s.loomReceipts.has(key)) {
        const existing = s.loomReceipts.get(key) || {};
        const searchFn = globalThis.__concordLensActions?.get?.("calendar.events-search");
        let verifiedAlive = false;
        if (typeof searchFn === "function") {
          let alive = false, conclusive = true;
          for (const query of [title, existing.marker || marker]) {
            try {
              const sr = await searchFn({ actor: { userId }, userId }, { id: null, data: {}, meta: {} }, { query, limit: 100 });
              if (!sr || sr.ok === false) { conclusive = false; continue; }
              const events = sr?.result?.events || sr?.events || [];
              const total = sr?.result?.total ?? sr?.total;
              if (events.some((e) => (existing.eventId && e.id === existing.eventId) || String(e.description || "").includes(existing.marker || marker))) { alive = true; verifiedAlive = true; }
              if (typeof total !== "number" || total > events.length) conclusive = false;
            } catch { conclusive = false; }
          }
          if (!alive && conclusive) s.loomReceipts.delete(key); // heal exactly-one below
        }
        if (s.loomReceipts.has(key) && verifiedAlive)
          {return { ok: true, result: { confirmed: true, deduped: true, note: "Already in Calendar for that agent, date and time — verified alive, no duplicate made." } };}
        if (s.loomReceipts.has(key))
          {return { ok: true, result: { confirmed: false, deduped: false, note: "A Calendar receipt exists for that agent, date and time but Calendar search could not verify the reminder is still there — it may have been moved or deleted. No duplicate was made and no reminder is confirmed." } };}
      }
      // Recheck again before dispatch: the receipt search above
      // awaited, and the agent may have been deleted meanwhile.
      const dispatchAgent = liveAgent();
      if (!dispatchAgent) return { ok: false, error: "agent not found" };
      const dispatch = globalThis.__concordLensActions?.get?.("calendar.events-create");
      if (!dispatch) return { ok: true, result: { confirmed: false, recordOnly: true, note: "Calendar dispatch unavailable — record-only here. No reminder was created anywhere else." } };
      const endTotal = (+time.slice(0, 2)) * 60 + (+time.slice(3, 5)) + 30;
      const endTime = `${String(Math.floor(endTotal / 60) % 24).padStart(2, "0")}:${String(endTotal % 60).padStart(2, "0")}`;
      let endDate = date;
      if (endTotal >= 1440) {
        const nd = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10) + 1));
        endDate = nd.toISOString().slice(0, 10);
      }
      let calEventId = null;
      try {
        const res = await dispatch({ actor: { userId }, userId }, { id: null, data: {}, meta: {} }, {
          title, start: `${date}T${time}:00.000Z`, end: `${endDate}T${endTime}:00.000Z`, allDay: false,
          description: `Agents Loom: review ${dispatchAgent.name}. Approvals before writes still apply — the reminder approves nothing. [${marker}]`,
        });
        if (res?.ok === false) throw new Error(res.error || "calendar refused");
        calEventId = res?.result?.event?.id || res?.event?.id || res?.result?.id || null;
      } catch {
        return { ok: true, result: { confirmed: false, recordOnly: true, note: "Calendar did not confirm — record-only here. No reminder was created." } };
      }
      // Deleted while dispatch was in flight: the Calendar
      // event exists, but write no receipt (delete cleanup
      // already ran) and never confirm it for a gone agent.
      if (!liveAgent()) return { ok: true, result: { confirmed: false, deduped: false, note: `A reminder was created in Calendar for ${date} at ${time}, but the agent was deleted from the loom while it was being made, so no receipt was kept here and it is not confirmed. Delete it in Calendar if you do not want it.` } };
      s.loomReceipts.set(key, { eventId: calEventId, marker, at: new Date().toISOString() });
      saveAgents();
      return { ok: true, result: { confirmed: true, deduped: false, note: `Reminder in Calendar for ${date} at ${time}. It approves nothing; saving and sending still wait for you.` } };
    });
  });

  // Generic export: own loom agents once, counts only (no goal/
  // character/importedFrom/receipts/thread text), state leg excluded.
  registerLensExportProvider("agents", (ctx) => {
    const s = getAgentState(); if (!s) return [];
    const userId = aActor(ctx);
    const runs = arr(s.runs, userId).filter(isObj);
    return loomAgents(s, userId)
      .filter((a) => isObj(a) && typeof a.id === "string" && typeof a.name === "string")
      .map((a) => {
        const agentRuns = runs.filter((r) => r.agentId === a.id);
        const tools = (Array.isArray(a.tools) ? a.tools : []).filter((x) => typeof x === "string");
        return {
          id: a.id, type: "agents-loom-agent", title: a.name,
          createdAt: a.createdAt, updatedAt: a.updatedAt,
          content: `${a.name} — ${tools.length} allowed tools, ${agentRuns.length} recorded runs, ${agentRuns.filter((r) => r.status === "waiting_approval").length} waiting for approval. Approvals before writes; no autonomous-send claim.`,
          data: { title: a.name, toolCount: tools.length, runCount: agentRuns.length,
            waitingCount: agentRuns.filter((r) => r.status === "waiting_approval").length,
            createdAt: a.createdAt, updatedAt: a.updatedAt },
        };
      });
  }, { excludeStateLeg: true });

}

/**
 * Read a planner reply as steps: a JSON array (bare or inside a code fence)
 * of {tool, input}. Only tools in `allowed` survive; inputs are trimmed to
 * 2000 characters; at most 8 steps. Anything else is dropped, never guessed.
 */
export function parseLoomPlan(text, allowed) {
  const raw = String(text || "");
  const start = raw.indexOf("["), end = raw.lastIndexOf("]");
  if (start < 0 || end <= start) return [];
  let list;
  try { list = JSON.parse(raw.slice(start, end + 1)); } catch { return []; }
  if (!Array.isArray(list)) return [];
  const ok = new Set(allowed);
  return list
    .filter((x) => x && typeof x === "object" && typeof x.tool === "string" && ok.has(x.tool))
    .map((x) => ({ tool: x.tool, input: String(typeof x.input === "string" ? x.input : "").trim().slice(0, 2000) }))
    .filter((x) => x.input)
    .slice(0, 8);
}
