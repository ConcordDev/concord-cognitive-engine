// server/domains/handoff.js
//
// Threads: one piece of work followed across the apps it passes through, and
// the steps between them (docs/PRODUCT_CONNECTIONS_PLAN.md). The buttons on a
// thread and an agent call these same actions.
//
//   handoff.find     { text }                       your work whose name, customer or number matches: "henderson"
//   handoff.card     { ref }                        one record in plain words, to read, copy or hand on
//   handoff.rules, rule-add { text }, rule-remove { id }
//                                                 days and hours the person keeps free. An agent can add one, never take one off
//   handoff.motion   { limit? }                     work still going, with the next step for each
//   handoff.thread   { ref }                        the line a record is on, where it disagrees, and the steps open now
//   handoff.preview  { ref, step, input? }          what a step will do, before it does it
//   handoff.run      { ref, step, input?, tz? }     take a step that needs no one's say-so
//   handoff.confirm  { ref, step, input?, tz? }     take any step; only a person may press this one (lib/ask-first.js)
//                                                 "to-task", "to-page", "to-calendar" and the rest of "Send to…" start at any record
//                                                 "wrap-up" finishes a job, bills it and puts it in the books in one press
//   handoff.undo     { id }                         take a step back
//   handoff.routines, routine-save { ref, name, asks? }, routine-run { id, ref }, routine-undo { id, ref }, routine-remove { id }
//                                                 steps already taken on some work, saved as one button for the next (lib/handoff/routines.js).
//                                                 A run stops at anything only a person may press, and pressing it again carries on
//   handoff.mute     { ref, step }                  stop suggesting a step on this record

import { refuseAnonWrite } from "../lib/lens-authz.js";
import { handlerFailure } from "../lib/lens-action-dispatch.js";
import { findThreads, lineFor, muteStep, previewStep, readCard, readThread, takeStep, threadsInMotion, undoStep } from "../lib/handoff/engine.js";
import { listRoutines, removeRoutine, runRoutine, saveRoutine, undoRoutine } from "../lib/handoff/routines.js";
import { EXAMPLES, addRule, removeRule, rulesOf } from "../lib/handoff/rules.js";

export default function registerHandoffActions(registerLensAction) {
  // Every action is about the caller's own work, so all of them need someone signed in.
  const mine = (name, fn) => registerLensAction("handoff", name, async (ctx, _a, params = {}) => {
    const no = refuseAnonWrite(ctx); if (no) return no;
    try { return await fn(ctx, ctx?.actor?.userId || ctx?.userId || "anon", params || {}); } catch (e) { return handlerFailure(e); }
  });
  mine("find", findThreads);
  mine("card", readCard);
  mine("rules", (_ctx, userId) => ({ ok: true, result: { rules: rulesOf(userId), examples: EXAMPLES } }));
  mine("rule-add", (_ctx, userId, p) => addRule(userId, p?.text));
  mine("rule-remove", (ctx, userId, p) => (ctx?.actor?.via === "agent" ? { ok: false, error: "needs_person", message: "Only the person can take a house rule off." } : removeRule(userId, p?.id)));
  mine("motion", threadsInMotion);
  mine("thread", readThread);
  mine("preview", previewStep);
  mine("run", (ctx, userId, params) => takeStep(ctx, userId, params));
  mine("confirm", (ctx, userId, params) => takeStep(ctx, userId, params, { pressed: true }));
  mine("undo", undoStep);
  mine("routines", listRoutines);
  mine("routine-save", saveRoutine);
  mine("routine-run", runRoutine);
  mine("routine-undo", undoRoutine);
  mine("routine-remove", removeRoutine);
  mine("mute", muteStep);
  mine("record-line", lineFor);
}
