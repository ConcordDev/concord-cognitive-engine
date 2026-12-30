// The only way a cockpit run executes a tool (CKPT-09).
import { executeToolCall } from "../chat-agent.js";
import { withJob } from "../loop-job-tracker.js";
import { scrubUserFacingToolNames } from "../chat/tool-turn-reply.js";
import { classifyFailure } from "./failure-taxonomy.js";
import { getToolSpec, effectiveSpec, parseLensToolId } from "./tool-spec.js";
import { claimEffect, completeEffect, failEffect, markEffectUnknown } from "./idempotency.js";
import { recordToolDispatch, recordToolOutcome } from "../marathon-tick-durability.js";
import { updateStep, getApprovals, listSteps } from "./run-store.js";
import { annotateOutcome } from "../tool-actions/outcome.js";
import { classifyToolAccess } from "../tool-actions/containment.js";
import { needsConfirm } from "./confirm.js";
import { recordToolOutcomeEvent } from "./telemetry.js";
import { deskSlowThisCall } from "./desk-fixture.js";
import { isLaneTool, LANE_SURFACE } from "../concord-code/lane-tool-specs.js";
import { runLaneTool } from "../concord-code/lane-tools.js";

/** Turn a cockpit call into an executeToolCall call. */
export function toAgentCall(call, key = null) {
  const lens = parseLensToolId(call.tool);
  if (lens) {
    return { tool: "run_lens_action", params: { domain: lens.domain, action: lens.action, params: call.args || {}, ...(key ? { idempotency_key: key } : {}) } };
  }
  return { tool: call.tool, params: { ...(call.args || {}), ...(key && call.tool === "run_lens_action" ? { idempotency_key: key } : {}) } };
}

/** Build the production exec for a user. */
export function makeExec({ db, userId, sessionId, runMacro, lensActions, surface, runId = null }) {
  const role = (() => {
    try { return db.prepare("SELECT role FROM users WHERE id = ?").get(userId)?.role || "member"; } catch { return "member"; }
  })();
  // `internal` is always false for runs: a run never bypasses the council gate, whatever the role.
  const ctx = {
    db, userPrompt: "", surface,
    // A run's tools never start another run (start_long_task checks this).
    cockpitRunId: runId || "cockpit",
    actor: { userId, id: userId, sessionId: sessionId || null, role, internal: false },
    reqMeta: { sessionId: sessionId || null },
    log: () => {},
  };
  // Only the cockpit executor may set cockpitApproved, and only after a stored person-approval matched.
  return async (agentCall, opts = {}) => {
    // A Concord Code lane run's own tools read its ticket's project and record a proposed edit.
    if (surface === LANE_SURFACE && isLaneTool(agentCall?.tool)) return runLaneTool(db, { userId, runId, tool: agentCall.tool, params: agentCall.params || {} });
    return executeToolCall(opts.approved ? { ...ctx, cockpitApproved: true } : ctx, runMacro, lensActions, agentCall);
  };
}

/**
 * @param {{ db: object, run: object, step: object, call: {tool:string,args:object},
 *           deps: { exec: Function, now?: () => number, getSpec?: Function } }} a
 */
export async function runTool(a) {
  // Concord Code (CC-PL-07): a code_ticket run only runs what its tier policy allows, on paths outside the
  // deny list. The gate is injected; a code_ticket run without one fails closed. Checked before the spec
  // lookup, so a tool that is not even registered is still refused as disabled, not unknown.
  if (a.deps.tierGate || a.run?.surface === "code_ticket") {
    const g = typeof a.deps.tierGate === "function" ? a.deps.tierGate(a.call) : { ok: false, errorClass: "disabled_tool", error: "This step has no tier policy, so it was not run." };
    if (!g?.ok) {
      return { ok: false, tool: a.call.tool, result: null, errorClass: g?.errorClass || "disabled_tool", error: g?.error || "Not allowed.", retryHint: null, artifacts: [], latencyMs: 0, provider: null, model: null, raw: null };
    }
  }
  const now = a.deps.now || (() => Date.now());
  const getSpec = a.deps.getSpec || ((id) => getToolSpec(id, { lensActions: a.deps.lensActions, surface: a.run?.surface }));
  const spec = getSpec(a.call.tool);
  if (!spec) {
    return { ok: false, tool: a.call.tool, result: null, errorClass: "unknown_tool", error: "That step needs something that is not available.", retryHint: null, artifacts: [], latencyMs: 0, provider: null, model: null, raw: null };
  }
  const t0 = now();
  const wall = Math.min(spec.timeoutMs, a.run?.budget?.stepWallMs ?? spec.timeoutMs);
  const eff = effectiveSpec(a.call, { lensActions: a.deps.lensActions, surface: a.run?.surface }) || spec;
  // Only write/high calls claim effects and persist args. Compute is not a write (same split as the confirm gate below).
  const writes = eff.risk === "write" || eff.risk === "high";
  // Containment for unattended runs: web-reading and memory-reading
  // never share one background agent, so fetched content cannot reach
  // the person's saved knowledge through it. Attended runs keep both;
  // the person is present and the confirm flow gates acting tools.
  const access = classifyToolAccess(a.call.tool, eff);
  if (a.run?.budget?.unattended === true && (access === "web_read" || access === "memory_read")) {
    const other = access === "web_read" ? "memory_read" : "web_read";
    let conflict = false;
    try {
      // A prior reading step conflicts whatever its outcome: a failed
      // or cancelled fetch may already have brought the other kind of
      // content into this run. Only steps before this one count — a
      // planned later step has read nothing yet and is gated when it runs.
      conflict = listSteps(a.db, a.run.id).some((s) => s.id !== a.step.id && s.tool
        && (s.seq == null || a.step.seq == null || s.seq < a.step.seq)
        && ["done", "running", "verifying", "failed", "cancelled", "skipped"].includes(s.status)
        && classifyToolAccess(s.tool, getSpec(s.tool)) === other);
    } catch { /* no step store: the menu and agent-set checks still apply */ }
    if (conflict) {
      return annotateOutcome({ ok: false, tool: a.call.tool, result: null, errorClass: "scope_denied", error: "This run already used the other kind of reading, so this step was not run.", retryHint: null, artifacts: [], latencyMs: 0, provider: null, model: null, raw: null }, { risk: eff.risk });
    }
  }
  let r;
  let key = null;
  let logId = null;
  // Defence in depth: a write or high-risk call without a matching stored approval never runs.
  if (eff.risk === "write" || eff.risk === "high") {
    const gate = needsConfirm({ run: a.run, step: a.step, call: a.call, spec: eff, approvals: getApprovals(a.run) });
    if (gate.needed) {
      return annotateOutcome({ ok: false, tool: a.call.tool, result: null, errorClass: "needs_confirm", error: "This step needs your approval.", retryHint: null, artifacts: [], latencyMs: 0, provider: null, model: null }, { risk: eff.risk });
    }
  }
  if (writes) {
    const claim = claimEffect(a.db, { runId: a.run.id, stepId: a.step.id, tool: a.call.tool, args: a.call.args });
    if (claim.state === "replay") return annotateOutcome({ ...claim.result, replayed: true }, { risk: eff.risk });
    if (claim.state === "error") {
      return { ok: false, tool: a.call.tool, result: null, errorClass: "tool_error", error: "Could not record this step, so it was not run.", retryHint: null, artifacts: [], latencyMs: 0, provider: null, model: null };
    }
    if (claim.state === "in_flight") {
      return { ok: false, tool: a.call.tool, result: null, errorClass: "in_flight", error: "This step may already be running.", retryHint: null, artifacts: [], latencyMs: 0, provider: null, model: null };
    }
    key = claim.key;
    logId = recordToolDispatch(a.db, a.run.id, a.step.seq, a.call.tool, a.call.args);
    updateStep(a.db, a.step.id, { idempotencyKey: key, tool: a.call.tool, args: a.call.args, fallbackTool: null });
  }
  let timer;
  try {
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve({ ok: false, reason: "timeout", error: "This step ran out of time." }), wall);
      // Deliberately NOT unref'd: the finally block clears it, and an unref'd timer lets the event loop
      // drain while a never-answering tool is awaited, which aborts the run instead of timing the step out.
    });
    // Desk seam (refused in production): the first call of this tool in this run never answers in time.
    const slow = deskSlowThisCall(a.run.id, a.call.tool);
    r = await Promise.race([
      slow ? new Promise(() => {}) : withJob(`cockpit:${a.call.tool}`, () => a.deps.exec(toAgentCall(a.call, key), { approved: eff.risk === "high" })),
      timeout,
    ]);
  } catch (e) {
    r = { ok: false, reason: "handler_threw", error: String(e?.message || e) };
  } finally {
    clearTimeout(timer);
  }
  if (!r || typeof r !== "object") r = { ok: false, error: "empty result" };
  try {
    recordToolOutcomeEvent(a.db, {
      userId: a.run.userId, sessionId: a.run.chatSessionId, surface: a.run.surface,
      call: { tool: a.call.tool, params: a.call.args }, result: r,
    });
  } catch { /* telemetry never blocks */ }
  // Keep the calculation fields at their original paths for $refs, but don't
  // discard the verdict and evidence when the raw tool envelope goes away.
  const payload = a.call.tool === "run_recipe" && r.receipt
    ? { ...r.result, recipe: r.recipe, passed: r.passed, verified: r.verified, note: r.note, receipt: r.receipt }
    : r.result ?? r;
  const out = annotateOutcome({
    ok: !!r.ok,
    tool: a.call.tool,
    result: r.ok ? payload : null,
    errorClass: r.ok ? null : classifyFailure(r).class,
    error: r.ok ? null : scrubUserFacingToolNames(String(r.error || r.reason || "failed")),
    retryHint: r.retryHint || null,
    artifacts: r.artifacts || (r.artifact ? [r.artifact] : []),
    latencyMs: now() - t0,
    provider: null,
    model: null,
    raw: r,
  }, { risk: eff.risk });
  if (key) {
    const stored = { ok: out.ok, tool: out.tool, result: out.result, errorClass: out.errorClass, error: out.error, retryHint: out.retryHint, artifacts: [], latencyMs: out.latencyMs, provider: null, model: null };
    if (out.ok) {
      completeEffect(a.db, key, stored);
      recordToolOutcome(a.db, logId, "completed", out.result);
    } else if (out.errorClass === "timeout") {
      // The write may have landed: leave the claim as unknown and the dispatch row as dispatched.
      markEffectUnknown(a.db, key);
    } else {
      failEffect(a.db, key);
      recordToolOutcome(a.db, logId, "failed", out.error);
    }
  }
  return out;
}
