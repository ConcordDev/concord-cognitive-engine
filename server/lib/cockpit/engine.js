// The run state machine (CKPT-09). Orchestration is deterministic: the next
// action comes only from the rows in cockpit_runs / cockpit_steps. Model calls
// and tool calls are the only non-deterministic activities, and each one is
// written to the store before the cursor moves.
import { randomUUID } from "node:crypto";
import { canonicalJson } from "../receipts/attest.js";
import { verifyStep } from "./verifier.js";
import { recipeForGoal } from "../chat/tool-recipes/index.js";
import { acquireLease, renewLease, releaseLease, getRun, listSteps, updateRun, updateStep, addUsage, getApprovals } from "./run-store.js";
import { getToolSpec } from "./tool-spec.js";
import { validateAndRepair } from "./validate-repair.js";
import { buildToolMenu } from "./tool-menu.js";
import { buildContextPacket } from "./context-packet.js";
import { requestStepCall } from "./step-llm.js";
import { summarizeResult } from "./result-summary.js";
import { nextAction } from "./retry-policy.js";
import { recoveryTool } from "./planner.js";
import { cockpitFlag } from "./flags.js";
import { runTool } from "./executor.js";
import { getEffect, failEffect } from "./idempotency.js";
import { needsConfirm, buildConfirmCard } from "./confirm.js";
import { checkBudget, retryAfterSec } from "./budget.js";
import { makeStepReceipt } from "./receipts.js";
import { effectiveSpec } from "./tool-spec.js";
import { laneStepCall } from "../concord-code/lane-step.js";
import { LANE_SURFACE } from "../concord-code/lane-tool-specs.js";

// CKPT-20: a finished long_task run posts its result back to the thread. Never throws, never blocks the tick.
function notifyTerminal(db, runId) {
  try {
    const run = getRun(db, runId);
    if (!run || run.surface !== "long_task") return;
    void import("./long-task-bridge.js").then((m) => m.deliverRunResult(db, run, listSteps(db, runId))).catch(() => {});
  } catch { /* delivery is best-effort */ }
}

const TERMINAL_RUN = new Set(["done", "failed", "cancelled"]);
const TERMINAL_STEP = new Set(["done", "skipped", "failed"]);
const REASK_CLASSES = new Set(["bad_args", "verify_failed", "fake_success", "looped", "not_found", "unknown_tool"]);

export const NEXT_PROFILE = Object.freeze({ "local-2b": "local-9b", "local-9b": "local-30b" });
export const nextProfile = (p) => NEXT_PROFILE[p] || p;

export function runProgress(steps) {
  const c = { done: 0, total: steps.length, failed: 0, skipped: 0 };
  for (const s of steps) {
    if (s.status === "done") c.done += 1;
    else if (s.status === "failed") c.failed += 1;
    else if (s.status === "skipped") c.skipped += 1;
  }
  return c;
}

function walkPath(obj, path) {
  let cur = obj;
  for (const part of String(path).split(".").filter(Boolean)) {
    if (cur === null || typeof cur !== "object" || !Object.hasOwn(cur, part)) return undefined;
    cur = cur[part];
  }
  return cur;
}

/** Resolve {"$ref":"stp_x.result.a.b"} and {"$ref":"stp_x.values.key"} against done steps. */
export function resolveRefs(args, steps, unresolved = []) {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const resolve = (v) => {
    if (Array.isArray(v)) return v.map(resolve);
    if (v && typeof v === "object") {
      const keys = Object.keys(v);
      if (keys.length === 1 && keys[0] === "$ref" && typeof v.$ref === "string") {
        const m = /^([^.]+)\.(result|values)(?:\.([^.]+(?:\.[^.]+)*))?$/.exec(v.$ref);
        const st = m && byId.get(m[1]);
        if (st?.status === "done") {
          const root = m[2] === "result" ? st.result : st.resultSummary?.values;
          const value = m[3] ? walkPath(root, m[3]) : root;
          if (value !== undefined) return value;
        }
        unresolved.push(v.$ref);
        return undefined;
      }
      const out = {};
      for (const [k, val] of Object.entries(v)) {
        const r = resolve(val);
        if (r !== undefined) out[k] = r;
      }
      return out;
    }
    return v;
  };
  return args === null || args === undefined ? args : resolve(args);
}

/**
 * Advance a run by at most one step.
 * @returns {Promise<{ ok: boolean, status: string, advanced: boolean, reason?: string }>}
 */
export async function tickRun(a) {
  const { db, runId } = a;
  // Two concurrent requests from the same process share a driver name.
  const owner = `${a.owner}:${randomUUID()}`;
  const deps = a.deps || {};
  const nowMs = () => (deps.now ? deps.now() : Date.now());
  const nowSec = () => Math.floor(nowMs() / 1000);
  const sleep = deps.sleep || ((ms) => new Promise((r) => { setTimeout(r, ms); }));
  const emit = (e) => { try { (deps.emit || (() => {}))(e); } catch { /* listeners never break a run */ } };
  const stepCall = deps.stepCall || requestStepCall;
  const verify = deps.verify || verifyStep;
  // `run` is read when getSpec is called, so a code_ticket run sees its lane tools (lane-tool-specs.js).
  const getSpec = (id) => getToolSpec(id, { lensActions: deps.lensActions, surface: run?.surface });

  let run = getRun(db, runId);
  if (!run) return { ok: false, status: "not_found", advanced: false, reason: "not_found" };
  const allowed = Array.isArray(run.budget?.allowTools) ? new Set(run.budget.allowTools) : null;
  if (TERMINAL_RUN.has(run.status) || run.status === "awaiting_confirm") return { ok: true, status: run.status, advanced: false };
  if (run.status === "paused" && (run.resumeAt === null || run.resumeAt === undefined || run.resumeAt > nowSec())) {
    return { ok: true, status: run.status, advanced: false };
  }
  const leaseSec = 90;
  if (!acquireLease(db, runId, owner, leaseSec, nowSec())) return { ok: true, status: run.status, advanced: false, reason: "leased" };
  const heartbeat = setInterval(() => {
    try {
      if (!renewLease(db, runId, owner, leaseSec, nowSec())) clearInterval(heartbeat);
    } catch (err) {
      console.warn("[cockpit] lease renewal failed", runId, err.code || err.name);
    }
  }, leaseSec * 1000 / 3);
  heartbeat.unref?.();

  const interrupted = () => {
    const current = getRun(db, runId);
    if (!current) return { ok: false, status: "not_found", advanced: false };
    if (current.leaseOwner !== owner) return { ok: true, status: current.status, advanced: false, reason: "lease_lost" };
    if (current.status === "paused" || TERMINAL_RUN.has(current.status)) return { ok: true, status: current.status, advanced: false };
    return null;
  };
  try {
    if (run.status === "planned" || run.status === "paused") {
      updateRun(db, runId, { status: "running", statusReason: null, resumeAt: null });
      run = getRun(db, runId);
      emit({ type: "cockpit:run", runId, status: "running" });
    }
    let steps = listSteps(db, runId);
    const budget = checkBudget(run, steps, nowMs());
    if (!budget.ok && steps.some((s) => !TERMINAL_STEP.has(s.status))) {
      const reason = `budget:${budget.reason}`;
      updateRun(db, runId, { status: "paused", statusReason: reason, resumeAt: null });
      emit({ type: "cockpit:run", runId, status: "paused", reason });
      return { ok: true, status: "paused", advanced: false, reason };
    }

    const byId = new Map(steps.map((s) => [s.id, s]));
    let step = null;
    for (const s of steps) {
      if (TERMINAL_STEP.has(s.status)) continue;
      const depStates = s.dependsOn.map((id) => byId.get(id)?.status);
      if (depStates.some((st) => !st || st === "failed" || st === "skipped")) {
        updateStep(db, s.id, { status: "skipped", errorClass: "dependency_failed", finishedAt: nowSec() });
        emit({ type: "cockpit:step", runId, seq: s.seq, total: steps.length, status: "skipped", label: s.goal });
        return { ok: true, status: "running", advanced: true };
      }
      if (depStates.every((st) => st === "done")) { step = s; break; }
    }
    if (!step) {
      const required = steps.filter((s) => s.required);
      if (steps.length && steps.every((s) => TERMINAL_STEP.has(s.status)) && required.every((s) => s.status === "done")) {
        updateRun(db, runId, { status: "done", finishedAt: nowSec() });
        emit({ type: "cockpit:run", runId, status: "done", ...runProgress(steps) });
        notifyTerminal(db, runId);
        return { ok: true, status: "done", advanced: false };
      }
      updateRun(db, runId, { status: "failed", statusReason: "required_step_failed", finishedAt: nowSec() });
      emit({ type: "cockpit:run", runId, status: "failed", ...runProgress(steps) });
      notifyTerminal(db, runId);
      return { ok: true, status: "failed", advanced: false, reason: "required_step_failed" };
    }

    updateRun(db, runId, { cursor: step.seq });
    let attempt = step.attempts;
    if (step.status === "pending" || step.status === "ready") {
      attempt = step.attempts + 1;
      updateStep(db, step.id, { status: "running", startedAt: nowSec(), attempts: attempt });
    }
    // Resume branch: the step was `running` when loaded, so a previous process died or timed out.
    let resumed = null;
    if ((step.status === "running" || step.status === "verifying") && step.idempotencyKey) {
      const eff = getEffect(db, step.idempotencyKey);
      if (eff?.status === "completed" && eff.result) {
        resumed = eff;
      } else if (eff && (eff.status === "claimed" || eff.status === "unknown")) {
        const sp = effectiveSpec({ tool: eff.tool, args: step.args || {} }, { lensActions: deps.lensActions });
        if (sp?.idempotent === true) {
          failEffect(db, step.idempotencyKey);
        } else {
          updateStep(db, step.id, { status: "awaiting_confirm", errorClass: "in_flight", errorText: "This step may already have happened." });
          updateRun(db, runId, { status: "awaiting_confirm", statusReason: "maybe_done" });
          emit({ type: "cockpit:confirm", runId, stepId: step.id, kind: "maybe_done", label: step.goal, message: "This step may already have happened." });
          return { ok: true, status: "awaiting_confirm", advanced: false };
        }
      }
    }
    const total = steps.length;
    const tried = step.repairs.filter((r) => r.kind === "tried").map((r) => r.tool);
    const repairs = [...step.repairs];
    const prior = steps.filter((s) => s.status === "done" && step.dependsOn.includes(s.id))
      .map((s) => ({ values: s.resultSummary?.values || {} }));

    let lastRaw = null;
    const failStep = async (errorClass, errorText, failedTool) => {
      const stop = interrupted();
      if (stop) {
        if (stop.status === "paused" && !stop.reason) {
          updateStep(db, step.id, { status: step.required ? "failed" : "skipped", errorClass, errorText, finishedAt: nowSec() });
        }
        return stop;
      }
      const spec = failedTool ? getSpec(failedTool) : (step.tool ? getSpec(step.tool) : null);
      let action = nextAction({ errorClass, attempt, required: step.required, spec, triedTools: [...tried, ...(failedTool ? [failedTool] : [])] });
      // A write may have partly happened: never re-run a non-idempotent tool in place.
      if (action.kind === "retry" && spec && spec.idempotent === false) action = step.required ? { kind: "ask_user" } : { kind: "skip" };
      if (action.kind === "fallback_tool" && allowed && !allowed.has(action.tool)) action = { kind: "ask_user" };
      if (cockpitFlag("ADAPTIVE") && run.surface !== LANE_SURFACE && !step.idempotencyKey
        && action.kind === "ask_user" && failedTool && !repairs.some((r) => r.kind === "replan")
        && ["disabled_tool", "unsupported_input", "not_found", "external", "tool_error"].includes(errorClass)) {
        const alternate = await recoveryTool({ run, step, failedTool, tried, lensActions: deps.lensActions });
        const stopped = interrupted();
        if (stopped) return stopped;
        if (alternate) {
          repairs.push({ kind: "replan", from: failedTool, to: alternate, errorClass });
          action = { kind: "fallback_tool", tool: alternate };
        }
      }
      if (step.idempotencyKey || (failedTool && ["verify_failed", "fake_success"].includes(errorClass) && !spec?.idempotent)) {
        if (action.kind !== "stop_run") action = { kind: "ask_user" };
      }
      // A failed optional step is skipped, not escalated (its permission problems still reach the person).
      if (action.kind === "ask_user" && !step.required && errorClass !== "scope_denied") action = { kind: "skip" };
      // A Concord Code lane has no person watching the run: a step that would wait for one ends the run
      // instead, and the lane runtime records the failure and escalates the ticket (lanes.js reconcile).
      if (action.kind === "ask_user" && run.surface === LANE_SURFACE) action = { kind: "stop_run" };
      const base = { errorClass, errorText: errorText ? String(errorText).slice(0, 400) : null, repairs };
      switch (action.kind) {
        case "repair": case "reask": case "slot_change":
          // Fresh model call next tick: leftover failed args would re-validate and skip the model.
          updateStep(db, step.id, { status: "ready", args: null, ...base });
          if (action.kind === "slot_change") updateRun(db, runId, { modelProfile: nextProfile(run.modelProfile) });
          return { ok: true, status: "running", advanced: true };
        case "retry":
          updateStep(db, step.id, { status: "ready", ...base });
          if (action.delayMs) await sleep(action.delayMs);
          return { ok: true, status: "running", advanced: true };
        case "fallback_tool":
          if (failedTool) repairs.push({ kind: "tried", tool: failedTool });
          updateStep(db, step.id, { status: "ready", fallbackTool: action.tool, ...base });
          return { ok: true, status: "running", advanced: true };
        case "ask_user":
          updateStep(db, step.id, { status: "awaiting_confirm", ...base });
          updateRun(db, runId, { status: "awaiting_confirm", statusReason: "needs_help" });
          emit({ type: "cockpit:confirm", runId, stepId: step.id, kind: "help", label: step.goal, message: base.errorText });
          return { ok: true, status: "awaiting_confirm", advanced: false };
        case "pause":
          updateStep(db, step.id, { status: "ready", ...base });
          updateRun(db, runId, { status: "paused", statusReason: "rate_limited", resumeAt: nowSec() + retryAfterSec(lastRaw) });
          emit({ type: "cockpit:run", runId, status: "paused", reason: "rate_limited" });
          return { ok: true, status: "paused", advanced: false };
        case "skip":
          updateStep(db, step.id, { status: "skipped", finishedAt: nowSec(), ...base });
          emit({ type: "cockpit:step", runId, seq: step.seq, total, status: "skipped", label: step.goal });
          return { ok: true, status: "running", advanced: true };
        case "fail_step":
          updateStep(db, step.id, { status: "failed", finishedAt: nowSec(), ...base });
          return { ok: true, status: "running", advanced: true };
        case "stop_run":
        default:
          updateStep(db, step.id, { status: "failed", finishedAt: nowSec(), ...base });
          updateRun(db, runId, { status: "failed", statusReason: `hard_stop:${String(errorText || "").slice(0, 80)}`, finishedAt: nowSec() });
          emit({ type: "cockpit:run", runId, status: "failed", reason: "hard_stop" });
          notifyTerminal(db, runId);
          return { ok: true, status: "failed", advanced: false, reason: "hard_stop" };
      }
    };

    // 9. Build the call.
    const unresolved = [];
    const rawArgs = resolveRefs(step.args, steps, unresolved);
    if (!resumed && unresolved.length) {
      const status = step.required ? "failed" : "skipped";
      updateStep(db, step.id, { status, errorClass: "dependency_failed", errorText: `Unresolved input: ${unresolved[0]}`.slice(0, 400), finishedAt: nowSec() });
      emit({ type: "cockpit:step", runId, seq: step.seq, total, status, label: step.goal });
      return { ok: true, status: "running", advanced: true };
    }
    const userAnswer = rawArgs && typeof rawArgs === "object" ? rawArgs.__userAnswer : undefined;
    const args = rawArgs && typeof rawArgs === "object" && "__userAnswer" in rawArgs ? (({ __userAnswer, ...rest }) => rest)(rawArgs) : rawArgs;
    let call = null;
    let doneSummary = null;
    if (resumed) {
      call = { tool: resumed.tool, args: step.args || {} };
    } else if (step.tool && userAnswer === undefined && !step.fallbackTool && step.tool !== "answer" && !(run.surface === LANE_SURFACE && step.args == null)) {
      // (A lane step planned with no args is written by the lane, never filled from earlier values.)
      // "answer" is a pseudo-tool (CC-PRE-06): never validated or executed as a
      // real tool — it falls through to the model call below, which fills its text.
      const vr = validateAndRepair({ tool: step.tool, args: args || {} }, { menuIds: [step.tool], getSpec, prior });
      if (vr.ok) { call = vr.call; repairs.push(...vr.repairs); }
    }
    if (!call && !resumed) {
      const replan = repairs.find((r) => r.kind === "replan" && r.to === step.fallbackTool);
      const forced = replan?.to || (step.tool && !step.fallbackTool ? step.tool : null);
      const exclude = tried.filter((t) => t !== forced);
      const { menu } = await buildToolMenu({
        goal: step.goal, runGoal: run.goal, declaredTool: step.fallbackTool || step.tool, lensContext: run.lensContext,
        profile: run.modelProfile, lensActions: deps.lensActions, exclude, surface: run.surface, allowTools: run.budget?.allowTools, unattended: run.budget?.unattended === true,
      });
      const packet = await buildContextPacket({
        run, step, priorSteps: steps, menu, profile: run.modelProfile, userId: run.userId, deps: { recall: deps.recall, exec: deps.exec, lensActions: deps.lensActions },
        constraints: userAnswer ? [
          `User said: ${String(userAnswer).slice(0, 300)}`,
          ...(step.tool === "run_recipe" && args?.inputs ? [`Keep supplied inputs unless corrected: ${JSON.stringify(args.inputs).slice(0, 500)}`] : []),
        ] : replan ? [`${replan.from} failed (${replan.errorClass}). Bind ${replan.to} from the original goal and evidence.`] : [],
      });
      try { deps.onPacket?.(packet); } catch { /* test hook only */ }
      const beforeModel = interrupted();
      if (beforeModel) return beforeModel;
      const reask = REASK_CLASSES.has(step.errorClass) ? step.errorText : null;
      const discovery = step.dependsOn.length === 1 ? byId.get(step.dependsOn[0]) : null;
      const recipeId = forced === "run_recipe" && discovery?.tool === "list_recipes"
        ? recipeForGoal(discovery.args?.query) : null;
      // A lane step writes a fix from whole files, so it has its own call (concord-code/lane-step.js).
      const r = run.surface === LANE_SURFACE && !deps.stepCall
        ? await laneStepCall({ db, userId: run.userId, run, step, reask, deps: deps.lane })
        : await stepCall({ db, userId: run.userId, profile: run.modelProfile, packet, forcedTool: forced, reask, recipeId });
      addUsage(db, runId, { modelCalls: r.modelCalls || 0, tokensIn: r.tokensIn || 0, tokensOut: r.tokensOut || 0,
        estimatedUsd: r.estimatedUsd || 0, pricedCalls: r.pricedCalls || 0 });
      const afterModel = interrupted();
      if (afterModel) return afterModel;
      if (!r.ok) return failStep(r.errorClass || "model_malformed", r.raw || "The model gave no usable answer.", null);
      if (r.call.tool === "ask_user") {
        updateStep(db, step.id, { status: "awaiting_confirm", errorText: String(r.call.args?.question || "").slice(0, 400), repairs });
        updateRun(db, runId, { status: "awaiting_confirm", statusReason: "question" });
        emit({ type: "cockpit:confirm", runId, stepId: step.id, kind: "question", label: step.goal, message: String(r.call.args?.question || "") });
        return { ok: true, status: "awaiting_confirm", advanced: false };
      }
      // A lane's "no patch" is a real answer: it ends the run with the reason (concord-code/lane-step.js).
      if (forced && forced !== "answer" && run.surface !== LANE_SURFACE && ["done", "answer"].includes(r.call.tool)) {
        return failStep("bad_args", `This step requires ${forced}, not a written reply.`, null);
      }
      if (r.call.tool === "done") {
        doneSummary = { ok: true, result: { summary: r.call.args?.summary || "" } };
      } else if (r.call.tool === "answer") {
        // A written reply IS the step's result: it completes like "done",
        // carrying the reply text, and never reaches the confirmation gate.
        const text = String(r.call.args?.text ?? r.call.args?.summary ?? "").slice(0, 4000);
        doneSummary = { ok: true, result: { summary: text, answer: text } };
      } else {
        const bound = resolveRefs(r.call.args, steps, unresolved);
        if (replan && r.call.tool !== forced) return failStep("bad_args", `Use ${forced}.`, null);
        if (unresolved.length) return failStep("bad_args", `Unresolved input: ${unresolved[0]}`, null);
        if (recipeId && (r.call.tool !== "run_recipe" || bound?.recipe !== recipeId)) {
          return failStep("bad_args", `Use the selected recipe: ${recipeId}.`, null);
        }
        const vr = validateAndRepair({ ...r.call, args: bound }, { menuIds: menu.map((m) => m.id), getSpec, prior });
        repairs.push(...vr.repairs);
        if (!vr.ok) return failStep("bad_args", vr.reask, null);
        call = vr.call;
      }
    }

    // Confirmation gate: write and high-risk calls wait for the person.
    if (call && !resumed && !doneSummary) {
      if (allowed && !allowed.has(call.tool)) {
        return failStep("hard_stop", "This tool is outside the agent's tool list.", call.tool);
      }
      const eff = effectiveSpec(call, { lensActions: deps.lensActions, surface: run.surface });
      if (eff) {
        const gate = needsConfirm({ run, step, call, spec: eff, approvals: getApprovals(run) });
        if (gate.needed) {
          updateStep(db, step.id, { status: "awaiting_confirm", args: call.args, tool: call.tool, fallbackTool: null, repairs });
          updateRun(db, runId, { status: "awaiting_confirm", statusReason: "confirm" });
          emit({ type: "cockpit:confirm", runId, ...buildConfirmCard({ step, call, spec: eff }) });
          return { ok: true, status: "awaiting_confirm", advanced: false };
        }
      }
    }

    let res;
    if (resumed) {
      res = { ...resumed.result, ok: true, replayed: true };
    } else if (doneSummary) {
      res = { ok: true, tool: "done", result: doneSummary.result, errorClass: null, error: null, retryHint: null, artifacts: [], latencyMs: 0, provider: null, model: null };
    } else {
      // 13. Loop guard.
      const sig = `${step.id}|${call.tool}|${canonicalJson(call.args)}`;
      const seen = repairs.filter((r) => r.kind === "signature").map((r) => r.sig);
      if (seen.filter((x) => x === sig).length >= 2) {
        return failStep("looped", "The same call was about to run a third time.", call.tool);
      }
      repairs.push({ kind: "signature", sig });
      while (repairs.filter((r) => r.kind === "signature").length > 3) {
        repairs.splice(repairs.findIndex((r) => r.kind === "signature"), 1);
      }
      updateStep(db, step.id, { repairs });
      // 10. Execute.
      res = await runTool({ db, run, step, call, deps: { ...deps, getSpec } });
      addUsage(db, runId, { toolCalls: 1 });
      if (!res.ok && call.tool === "run_recipe" && (res.raw?.missing?.length || res.raw?.invalid?.length)) {
        const stop = interrupted();
        if (stop) return stop;
        updateStep(db, step.id, { tool: call.tool, args: call.args, fallbackTool: null });
        return failStep("needs_confirm", res.error, call.tool);
      }
      if (!res.ok) {
        lastRaw = res.raw;
        // Hold the lease through asynchronous recovery selection.
        return await failStep(res.errorClass || "tool_error", res.error, call.tool);
      }
    }

    // 11. Verify.
    const afterTool = interrupted();
    if (afterTool && (afterTool.status !== "paused" || afterTool.reason)) return afterTool;
    const summary = summarizeResult(res.result, { tool: call?.tool || "done" });
    updateStep(db, step.id, { status: "verifying", result: res.result, resultSummary: summary, repairs });
    if (!afterTool) updateRun(db, runId, { status: "verifying" });
    const stepNow = { ...step, status: "verifying", result: res.result, resultSummary: summary };
    const v = await verify({ db, run, step: stepNow, call, result: res });
    const afterVerify = interrupted();
    if (afterVerify && (afterVerify.status !== "paused" || afterVerify.reason)) return afterVerify;
    // A pause the person asked for while this step ran must survive: only leave `verifying`.
    const backToRunning = () => { if (getRun(db, runId)?.status === "verifying") updateRun(db, runId, { status: "running" }); };
    if (v.pass) {
      let receipt = null;
      try { receipt = makeStepReceipt({ run, step: stepNow, call, result: res, checks: v.checks }); } catch { receipt = null; }
      updateStep(db, step.id, { status: "done", finishedAt: nowSec(), errorClass: null, errorText: null,
        ...(call ? { tool: call.tool, fallbackTool: null } : {}), ...(receipt ? { receipt } : {}) });
      backToRunning();
      emit({ type: "cockpit:step", runId, seq: step.seq, total, status: "done", outcome: "done", label: getSpec(call?.tool)?.title || step.goal, receiptId: receipt ? step.id : null });
      if (afterVerify) return afterVerify;
      return { ok: true, status: "running", advanced: true };
    }
    backToRunning();
    if (v.checks?.some((c) => c.kind === "recipe_checks" && !c.pass)) {
      // A failed design is evidence, not an invitation to change the user's inputs.
      const status = step.required ? "failed" : "skipped";
      updateStep(db, step.id, { status, errorClass: "verify_failed", errorText: res.result.note, finishedAt: nowSec() });
      emit({ type: "cockpit:step", runId, seq: step.seq, total, status, label: step.goal });
      return { ok: true, status: "running", advanced: true };
    }
    const failed = (v.checks || []).filter((c) => c.pass === false).map((c) => c.kind).join(", ");
    return failStep(v.errorClass || "verify_failed", `The result failed these checks: ${failed || "unknown"}.`, call?.tool || null);
  } finally {
    clearInterval(heartbeat);
    releaseLease(db, runId, owner);
  }
}

/** Tick until the run stops moving or the deadline passes. */
export async function driveRun(a) {
  const maxTicks = a.maxTicks ?? 50;
  let last = { ok: true, status: "planned", advanced: false };
  for (let i = 0; i < maxTicks; i++) {
    if (a.deadlineMs && Date.now() >= a.deadlineMs) break;
    last = await tickRun(a);
    if (!last.advanced) break;
    await new Promise((r) => { setImmediate(r); });
  }
  return last;
}
