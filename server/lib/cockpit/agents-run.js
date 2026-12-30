// The Agents lens's Run Loop on the cockpit core (CKPT-19). Behind CONCORD_COCKPIT_RUNS; the caller falls back
// to the old loop when this returns null.
import { createRun, getRun, listSteps, tablesReady } from "./run-store.js";
import { planRun, materializePlan } from "./planner.js";
import { driveRun } from "./engine.js";
import { makeExec } from "./executor.js";
import { verifyStep } from "./verifier.js";
import { budgetFromEnv } from "./budget.js";
import { defaultProfile } from "./model-caps.js";
import { publishRun } from "./events.js";
import { containAgentToolSet } from "../tool-actions/containment.js";
import { getToolSpec } from "./tool-spec.js";

const STATUS_MAP = { done: "completed", failed: "failed", cancelled: "failed", paused: "paused" };

export function mapSteps(steps) {
  return steps.map((s) => {
    const ok = s.status === "done";
    const failed = s.status === "failed";
    return {
      index: s.seq, tool: s.tool || "answer", toolKind: s.tool && s.tool !== "answer" ? "cockpit" : "model", input: s.goal,
      ...(failed ? { error: s.errorText || s.errorClass || "step failed" } : { output: !s.tool || s.tool === "answer" ? (s.result?.summary ?? s.result?.answer ?? s.resultSummary?.text ?? "") : (s.resultSummary?.text ?? "") }),
      latencyMs: s.startedAt && s.finishedAt ? Math.max(0, (s.finishedAt - s.startedAt) * (s.finishedAt > 1e12 ? 1 : 1000)) : 0,
      tokens: 0, tokensEstimated: true,
      status: ok ? "ok" : failed ? "error" : s.status,
      ts: new Date().toISOString(),
    };
  });
}

/**
 * A run whose plan stops at a gathering step (web_search, dtu_read …) ends
 * "completed" with no answer: the walk asked for three bullets on heat
 * pumps and got one search step. When the agent is allowed to summarize and
 * the plan doesn't already end by writing something, add a last summarize
 * step that reads every earlier step, as long as it fits under maxSteps.
 */
export function withClosingSummary(steps, { allowTools, maxSteps, goal }) {
  const allow = Array.isArray(allowTools) ? allowTools : [];
  if (!allow.includes("summarize") || !Array.isArray(steps) || steps.length === 0) return steps;
  const last = steps[steps.length - 1];
  if (!last.tool || last.tool === "summarize" || last.tool === "answer") return steps;
  if (steps.length >= maxSteps) return steps;
  const key = `s${steps.length + 1}`;
  return [...steps, {
    key, goal: `Answer the task from what the earlier steps found: ${String(goal).slice(0, 160)}`,
    tool: "summarize", args: null, expects: [{ kind: "ok" }], dependsOn: steps.map((x) => x.key), required: true,
  }];
}

/** @returns {Promise<null | { cockpitRunId: string, status: string, steps: object[] }>} */
export async function runAgentOnCore({ db, userId, goal, allowTools, maxSteps, runMacro, lensActions, deps = {}, deadlineMs = Date.now() + 25000 }) {
  if (!db || !tablesReady(db)) return null;
  // Containment: one agent never holds web-reading and memory-reading
  // together. Acting tools stay available here because the confirm
  // flow pauses for the person before any of them runs.
  if (Array.isArray(allowTools) && allowTools.length) {
    allowTools = containAgentToolSet(allowTools, { getSpec: (id) => getToolSpec(id, { lensActions }) }).tools;
  }
  const profile = defaultProfile();
  const plan = await (deps.planRun || planRun)({ db, userId, goal, profile, lensActions, deps, allowTools });
  if (!plan.ok) return null;
  const created = createRun(db, { userId, surface: "agents_lens", goal, modelProfile: profile, budget: { ...budgetFromEnv(), maxSteps, allowTools } });
  if (!created.ok) return null;
  materializePlan(db, created.run.id, 1, withClosingSummary(plan.steps, { allowTools, maxSteps, goal }));
  const runId = created.run.id;
  await driveRun({
    db, runId, owner: `agents:${process.pid}`, deadlineMs,
    deps: {
      exec: deps.exec || makeExec({ db, userId, sessionId: null, runMacro, lensActions, surface: "agents_lens", runId }),
      lensActions, verify: verifyStep, ...(deps.engineDeps || {}),
      emit: (e) => { publishRun(e.runId, e); },
    },
  });
  const run = getRun(db, runId);
  const visible = listSteps(db, runId).filter((s) => s.seq <= maxSteps || s.status !== "pending");
  return { cockpitRunId: runId, status: STATUS_MAP[run.status] || "running", steps: mapSteps(visible), usage: run.usage };
}
