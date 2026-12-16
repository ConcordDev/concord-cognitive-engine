// The model call for a Concord Code lane step (cockpit surface `code_ticket`).
//
// The generic cockpit step call (cockpit/step-llm.js) sends a small packet in
// which every earlier result is cut to 120 characters, with a 400-token answer.
// A lane cannot write a fix from that. This caller gives the model the ticket and
// the full text of the files the run read, and asks for one answer:
//   {"path": "...", "content": "<the whole new file>", "reason": "..."}  -> propose_patch
//   {"no_patch": "<why>"}                                               -> done, no patch
// "No patch" is a real answer: the run ends without a fix and the lane runtime
// records it with the model's reason. The ticket is retried once, and that retry
// is shown what the first attempt said; a second no-patch hands the ticket to a
// person with the reason (lanes.js). Nothing here writes a fix
// or runs code; the propose_patch tool records the proposal.

import { brainChat as defaultBrainChat } from "../byo-router.js";
import { laneContext, projectFiles, MAX_FILE_BYTES } from "./lane-tools.js";
import { listEvents } from "./ledger.js";
import { workspaceOf } from "./pin-sources.js";
import { deniedPath } from "./tier-policy.js";

// Which brain writes the fix at each tier (tier.js: CHEAP < MID < STRONG).
export const TIER_SLOT = Object.freeze({ CHEAP: "utility", MID: "subconscious", STRONG: "conscious" });
const PROMPT_BYTES = 120_000;
const MAX_TOKENS = 8000;

const SYSTEM = [
  "You fix one bug in a code project. You see the ticket and the full text of the files involved.",
  "Answer with ONE JSON object and nothing else:",
  '{"path": "<one of the files shown>", "content": "<the complete new text of that file>", "reason": "<one sentence>"}',
  'If you cannot write a correct fix from what you see, answer {"no_patch": "<why, one sentence>"}. Do not guess.',
  "Change only what the fix needs. Do not edit test files to make them pass.",
].join("\n");

/** What earlier lane runs on this ticket said when they gave no patch, since a person last reopened it. */
export function earlierNoPatch(events) {
  const said = [];
  for (const e of events) {
    const d = e.data || {};
    if (e.kind === "status" && d.to === "OPEN") said.length = 0;
    else if (e.kind === "failure" && d.run_reason === "done_without_patch") said.push(typeof d.lane_said === "string" && d.lane_said ? d.lane_said : "(it gave no reason)");
  }
  return said;
}

/**
 * Earlier fixes on this ticket that the project's test suite rejected on the
 * member's device, since a person last reopened it: the suite's reason, the
 * failing tests the device named, and the patch that failed (the lane's last
 * patch before that kickback). Oldest first.
 */
export function earlierSuiteFailures(events) {
  const out = [];
  let lastPatch = new Map();
  for (const e of events) {
    const d = e.data || {};
    if (e.kind === "status" && d.to === "OPEN") { out.length = 0; lastPatch = new Map(); continue; }
    if (e.kind === "lane_patch" && d.lane_patch && typeof d.lane_patch.path === "string") lastPatch.set(d.lane_patch.path, d.lane_patch);
    else if (e.kind === "kickback" && d.by === "batch-suite") {
      out.push({
        reason: typeof d.reason === "string" ? d.reason : "suite_failed",
        failures: Array.isArray(d.failures) ? d.failures : [],
        patches: [...lastPatch.values()].map((p) => ({ path: p.path, content: typeof p.content === "string" ? p.content : "" })),
      });
      lastPatch = new Map();
    }
  }
  return out;
}

/** The ticket and file text the model sees. Files over budget are named, not sent. */
export function lanePrompt(ticket, files, { earlier = [], suiteFailures = [] } = {}) {
  const lines = [`Ticket ${ticket.id}: ${ticket.title}`];
  for (const k of ["description", "repro", "expected", "actual"]) if (typeof ticket[k] === "string" && ticket[k]) lines.push(`${k}: ${ticket[k].slice(0, 2000)}`);
  if (Array.isArray(ticket.repro_steps) && ticket.repro_steps.length) lines.push(`repro steps: ${ticket.repro_steps.slice(0, 10).join(" / ").slice(0, 2000)}`);
  let used = lines.join("\n").length;
  const shown = [];
  for (const f of files) {
    const block = `\n--- FILE ${f.path} ---\n${f.content}\n--- END ${f.path} ---`;
    if (used + block.length > PROMPT_BYTES) { lines.push(`\n(${f.path} is not shown: over the size budget)`); continue; }
    lines.push(block); used += block.length; shown.push(f.path);
  }
  const sf = suiteFailures.at(-1);
  if (sf) {
    lines.push("", `Your earlier fix for this ticket was run against the project's tests on the member's device, and they failed (${sf.reason.replace(/^suite_failed: /, "")}).`);
    if (sf.failures.length) {
      lines.push("The failing tests, as the device reported them:");
      for (const f of sf.failures.slice(0, 10)) lines.push(`- ${String(f.name || "(unnamed test)").slice(0, 200)}: ${String(f.error || "").slice(0, 600)}`);
    } else {
      lines.push("The device did not name the failing tests.");
    }
    for (const p of sf.patches.slice(0, 3)) {
      const block = `\n--- YOUR EARLIER ${p.path} (failed the tests) ---\n${p.content}\n--- END ---`;
      if (used + block.length > PROMPT_BYTES) { lines.push(`(Your earlier ${p.path} is not shown: over the size budget.)`); continue; }
      lines.push(block); used += block.length;
    }
    lines.push(`This is try ${suiteFailures.length + 1}. Write a fix that makes these tests pass without breaking the ticket's fix. Do not edit test files. If you cannot, answer {"no_patch": "<why>"}.`);
  }
  if (earlier.length) {
    lines.push("", "An earlier attempt on this ticket gave no patch. It said:");
    for (const w of earlier.slice(-2)) lines.push(`- ${String(w).slice(0, 300)}`);
    lines.push('Look again with that in mind. If you still cannot write a correct fix, answer {"no_patch": "<why>"}.');
  }
  return { text: lines.join("\n"), shown };
}

/** The first JSON object in a reply, tolerating a ```json fence. */
export function parseLaneReply(text) {
  const t = String(text || "").trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(t);
  const body = fenced ? fenced[1] : t;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try { const v = JSON.parse(body.slice(start, end + 1)); return v && typeof v === "object" ? v : null; } catch { return null; }
}

/**
 * Same contract as cockpit/step-llm.js requestStepCall:
 * returns { ok:true, call:{tool,args}, modelCalls, tokensIn, tokensOut } or { ok:false, errorClass, raw, ... }.
 * @param {{ db:object, userId:string, run:object, step:object, reask?:string|null, deps?:{brainChat?:Function, state?:object} }} a
 */
export async function laneStepCall(a) {
  const acc = { modelCalls: 0, tokensIn: 0, tokensOut: 0 };
  const fail = (errorClass, raw) => ({ ok: false, errorClass, raw: raw == null ? null : String(raw).slice(0, 400), ...acc });
  const c = laneContext(a.db, { runId: a.run?.id, userId: a.userId });
  if (!c.ok) return { ok: true, call: { tool: "done", args: { summary: `no_patch: ${c.reason}` } }, ...acc };
  const files = projectFiles(workspaceOf(a.deps?.state ?? globalThis._concordSTATE), a.userId, c.projectId);
  if (!files) return { ok: true, call: { tool: "done", args: { summary: "no_patch: no_project" } }, ...acc };
  const wanted = (Array.isArray(c.ticket.suspected_area) ? c.ticket.suspected_area : []).filter((p) => typeof p === "string" && !deniedPath(p));
  const readable = wanted.map((p) => ({ path: p, content: files.get(p)?.content })).filter((f) => typeof f.content === "string" && f.content.length <= MAX_FILE_BYTES);
  if (!readable.length) return { ok: true, call: { tool: "done", args: { summary: "no_patch: none of the ticket's files are in the project" } }, ...acc };

  let earlier = [];
  let suiteFailures = [];
  try {
    const evs = listEvents(a.db, c.ticket.id, a.userId);
    earlier = earlierNoPatch(evs);
    suiteFailures = earlierSuiteFailures(evs);
  } catch { earlier = []; suiteFailures = []; }
  const { text, shown } = lanePrompt(c.ticket, readable, { earlier, suiteFailures });
  const messages = [
    { role: "system", content: SYSTEM },
    { role: "user", content: a.reask ? `${text}\n\nYour last answer could not be used: ${String(a.reask).slice(0, 300)}. Answer again with one JSON object.` : text },
  ];
  const chat = a.deps?.brainChat || defaultBrainChat;
  let r;
  try {
    r = await chat({ db: a.db, userId: a.userId, slot: TIER_SLOT[c.tier] || TIER_SLOT.STRONG, messages, opts: { temperature: 0, maxTokens: MAX_TOKENS, timeoutMs: 180000, think: false } });
  } catch (e) {
    return fail("model_empty", e?.message || e);
  }
  acc.modelCalls += 1;
  acc.tokensIn += r?.tokensIn || 0;
  acc.tokensOut += r?.tokensOut || 0;
  if (!r?.ok && !r?.text) return fail(/timeout/i.test(String(r?.error || "")) ? "timeout" : "model_empty", r?.error);
  const v = parseLaneReply(r.text);
  // "bad_args" so the engine re-asks with the reason (cockpit engine REASK_CLASSES).
  if (!v) return fail("bad_args", "The answer was not one JSON object.");
  if (typeof v.no_patch === "string" || v.no_patch === true) {
    const why = typeof v.no_patch === "string" && v.no_patch.trim() ? v.no_patch.trim() : "the model gave no reason";
    return { ok: true, call: { tool: "done", args: { summary: `no_patch: ${why.slice(0, 300)}` } }, ...acc };
  }
  if (typeof v.path !== "string" || typeof v.content !== "string") return fail("bad_args", 'The answer needs "path" and "content", or "no_patch".');
  if (!shown.includes(v.path)) return fail("bad_args", `It proposed ${v.path}, which is not one of the files shown.`);
  return { ok: true, call: { tool: "propose_patch", args: { path: v.path, content: v.content, reason: typeof v.reason === "string" ? v.reason : "" } }, ...acc };
}
