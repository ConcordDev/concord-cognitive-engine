// server/lib/handoff/routines.js
//
// One button for steps a person takes again and again. They do the work once,
// save what they did, and the next record of that kind can go the same way in
// one press.
//
// A routine is only a list: which step, on which record, in what order. Every
// step is still taken by the engine, with its own checks, its own line in the
// history and its own way back, so nothing here can do what the person
// couldn't do a step at a time:
//   it stops   at money or a customer's word, always, and at any step the
//              person asked to see first. They press that one themselves and it
//              carries on from there
//   it resumes how far it got is read from the history and the records, so
//              pressing it again never does a step twice
//   it says    what it did, what it couldn't, and why
// Days, names and customers belong to one piece of work and aren't kept. A
// start time, a length or the project things go in is.

import crypto from "node:crypto";
import { APP_NAMES } from "./passports.js";
import { KINDS, parseRef } from "./records.js";
import { brokenRule } from "./rules.js";
import { stepById } from "./steps.js";
import { NOT_FOUND, contextFor, inTurn, labelOf, load, notebook, optionsFor, save, seenFrom, show, stepsOf, takeOne, undoOne } from "./engine.js";

const MAX = 20, LONGEST = 12;
/** These put right two records that stopped agreeing. That happens or it doesn't, so it's no part of a routine. */
const MENDS = new Set(["change-order", "calendar-follows-job", "job-follows-calendar", "calendar-follows", "books-catch-up"]);
const refuse = (error, message) => ({ ok: false, error, message });
const routinesOf = (userId) => notebook(userId).routines || [];
const andList = (names) => (names.length < 2 ? names[0] || "" : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);

/** The parts of an answer that are a habit rather than about this one piece of work. */
const habits = (fields, input = {}, back) => Object.fromEntries((fields || [])
  // A project started by the step is where the next one goes too.
  .map((f) => [f, input[f.name] || !f.standing ? input[f.name] : back?.project])
  .filter(([f, v]) => (f.type === "hour" || (f.type === "select" && (!f.other || f.standing))) && v !== undefined && v !== null && v !== "").map(([f, v]) => [f.name, v]));
/** A day or a customer is different every time, so those steps start out asking. */
const variesOf = (fields) => (fields || []).some((f) => f.required && (f.type === "date" || f.other));
const print = (items) => JSON.stringify(items.map((i) => [i.step, i.on]));

/** The steps this person took on this thread, as a list that could be taken again; null when there aren't two that follow on. */
function draftOf(thread, userId) {
  const refs = new Set(thread.line.map((n) => n.ref)), log = notebook(userId).log.filter((e) => !e.undoneAt && refs.has(e.on) && (!e.made || thread.graph.get(e.made)));
  const items = [], from = new Map();
  let start = null;
  for (const e of log) {
    const step = stepById(e.step);
    if (!step || step.chain || MENDS.has(e.step)) continue;
    if (!start) { start = e.on; from.set(start, -1); }
    if (!from.has(e.on) || items.some((i) => i.step === e.step && i.on === from.get(e.on))) continue;
    if (e.made) from.set(e.made, items.length);
    items.push({ step: e.step, on: from.get(e.on), makes: e.made ? e.made.split(":")[0] : null, input: e.kept || {}, asks: !!step.ask || !!e.varies });
    if (items.length === LONGEST) break;
  }
  return items.length > 1 ? { start, kind: start.split(":")[0], items } : null;
}
const asShown = (item) => { const step = stepById(item.step); return { step: item.step, app: step.app, label: labelOf(step), asks: item.asks, always: !!step.ask }; };
function nameFor(items) {
  const makes = [...new Set(items.map((i) => (i.makes ? KINDS[i.makes].name : lower(labelOf(stepById(i.step))))))].slice(0, 3);
  const said = andList(makes.map(lower));
  return (said.charAt(0).toUpperCase() + said.slice(1)).slice(0, 60);
}

/** How far a routine has got from this record. Each step is done, open, waiting on an earlier one, or not possible here. */
function walk(routine, start, env, graph) {
  const { userId } = env.who, log = notebook(userId).log, refs = [];
  return routine.items.map((item, i) => {
    const src = item.on < 0 ? start : refs[item.on], step = stepById(item.step);
    if (!step) return { item, state: "off" };
    if (!src) return { item, state: "later" };
    const entry = log.findLast((e) => e.step === item.step && e.on === src && !e.undoneAt && (!e.made || graph.get(e.made)));
    if (entry) { refs[i] = entry.made; return { item, src, state: "done", entry }; }
    const t = load(src, env, { graph }), open = t && stepsOf(t, env).find((s) => s.id === item.step && s.on === src);
    if (open) return { item, src, state: "open", open };
    // Done by hand in the app itself counts as done.
    const kid = t && item.makes && graph.kids(t.here).find((n) => n.kind === item.makes);
    if (kid) refs[i] = kid.ref;
    return { item, src, state: kid ? "done" : "off" };
  });
}

/** What a thread shows: buttons that work on the record on screen, one to save, and a way back for the last one used. */
export function routinesOn(thread, env) {
  const { userId } = env.who, all = routinesOf(userId), here = thread.here;
  const ready = [];
  let undo = null;
  for (const r of all.filter((r) => r.kind === here.kind)) {
    const steps = walk(r, here.ref, env, thread.graph), first = steps.findIndex((s) => s.state === "open");
    if (first >= 0) ready.push({ id: r.id, name: r.name, why: steps[first].open.why, begun: steps.some((s) => s.state === "done"), steps: steps.map((s, i) => ({ ...asShown(s.item), state: s.state === "open" ? (i === first ? "next" : "later") : s.state })) });
    const mine = steps.filter((s) => s.entry?.via === r.id && stepById(s.item.step).undo);
    if (mine.length > 1) undo = { id: r.id, name: r.name, count: mine.length };
  }
  const draft = draftOf(thread, userId);
  const keep = draft && !all.some((r) => r.kind === draft.kind && print(r.items) === print(draft.items)) ? { name: nameFor(draft.items), from: KINDS[draft.kind].name, steps: draft.items.map(asShown) } : null;
  return { ready, keep, undo };
}

const forPerson = (r) => ({ id: r.id, name: r.name, starts: KINDS[r.kind].name, app: KINDS[r.kind].app, appName: APP_NAMES[KINDS[r.kind].app], steps: r.items.filter((i) => stepById(i.step)).map(asShown) });
export const listRoutines = (_ctx, userId) => ({ ok: true, result: { routines: routinesOf(userId).filter((r) => KINDS[r.kind]).map(forPerson) } });

/** Save what was done on this thread. `asks` lists the steps to stop at; left out, those that differ each time do. */
export function saveRoutine(ctx, userId, params = {}) {
  const env = contextFor(ctx, userId, params), thread = parseRef(params.ref) && load(params.ref, env);
  if (!thread) return NOT_FOUND;
  const draft = draftOf(thread, userId), name = String(params.name || "").trim().replace(/\s+/g, " ").slice(0, 60);
  if (!draft) return refuse("too_short", "Take at least two steps on this work first. Then they can be saved as one button.");
  if (!name) return refuse("name_needed", "Give the button a name.");
  const mine = routinesOf(userId);
  if (mine.length >= MAX) return refuse("too_many", `That's ${MAX} buttons already. Delete one first.`);
  if (mine.some((r) => r.name.toLowerCase() === name.toLowerCase())) return refuse("name_taken", `You already have a button called "${name}".`);
  const asks = Array.isArray(params.asks) ? new Set(params.asks.map(String)) : null;
  const items = draft.items.map((i) => ({ ...i, asks: !!stepById(i.step).ask || (asks ? asks.has(i.step) : i.asks) }));
  const routine = { id: `hb_${crypto.randomUUID()}`, name, kind: draft.kind, items, at: new Date().toISOString() };
  notebook(userId, true).routines = [...mine, routine];
  save();
  return { ok: true, result: { routine: forPerson(routine), said: `"${name}" is saved. It shows on every ${lower(KINDS[draft.kind].name)} it can start from.`, thread: show(seenFrom(params, params.ref, env), env) } };
}

export function removeRoutine(ctx, userId, params = {}) {
  const mine = routinesOf(userId);
  if (!mine.some((r) => r.id === params.id)) return refuse("not_found", "That button is already gone.");
  notebook(userId, true).routines = mine.filter((r) => r.id !== params.id);
  save();
  return listRoutines(ctx, userId);
}

/** Go as far as it can. Where a person is needed it stops and hands back that step, ready to press. */
export function runRoutine(ctx, userId, params = {}) {
  return inTurn(userId, async () => {
    const routine = routinesOf(userId).find((r) => r.id === params.id), env = contextFor(ctx, userId, params);
    if (!routine) return refuse("not_found", "That button isn't there any more.");
    const at = parseRef(params.ref);
    if (!at || !load(params.ref, env)) return NOT_FOUND;
    if (at.kind !== routine.kind) return refuse("wrong_start", `"${routine.name}" starts from a ${lower(KINDS[routine.kind].name)}.`);
    const said = [];
    const end = (more = {}) => ({ ok: true, result: { said: said.join(" "), did: said.length, finished: false, ...more, thread: show(seenFrom(params, params.ref, env), env) } });
    for (let n = 0; n <= routine.items.length; n++) {
      const steps = walk(routine, params.ref, env, load(params.ref, env).graph), next = steps.find((s) => s.state === "open");
      if (!next) {
        const missed = steps.filter((s) => s.state === "off" || s.state === "later").map((s) => labelOf(stepById(s.item.step)));
        return end({ finished: true, ...(missed.length ? { missed } : {}) });
      }
      const { item, src, open } = next, step = stepById(item.step), label = labelOf(step);
      if (open.why) return end({ stopped: { step: step.id, label, message: open.why } });
      // What was kept from last time, as long as this record offers it too.
      const kept = Object.fromEntries(open.fields.filter((f) => item.input[f.name] !== undefined && (!f.options || f.options.some((o) => o.value === item.input[f.name]))).map((f) => [f.name, item.input[f.name]]));
      const input = { ...Object.fromEntries(open.fields.filter((f) => f.value !== undefined && f.value !== null && f.value !== "").map((f) => [f.name, f.value])), ...kept };
      const blank = open.fields.find((f) => f.required && input[f.name] === undefined);
      const wait = (because) => end({ waiting: { ...open, fields: open.fields.map((f) => (kept[f.name] === undefined ? f : { ...f, value: kept[f.name] })), because } });
      if (step.ask) return wait("Only you can press this one.");
      if (item.asks) return wait("You asked to see this one first.");
      if (blank) return wait(`It needs ${lower(blank.label)}.`);
      let rule = null;
      try { rule = step.when && brokenRule(userId, step.when(...optionsFor(step, src, env, input))); } catch { /* the step says what is wrong when it's taken */ }
      if (rule) return wait(`Your rule says "${rule}".`);
      const r = await takeOne(ctx, userId, { ...params, ref: src, step: step.id, input, routine: routine.id });
      if (!r.ok) return end({ stopped: { step: step.id, label, message: r.message } });
      said.push(r.result.said);
    }
    return end({ finished: true });
  });
}

/** Take back what this button did here, last first. It stops at the first that can't be, and says which. */
export function undoRoutine(ctx, userId, params = {}) {
  return inTurn(userId, async () => {
    const routine = routinesOf(userId).find((r) => r.id === params.id), env = contextFor(ctx, userId, params), t = parseRef(params.ref) && load(params.ref, env);
    if (!routine || !t) return NOT_FOUND;
    const mine = walk(routine, params.ref, env, t.graph).filter((s) => s.entry?.via === routine.id).reverse();
    if (!mine.length) return refuse("not_found", "There's nothing left from that button to undo.");
    const said = [];
    for (const { entry } of mine) {
      const r = await undoOne(ctx, userId, { ...params, id: entry.id });
      if (!r.ok) {
        if (!said.length) return r;
        return { ok: true, result: { said: said.join(" "), stopped: { step: entry.step, label: labelOf(stepById(entry.step)), message: r.message }, thread: show(seenFrom(params, params.ref, env), env) } };
      }
      said.push(r.result.said);
    }
    return { ok: true, result: { said: said.join(" "), thread: show(seenFrom(params, params.ref, env), env) } };
  });
}

export { habits, variesOf };
