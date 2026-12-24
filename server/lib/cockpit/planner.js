// Turn a request into steps: a template when one fits, a constrained model call otherwise (CKPT-10).
import { brainChat } from "../byo-router.js";
import { validateDag } from "../macro-dag.js";
import { PLAN_TEMPLATES } from "./plan-templates.js";
import { buildToolMenu } from "./tool-menu.js";
import { MODEL_PROFILES } from "./model-caps.js";
import { insertSteps, newStepId, remapRefs, listRunsForUser, listSteps } from "./run-store.js";
import { createMockModel } from "./mock-model.js";
import { cockpitFlag } from "./flags.js";
import { getToolSpec } from "./tool-spec.js";

// Learn the order and dependency graph only. Never carry over responses,
// arguments, user approvals or a prior user's tool grants.
export function priorWorkflow({ db, userId, goal, lensContext, allowTools }) {
  if (!db || !userId) return null;
  for (const run of listRunsForUser(db, String(userId), { status: "done", limit: 25 })) {
    if (run.goal !== goal || run.lensContext !== (lensContext || null) || run.surface === "code_ticket") continue;
    const steps = listSteps(db, run.id);
    if (steps.length < 2 || steps.length > 60) continue;
    const safe = steps.every((s) => {
      const receipt = s.receipt;
      const spec = getToolSpec(s.tool);
      return s.status === "done" && spec?.idempotent && ["read", "compute"].includes(spec.risk)
        && !s.tool.startsWith("lens:") && s.tool !== "run_lens_action" && (!allowTools || allowTools.includes(s.tool))
        && receipt?.ok && receipt.tool === s.tool && receipt.stepId === s.id && receipt.runId === run.id
        && receipt.checks?.length && receipt.checks.every((c) => c.pass === true)
        && (s.tool !== "run_recipe" || s.result?.verified === true);
    });
    if (!safe) continue;
    const norm = normalizePlan(steps.map((s) => ({
      key: s.id, goal: s.goal, tool: s.tool, dependsOn: s.dependsOn, expects: s.expects, required: s.required,
    })), { candidateIds: steps.map((s) => s.tool) });
    if (norm.ok) return { ...norm, source: "workflow", sourceRunId: run.id };
  }
  return null;
}

// Repair only the current node. Keeping its ID and expectations preserves
// the executed prefix, downstream references and the original success criteria.
export async function recoveryTool({ run, step, failedTool, tried, lensActions }) {
  const spec = getToolSpec(failedTool, { lensActions });
  if (!spec?.idempotent || !["read", "compute"].includes(spec.risk)) return null;
  if (failedTool === "run_recipe" || failedTool === "run_lens_action" || failedTool.startsWith("lens:")) return null;
  if (spec.risk === "compute" && !step.expects?.some((e) => e.kind === "range")) return null;
  const { menu, reasons } = await buildToolMenu({
    goal: step.goal, profile: run.modelProfile, lensActions, lensContext: run.lensContext,
    allowTools: run.budget?.allowTools, exclude: [...tried, failedTool],
  });
  return menu.find(({ id }) => {
    const alt = getToolSpec(id, { lensActions });
    return alt?.idempotent && alt.risk === spec.risk && ["keyword", "semantic"].includes(reasons[id])
      && !id.startsWith("lens:") && !id.startsWith("list_") && !["find_lens_actions", "run_lens_action"].includes(id)
      && (spec.risk === "compute" || spec.fallbacks.includes(id));
  })?.id || null;
}

const PLAN_SYSTEM = 'Break the task into the fewest steps that finish it. Each step uses one tool. Use "auto" when unsure which tool. "after" lists earlier step numbers (starting at 1) this step needs. Reply with JSON only.';

/**
 * Validate and normalize a list of plan steps.
 * @returns {{ ok: true, steps: object[] } | { ok: false, reason: string }}
 */
export function normalizePlan(rawSteps, { candidateIds = [], maxSteps = 60 } = {}) {
  const cand = new Set(candidateIds);
  const steps = (Array.isArray(rawSteps) ? rawSteps : [])
    .filter((s) => s && typeof s === "object" && s.key && s.goal)
    .filter((s) => s.tool == null || cand.has(s.tool))
    .map((s) => ({
      key: String(s.key), goal: String(s.goal).slice(0, 200), tool: s.tool || null,
      args: s.args ?? null, expects: Array.isArray(s.expects) && s.expects.length ? s.expects : [{ kind: "ok" }],
      dependsOn: Array.isArray(s.dependsOn) ? s.dependsOn.map(String) : [], required: s.required !== false,
    }));
  if (!steps.length) return { ok: false, reason: "empty_plan" };
  if (steps.length > maxSteps) return { ok: false, reason: "plan_too_large" };
  const byKey = new Map(steps.map((s) => [s.key, s]));
  if (byKey.size !== steps.length) return { ok: false, reason: "duplicate_step" };
  if (steps.some((s) => s.dependsOn.some((k) => !byKey.has(k)))) return { ok: false, reason: "missing_dependency" };
  const dag = validateDag({ steps: steps.map((s) => ({ id: s.key, macro: "plan.step", dependsOn: s.dependsOn })) });
  if (!dag.ok) return { ok: false, reason: "cycle" };
  return { ok: true, steps: dag.order.map((key) => byKey.get(key)) };
}

function planSchema(candidateIds) {
  return {
    type: "object", additionalProperties: false, required: ["steps"],
    properties: {
      steps: {
        type: "array", minItems: 1, maxItems: 60,
        items: {
          type: "object", additionalProperties: false, required: ["goal", "tool"],
          properties: {
            goal: { type: "string" },
            tool: { type: "string", enum: [...candidateIds, "auto"] },
            after: { type: "array", items: { type: "integer" } },
          },
        },
      },
    },
  };
}

const single = (goal, answerOnly = false) => ({
  ok: true, source: "single",
  // CC-PRE-06: a run with no usable tools gets an "answer" step — the engine
  // completes it from the model's written reply. A plan-failure fallback step
  // keeps tool: null (an auto step; the run's tools may still serve it).
  steps: [{ key: "s1", goal: String(goal).slice(0, 200), tool: answerOnly ? "answer" : null, args: null, expects: [{ kind: "ok" }], dependsOn: [], required: true }],
});

/**
 * @returns {Promise<{ ok: boolean, source: "template"|"model"|"single"|"workflow", steps: object[], reason?: string }>}
 */
export async function planRun(a) {
  const goal = String(a.goal || "").trim();
  if (!goal) return { ok: false, source: "single", steps: [], reason: "empty_goal" };

  const allow = Array.isArray(a.allowTools) ? new Set(a.allowTools) : null;
  // A tool-less agent never calls a tool: one step, no tool, the engine answers in writing.
  if (allow && allow.size === 0) return single(goal, true);

  for (const t of PLAN_TEMPLATES) {
    let hit = false;
    try { hit = t.match(goal); } catch { hit = false; }
    if (!hit) continue;
    const built = t.build(goal);
    if (allow && built.some((st) => st.tool && !allow.has(st.tool))) continue;
    const norm = normalizePlan(built, { candidateIds: built.map((s) => s.tool).filter(Boolean) });
    if (norm.ok) return { ok: true, source: "template", templateId: t.id, steps: norm.steps };
  }

  if (cockpitFlag("WORKFLOWS")) {
    const learned = priorWorkflow({ ...a, goal });
    if (learned) return learned;
  }
  try {
    const { menu: allowed } = await buildToolMenu({ goal, profile: "local-30b", lensContext: a.lensContext, lensActions: a.lensActions, allowTools: a.allowTools });
    if (allow && allowed.length === 0) return single(goal, true);
    const candidateIds = allowed.map((m) => m.id);
    const slot = (MODEL_PROFILES[a.profile] || MODEL_PROFILES["local-2b"]).slot;
    const messages = [
      { role: "system", content: PLAN_SYSTEM },
      { role: "user", content: `Task: ${goal}\nTools:\n${allowed.map((m) => `- ${m.id}: ${m.description}`).join("\n")}` },
    ];
    let parsed = null;
    if (a.deps?.mock) {
      const m = a.deps.mock.next ? a.deps.mock : createMockModel(a.deps.mock);
      const r = m.next({ packet: { goal: "plan" } });
      parsed = r.ok ? r.call.args : null;
    } else {
      const chat = a.deps?.brainChat || brainChat;
      const r = await chat({ db: a.db, userId: a.userId, slot, messages, opts: { temperature: 0, maxTokens: 900, format: planSchema(candidateIds) } });
      try { parsed = JSON.parse(String(r?.text || "")); } catch { parsed = null; }
    }
    const raw = Array.isArray(parsed?.steps) ? parsed.steps : [];
    const planSteps = raw.map((s, i) => ({
      key: `s${i + 1}`, goal: String(s?.goal || ""), tool: s?.tool === "auto" || !s?.tool ? null : String(s.tool),
      args: null, expects: [{ kind: "ok" }],
      dependsOn: Array.isArray(s?.after) ? s.after.map((n) => `s${n}`) : [], required: true,
    })).filter((s) => s.goal);
    const norm = normalizePlan(planSteps, { candidateIds });
    if (norm.ok && norm.steps.length === raw.length) return { ok: true, source: "model", steps: norm.steps };
    return { ...single(goal), reason: norm.reason || "invalid_step" };
  } catch { /* fall through to the single-step plan */ }

  return single(goal);
}

/** Store a plan: bind dependencies and argument references to the same durable ids. */
export function materializePlan(db, runId, planVersion, planSteps) {
  // A step may carry a pre-assigned id (the desk fixture rewrites $ref heads to it).
  const idByKey = new Map(planSteps.map((s) => [s.key, s.id || newStepId()]));
  return insertSteps(db, runId, planVersion, planSteps.map((s) => ({
    id: idByKey.get(s.key), goal: s.goal, tool: s.tool, args: remapRefs(s.args, idByKey), expects: s.expects,
    dependsOn: (s.dependsOn || []).map((k) => idByKey.get(k) || k), required: s.required,
  })));
}
