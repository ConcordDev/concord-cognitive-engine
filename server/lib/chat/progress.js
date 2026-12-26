// server/lib/chat/progress.js
//
// Real progress for a streaming chat turn. /api/chat/stream sets
// ctx.chatProgress to an SSE writer; chat.respond calls it at actual steps
// (brain call started, each tool started/finished, answer being written).
// Nothing here is a guess: no step, no event. A step that runs long is reported
// again with the time it has really taken. Without a writer (JSON turns, tests)
// every call is a no-op.

import { withoutReasoning, stripReasoning } from "./chat-think.js";

const TOOL_LABELS = {
  web_search: "Searching the web",
  browse_url: "Reading the page",
  run_compute: "Running the calculation",
  conkay_design: "Sizing the design",
  conkay_build: "Planning the parts and running the checks",
  conkay_build_edit: "Changing the build and re-running the checks",
  conkay_build_make: "Working out how to make it",
  conkay_build_measured: "Comparing your measurement with the prediction",
  conkay_materials: "Checking your saved materials",
  conkay_build_size: "Sizing it with the solvers",
  conkay_build_uncertainty: "Sampling the scatter: every solver, a thousand times",
  conkay_solve: "Running the solver",
  conkay_compile_brief: "Compiling the design brief",
  dtu_search: "Searching your knowledge base",
  create_dtu: "Saving a DTU",
  run_lens_action: "Running a lens action",
  list_lens_actions: "Looking up lens actions",
  generate_image: "Generating the image",
  art_draw: "Drawing on the Art lens",
  generate_3d: "Generating the 3D model",
};

export function toolLabel(call) {
  const base = TOOL_LABELS[call?.tool] || `Running ${String(call?.tool || "a tool").slice(0, 40)}`;
  const key = call?.tool === "run_compute" && typeof call?.params?.key === "string" ? ` (${call.params.key.slice(0, 60)})` : "";
  return base + key;
}

/** Emit one progress event; never throws, never blocks the turn. */
export function chatProgress(ctx, event) {
  try {
    if (typeof ctx?.chatProgress === "function") ctx.chatProgress({ at: Date.now(), ...event });
  } catch { /* decoration only */ }
}

export const STILL_WORKING_MS = 10_000;

/**
 * Report a long wait while it is still going on: every `everyMs`, the current
 * step and the seconds spent on it. `step(label)` starts the clock on a new step.
 */
export function stillWorking(ctx, label = "Thinking", everyMs = STILL_WORKING_MS) {
  if (typeof ctx?.chatProgress !== "function") return { step() {}, stop() {} };
  let now = label;
  let since = Date.now();
  const timer = setInterval(() => {
    const elapsedMs = Date.now() - since;
    chatProgress(ctx, { stage: "working", elapsedMs, label: `${now}, ${Math.round(elapsedMs / 1000)} seconds so far` });
  }, everyMs);
  timer.unref?.();
  return {
    step(next) { now = next; since = Date.now(); },
    stop() { clearInterval(timer); },
  };
}

/** Turns the agent loop's events into progress on the chat stream. */
export function agentProgress(ctx) {
  const w = stillWorking(ctx);
  return {
    stop: w.stop,
    onEvent(type, payload) {
      const tool = type === "tool_start" || type === "tool_call";
      if (type !== "turn_start" && !tool) return;
      const label = tool ? toolLabel(payload) : payload?.turn > 1 ? "Going over what came back" : "Thinking";
      if (type !== "tool_call") w.step(label);
      const status = type === "tool_start" ? "running" : payload?.ok === false ? "failed" : "done";
      chatProgress(ctx, tool ? { stage: "tool", tool: payload?.tool, status, label } : { stage: "thinking", label });
    },
  };
}

/** Run a tool call, reporting running -> done|failed around it. */
export async function withToolProgress(ctx, call, run) {
  const label = toolLabel(call);
  chatProgress(ctx, { stage: "tool", tool: call?.tool, status: "running", label });
  try {
    const r = await run();
    chatProgress(ctx, { stage: "tool", tool: call?.tool, status: r && r.ok === false ? "failed" : "done", label });
    return r;
  } catch (e) {
    chatProgress(ctx, { stage: "tool", tool: call?.tool, status: "failed", label });
    throw e;
  }
}

/**
 * Read an Ollama /api/chat response with stream:true. Each content delta goes
 * to onToken as it arrives; the return value has the same shape a stream:false
 * response would (message.content, done_reason, eval counts), so the caller's
 * existing handling is unchanged.
 */
export async function readOllamaChatStream(res, onToken) {
  const show = withoutReasoning(onToken);
  const decoder = new TextDecoder();
  let buf = "";
  let content = "";
  let last = {};
  const take = (line) => {
    if (!line.trim()) return;
    let j;
    try { j = JSON.parse(line); } catch { return; }
    const t = j?.message?.content;
    if (typeof t === "string" && t) {
      content += t;
      try { show(t); } catch { /* preview only */ }
    }
    if (j?.done) last = j;
  };
  for await (const part of res.body) {
    buf += decoder.decode(part, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) { take(buf.slice(0, nl)); buf = buf.slice(nl + 1); }
  }
  take(buf + decoder.decode());
  return { ...last, message: { role: "assistant", content: stripReasoning(content) } };
}
